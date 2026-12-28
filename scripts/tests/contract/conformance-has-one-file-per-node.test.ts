import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { MODULE_CONTRACTS, MODULE_OWNS } from '../../contract/factory/module-owns.js'
import { heldBy, MODULE_GRAPH } from '../../contract/factory/modules.js'
import { ownerOf } from '../../contract/module-graph/ownership.js'
import { readDeclarations } from '../../core/layout/declarations.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BUS_TESTS = path.join(REPO_ROOT, 'scripts/tests/bus')
const FOLDER = path.join(BUS_TESTS, 'conformance')
const CONFORMANCE = path.join(BUS_TESTS, 'bus-fake-conformance.test.ts')
const SHARED_BENCH = 'shared'
const NODES = ['update', 'witness', 'merge', 'close', 'review', 'launch', 'answer', 'restart'] as const
const NODE_FOLDER = /scripts\/nodes\/([\w-]+)\//
const REPOSITORIES = 'scripts/core/repositories/'
const CASES_OF_A_NODE: Readonly<Partial<Record<typeof NODES[number], readonly string[]>>> = {
  merge: ['the merge node merges a pass and raises one alarm for a version head it cannot smoke, as the real one does'],
  close: ['the close bus reads the merges, the leases, the history and the ghost lines as the real one does'],
  review: ['the review worker leases, reviews and records as the real one does: %s'],
  launch: ['the launch node takes, starts, denies and records as the real one does: %s', 'the launch bus reads the lane and the admission that replaces a generation'],
  answer: ['the answer node a run builds detects as the one the real run builds'],
  restart: ['the restart worker says every step in the words of the real one'],
}

function parsed(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
}

function fileOfNode(node: string): string {
  return path.join(FOLDER, `${node}.ts`)
}

function importsOf(file: string): string[] {
  return ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map(({ fileName }) => fileName).filter(name => name.startsWith('.')).map(name => path.relative(REPO_ROOT, path.resolve(path.dirname(file), name)).replace(/\.js$/, '.ts'))
}

function siblingsImportedBy(file: string): string[] {
  return importsOf(file).map(imported => path.join(REPO_ROOT, imported)).filter(imported => path.dirname(imported) === FOLDER).map(imported => path.basename(imported, '.ts'))
}

function nodesReachedBy(file: string): string[] {
  return [...new Set(importsOf(file).flatMap(imported => NODE_FOLDER.exec(imported)?.[1] ?? []))]
}

function declaresACase({ expression }: ts.CallExpression): boolean {
  return expression.getText() === 'it' || (ts.isCallExpression(expression) && expression.expression.getText().startsWith('it.each'))
}

function titlesIn(file: string): string[] {
  const titles: string[] = []
  const visit = (node: ts.Node): void => {
    const title = ts.isCallExpression(node) && declaresACase(node) ? node.arguments[0] : undefined
    if (title !== undefined && ts.isStringLiteralLike(title))
      titles.push(title.text)
    ts.forEachChild(node, visit)
  }
  visit(parsed(file))
  return titles
}

function calledAtTheTopOf(file: string): string[] {
  return parsed(file).statements.flatMap(statement => ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) ? [statement.expression.expression.getText()] : [])
}

function caseFunctionsOf(file: string): string[] {
  return parsed(file).statements.flatMap(statement => ts.isFunctionDeclaration(statement) && statement.name?.text.endsWith('Cases') === true && statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) === true ? [statement.name.text] : [])
}

describe('the conformance of the bus fake has one file per node', () => {
  it('the conformance cases of each node are in the file of that node, which imports no other node file', () => {
    expect(readdirSync(FOLDER).sort()).toEqual([SHARED_BENCH, ...NODES].map(name => `${name}.ts`).sort())
    const leftInTheTest = titlesIn(CONFORMANCE)
    for (const node of NODES) {
      const file = fileOfNode(node)
      expect(caseFunctionsOf(file), node).toEqual([`${node}Cases`])
      expect(siblingsImportedBy(file).filter(sibling => sibling !== SHARED_BENCH), node).toEqual([])
      expect(nodesReachedBy(file).filter(reached => reached !== node), node).toEqual([])
      expect(titlesIn(file), node).toEqual(expect.arrayContaining([...CASES_OF_A_NODE[node] ?? []]))
      expect(titlesIn(file).filter(title => leftInTheTest.includes(title)), node).toEqual([])
    }
  })

  it('the shared bench imports no node file, and the test calls the cases of every node once', () => {
    expect(siblingsImportedBy(fileOfNode(SHARED_BENCH))).toEqual([])
    expect(calledAtTheTopOf(CONFORMANCE).filter(called => called.endsWith('Cases')).sort()).toEqual(NODES.map(node => `${node}Cases`).sort())
  })

  it('a node reaches the test through its own file, save the merge root the test itself is read for', () => {
    expect(importsOf(CONFORMANCE).filter(imported => NODE_FOLDER.test(imported))).toEqual(['scripts/nodes/merge/merge-root.ts'])
  })
})

describe('the repositories of the nodes have one folder', () => {
  it('a new file under scripts/core/repositories is in the module session and its contract', () => {
    const added = `${REPOSITORIES}added-beside-the-chain.ts`
    expect(existsSync(path.join(REPO_ROOT, added))).toBe(false)
    expect(ownerOf(MODULE_GRAPH, added)).toEqual(['session'])
    expect(heldBy(MODULE_GRAPH.modules.session!.contract, added)).toBe(true)
    for (const globs of [MODULE_OWNS.session!, MODULE_CONTRACTS.session!])
      expect(globs.filter(glob => glob.startsWith(REPOSITORIES))).toEqual([`${REPOSITORIES}**`])
  })

  it('the folder is declared once in the paths and once in the contract of session, and in no other module', () => {
    const naming = readDeclarations(REPO_ROOT).modules.flatMap(({ module, paths, contract }) => [paths, contract ?? []].map(listed => ({ module, listed: listed.filter(each => each.startsWith(REPOSITORIES)) }))).filter(({ listed }) => listed.length > 0)
    expect(naming).toEqual([{ module: 'session', listed: [REPOSITORIES] }, { module: 'session', listed: [REPOSITORIES] }])
  })

  it('the chain table does not import the chain repository back', () => {
    expect(importsOf(path.join(REPO_ROOT, `${REPOSITORIES}chain-repository.ts`))).toContain('scripts/core/session/chain.ts')
    expect(importsOf(path.join(REPO_ROOT, 'scripts/core/session/chain.ts')).filter(imported => imported.startsWith(REPOSITORIES))).toEqual([])
  })
})
