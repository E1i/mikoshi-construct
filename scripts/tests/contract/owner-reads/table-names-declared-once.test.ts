import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { eachNode } from '../../../contract/factory/walk.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const { TABLE_NAME_CONSTANTS } = await import(pathToFileURL(path.join(REPO_ROOT, 'eslint.config.mjs')).href) as { TABLE_NAME_CONSTANTS: Record<string, string> }

const SOURCE_TREES = ['scripts', 'src']
const SOURCE_FILE = /\.[cm]?[jt]s$/
const TEST_TREE = 'scripts/tests/'
const BUS_READINGS = 'scripts/core/bus-readings.ts'
const CARD_WAIT_ROWS = 'scripts/core/card/card-wait-rows.ts'
const OWNER_WAITS = 'OWNER_WAITS'
const SQL_OVER_OWNER_WAITS = /\b(?:FROM|JOIN|INTO|UPDATE)\s+owner_waits\b/i
const WHOLE_TREE_MS = 60_000

interface SourceText {
  file: string
  text: string
}

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function sourceTexts(): SourceText[] {
  return SOURCE_TREES
    .flatMap(tree => readdirSync(path.join(REPO_ROOT, tree), { withFileTypes: true, recursive: true }))
    .filter(entry => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(file => !file.startsWith(TEST_TREE) && !file.includes('node_modules/'))
    .sort()
    .map(file => ({ file, text: textOf(file) }))
}

function parsed({ file, text }: SourceText): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
}

function unwrapped(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) ? unwrapped(node.expression) : node
}

function tableConstantsIn(source: SourceText): string[] {
  const names: string[] = []
  eachNode(parsed(source), (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined || !Object.hasOwn(TABLE_NAME_CONSTANTS, node.name.text))
      return
    const value = unwrapped(node.initializer)
    if (ts.isStringLiteralLike(value) && value.text === TABLE_NAME_CONSTANTS[node.name.text])
      names.push(node.name.text)
  })
  return names
}

function filesDeclaring(sources: readonly SourceText[]): Map<string, string[]> {
  const files = new Map(Object.keys(TABLE_NAME_CONSTANTS).map((name): [string, string[]] => [name, []]))
  for (const source of sources)
    tableConstantsIn(source).forEach(name => files.get(name)!.push(source.file))
  return files
}

function declaredTwice(sources: readonly SourceText[]): string[] {
  return [...filesDeclaring(sources)].filter(([, files]) => files.length > 1).map(([name, files]) => `${name} is declared in ${files.join(' and ')}`)
}

function importedNames(source: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>()
  eachNode(source, (node) => {
    if (ts.isImportSpecifier(node))
      names.set(node.name.text, (node.propertyName ?? node.name).text)
  })
  return names
}

function sqlOverOwnerWaits(source: SourceText): string[] {
  const tree = parsed(source)
  const imported = importedNames(tree)
  const spanText = (span: ts.TemplateSpan): string => {
    const name = ts.isIdentifier(span.expression) ? imported.get(span.expression.text) ?? span.expression.text : ''
    return `${name === OWNER_WAITS ? TABLE_NAME_CONSTANTS[OWNER_WAITS] : '?'}${span.literal.text}`
  }
  const found: string[] = []
  eachNode(tree, (node) => {
    const sql = ts.isTemplateExpression(node) ? `${node.head.text}${node.templateSpans.map(spanText).join('')}` : ts.isStringLiteralLike(node) ? node.text : ''
    if (SQL_OVER_OWNER_WAITS.test(sql))
      found.push(sql)
  })
  return found
}

function functionsOf(source: SourceText): string[] {
  return parsed(source).statements.flatMap(statement => ts.isFunctionDeclaration(statement) && statement.name !== undefined ? [statement.name.text] : [])
}

describe('a table name has one declaration, and the waits table is reached through the card', () => {
  it('every table-name constant is declared once with the table it names', () => {
    const sources = sourceTexts()
    expect(declaredTwice(sources)).toEqual([])
    const files = filesDeclaring(sources)
    expect(files.get('CARD_BODIES')).toEqual(['scripts/core/card/card-reads.ts'])
    expect(files.get(OWNER_WAITS)).toEqual(['scripts/core/events/stored-event.ts'])
  }, WHOLE_TREE_MS)

  it('a planted second declaration is found, and the same name with another value is not', () => {
    const home = { file: 'scripts/core/home.ts', text: `export const DECISIONS = 'decisions'` }
    const second = { file: 'src/second.ts', text: `const DECISIONS = 'decisions' as const` }
    const another = { file: 'src/card/another.ts', text: `export const DECISIONS = ['owner', 'auto', 'none'] as const\nconst OWNER_WAITS = 'waits'` }
    expect(declaredTwice([home, another])).toEqual([])
    expect(declaredTwice([home, second, another])).toEqual(['DECISIONS is declared in scripts/core/home.ts and src/second.ts'])
    expect(declaredTwice([...sourceTexts(), { file: 'src/planted.ts', text: `const OWNER_WAITS = 'owner_waits'` }])).toEqual(['OWNER_WAITS is declared in scripts/core/events/stored-event.ts and src/planted.ts'])
  }, WHOLE_TREE_MS)

  it('bus-readings.ts holds no SQL over owner_waits, and card-wait-rows.ts holds both operations', () => {
    const aliased = { file: 'scripts/core/aliased.ts', text: `import { OWNER_WAITS as TABLE } from './stored-event.js'\nconst READ = \`SELECT 1 FROM \${TABLE} WHERE id = ?\`` }
    expect(sqlOverOwnerWaits(aliased)).toEqual(['SELECT 1 FROM owner_waits WHERE id = ?'])
    const [bus, card] = [BUS_READINGS, CARD_WAIT_ROWS].map(file => ({ file, text: textOf(file) })) as [SourceText, SourceText]
    expect(sqlOverOwnerWaits(bus)).toEqual([])
    expect(sqlOverOwnerWaits(card)).toEqual(expect.arrayContaining([expect.stringMatching(/^SELECT 1 FROM owner_waits /), expect.stringMatching(/^UPDATE owner_waits /)]))
    expect(functionsOf(bus)).not.toEqual(expect.arrayContaining(['waitClosedBefore']))
    expect(functionsOf(bus)).not.toEqual(expect.arrayContaining(['closeOpenWaitsOfCard']))
    expect(functionsOf(card)).toEqual(expect.arrayContaining(['waitClosedBefore', 'closeOpenWaitsOfCard']))
  })
})
