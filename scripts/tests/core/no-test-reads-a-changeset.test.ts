import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const WALKED_TREES = ['scripts/tests', 'tests']
const CODE_FILE = /\.[cm]?[jt]s$/
const FS_READS = new Set(['readFileSync', 'readFile', 'existsSync'])
const PATH_BUILDERS = new Set(['join', 'resolve'])
const CHANGESET_DIR = '.changeset'
const KEPT_BY_RELEASE = new Set(['README.md', 'config.json'])
const PATH_UNDER_CHANGESET = /(?:^|\/)\.changeset\/([^/]*)/
const THE_REPOSITORY = /import\.meta\.(?:dirname|url)|__dirname|process\.cwd\(\)/

interface Scope {
  changesetPaths: ReadonlySet<string>
  repositoryRoots: ReadonlySet<string>
}

type FunctionLike = ts.SignatureDeclaration & { body?: ts.Node }
type Readers = Map<string, Set<number>>

function isChangesetDir(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) && (node.text === CHANGESET_DIR || node.text.endsWith(`/${CHANGESET_DIR}`))
}

function isKeptName(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) && KEPT_BY_RELEASE.has(node.text)
}

function textNamesChangeset(text: string): boolean {
  const match = PATH_UNDER_CHANGESET.exec(text)
  return match !== null && !KEPT_BY_RELEASE.has(match[1] ?? '')
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression
  if (ts.isIdentifier(callee))
    return callee.text
  if (ts.isPropertyAccessExpression(callee))
    return callee.name.text
  return undefined
}

function isPathBuilder(node: ts.Node): node is ts.CallExpression {
  return ts.isCallExpression(node) && PATH_BUILDERS.has(calleeName(node) ?? '')
}

function standsInTheRepository(node: ts.Node, scope: Scope): boolean {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))
    return !node.getText().slice(1).startsWith('/')
  if (ts.isIdentifier(node))
    return scope.repositoryRoots.has(node.text) || scope.changesetPaths.has(node.text)
  if (isPathBuilder(node))
    return node.arguments[0] !== undefined && standsInTheRepository(node.arguments[0], scope)
  return THE_REPOSITORY.test(node.getText())
}

function joinsIntoChangeset(call: ts.CallExpression): boolean {
  const at = call.arguments.findIndex(isChangesetDir)
  return at >= 0 && call.arguments.slice(at + 1).some(argument => !isKeptName(argument))
}

function namesChangeset(node: ts.Node, scope: Scope): boolean {
  if (ts.isStringLiteralLike(node))
    return textNamesChangeset(node.text)
  if (ts.isTemplateExpression(node)) {
    return textNamesChangeset([node.head.text, ...node.templateSpans.map(span => span.literal.text)].join('*'))
      || node.templateSpans.some(span => namesChangeset(span.expression, scope))
  }
  if (ts.isIdentifier(node))
    return scope.changesetPaths.has(node.text)
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return namesChangeset(node.expression, scope)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return namesChangeset(node.left, scope) || namesChangeset(node.right, scope)
  if (isPathBuilder(node)) {
    return node.arguments[0] !== undefined && standsInTheRepository(node.arguments[0], scope)
      && (joinsIntoChangeset(node) || node.arguments.some(argument => namesChangeset(argument, scope)))
  }
  return false
}

function each(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  node.forEachChild(child => each(child, visit))
}

function namesBoundTo(source: ts.SourceFile, holds: (initializer: ts.Expression, names: ReadonlySet<string>) => boolean): Set<string> {
  const names = new Set<string>()
  let size = -1
  while (size !== names.size) {
    size = names.size
    each(source, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && holds(node.initializer, names))
        names.add(node.name.text)
    })
  }
  return names
}

function scopeOf(source: ts.SourceFile): Scope {
  const repositoryRoots = namesBoundTo(source, (initializer, roots) =>
    THE_REPOSITORY.test(initializer.getText()) || (isPathBuilder(initializer) && initializer.arguments[0] !== undefined
      && ts.isIdentifier(initializer.arguments[0]) && roots.has(initializer.arguments[0].text)))
  const changesetPaths = namesBoundTo(source, (initializer, paths) => namesChangeset(initializer, { changesetPaths: paths, repositoryRoots }))
  return { changesetPaths, repositoryRoots }
}

function readIndices(call: ts.CallExpression, readers: Readers): number[] {
  const name = calleeName(call)
  if (name === undefined)
    return []
  if (FS_READS.has(name))
    return call.arguments.map((_, index) => index)
  return [...readers.get(name) ?? []]
}

function readsAChangeset(call: ts.CallExpression, readers: Readers, scope: Scope): boolean {
  return readIndices(call, readers).some((at) => {
    const argument = call.arguments[at]
    return argument !== undefined && namesChangeset(argument, scope)
  })
}

function functionsOf(source: ts.SourceFile): Array<{ name: string, fn: FunctionLike }> {
  const found: Array<{ name: string, fn: FunctionLike }> = []
  each(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name)
      found.push({ name: node.name.text, fn: node })
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      found.push({ name: node.name.text, fn: node.initializer })
    }
  })
  return found
}

function passesToARead(fn: FunctionLike, parameter: string, readers: Readers, scope: Scope): boolean {
  const asAPath: Scope = { changesetPaths: new Set([parameter]), repositoryRoots: scope.repositoryRoots }
  let reads = false
  if (fn.body !== undefined) {
    each(fn.body, (node) => {
      reads ||= ts.isCallExpression(node) && readsAChangeset(node, readers, asAPath)
    })
  }
  return reads
}

function readersOf(source: ts.SourceFile, scope: Scope): Readers {
  const readers: Readers = new Map()
  const functions = functionsOf(source)
  let changed = true
  while (changed) {
    changed = false
    for (const { name, fn } of functions) {
      fn.parameters.forEach((parameter, index) => {
        if (!ts.isIdentifier(parameter.name) || readers.get(name)?.has(index) === true)
          return
        if (passesToARead(fn, parameter.name.text, readers, scope)) {
          readers.set(name, new Set([...readers.get(name) ?? [], index]))
          changed = true
        }
      })
    }
  }
  return readers
}

function changesetReadsIn(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const scope = scopeOf(source)
  const readers = readersOf(source, scope)
  const reads: string[] = []
  each(source, (node) => {
    if (ts.isCallExpression(node) && readsAChangeset(node, readers, scope))
      reads.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
  })
  return reads
}

function testFiles(): string[] {
  return WALKED_TREES.flatMap(tree => readdirSync(path.join(ROOT, tree), { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && CODE_FILE.test(entry.name))
    .map(entry => path.relative(ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(file => !file.split('/').includes('node_modules')))
}

describe('a release deletes every pending changeset, so no test leans on one', () => {
  it('no test passes a .changeset path to a filesystem read', () => {
    const reads = testFiles().flatMap(file => changesetReadsIn(file, readFileSync(path.join(ROOT, file), 'utf8')))
    expect(reads).toEqual([])
  })

  it('a read through a constant and a local helper is caught', () => {
    const text = [
      `const ROOT = path.resolve(import.meta.dirname, '../../../..')`,
      `const CHANGESET = '.changeset/some-change.md'`,
      `function textOf(file: string): string { return readFileSync(path.join(ROOT, file), 'utf8') }`,
      `textOf(CHANGESET)`,
    ].join('\n')
    expect(changesetReadsIn('sample.test.ts', text)).toEqual(['sample.test.ts:4'])
  })

  it('a literal path, a joined path and an existence check are caught', () => {
    const text = [
      `const REPO = process.cwd()`,
      `readFileSync('../.changeset/a.md', 'utf8')`,
      `await fs.readFile(path.join(REPO, '.changeset', name))`,
      `existsSync(${'`'}.changeset/${'$'}{name}.md${'`'})`,
    ].join('\n')
    expect(changesetReadsIn('sample.test.ts', text)).toEqual(['sample.test.ts:2', 'sample.test.ts:3', 'sample.test.ts:4'])
  })

  it('a changeset path held as data, a fixture tree, and the files a release keeps are not reads', () => {
    const text = [
      `const ROOT = path.resolve(import.meta.dirname, '..')`,
      `const tree = mkdtempSync(path.join(tmpdir(), 'bench-'))`,
      `const touches = ['.changeset/some-change.md']`,
      `expect(touches).toContain('.changeset/some-change.md')`,
      `readFileSync(path.join(tree, '.changeset/some-change.md'), 'utf8')`,
      `readFileSync(path.join(ROOT, '.changeset', 'config.json'), 'utf8')`,
      `readFileSync('.changeset/README.md', 'utf8')`,
      `readFileSync(path.join(ROOT, 'package.json'), 'utf8')`,
    ].join('\n')
    expect(changesetReadsIn('sample.test.ts', text)).toEqual([])
  })
})
