import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const BUS_TESTS = path.resolve(import.meta.dirname, '../bus')
const FOLDER = path.join(BUS_TESTS, 'fake')
const TWINS_OF_A_NODE: Readonly<Record<string, readonly string[]>> = {
  update: ['updateBusOnFakeStore', 'UpdateNodeOnFakeStore'],
  witness: ['witnessBusOnFakeStore', 'witnessExecutorBusOnFakeStore', 'WitnessNodeOnFakeStore'],
  merge: ['mergeReadsOnFakeStore', 'mergeExecutorBusOnFakeStore', 'MergeNodeOnFakeStore'],
  close: ['closeBusOnFakeStore', 'CloseNodeOnFakeStore'],
  review: ['reviewBusOnFakeStore', 'reviewExecutorBusOnFakeStore', 'ReviewNodeOnFakeStore', 'ReviewWorkerOnFakeStore'],
  launch: ['launchBusOnFakeStore', 'LaunchNodeOnFakeStore'],
  answer: ['answerBusOnFakeStore', 'answerExecutorBusOnFakeStore', 'AnswerNodeOnFakeStore'],
  restart: ['runRestartOnFakeStore', 'RestartWorkerOnFakeStore'],
}
const JOINS_OF_THE_NODES = ['namedQueueSourcesOnFake', 'nodeCandidatesOnFakeStore']
const STORE_FILES = ['store', 'names', 'keys', 'lease', 'queue', 'contract']
const READING_FILES = ['readings', 'queue-reads', 'cards', 'decisions']
const BASE_FILES = ['node-base', 'node-run']
const OPEN_TO_A_NODE = [...STORE_FILES, ...READING_FILES, ...BASE_FILES]

function parsed(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
}

function inFolder(name: string): ts.SourceFile {
  return parsed(path.join(FOLDER, `${name}.ts`))
}

function filesOfTheFolder(): string[] {
  return readdirSync(FOLDER).map(file => path.basename(file, '.ts')).sort()
}

function specifiersOf(source: ts.SourceFile): string[] {
  return ts.preProcessFile(source.text, true, true).importedFiles.map(imported => imported.fileName)
}

function siblingsImportedBy(name: string): string[] {
  return specifiersOf(inFolder(name)).filter(specifier => specifier.startsWith('./')).map(specifier => path.basename(specifier, '.js'))
}

function declaredIn(source: ts.SourceFile): string[] {
  return source.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement))
      return statement.declarationList.declarations.map(declaration => declaration.name.getText())
    return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name !== undefined ? [statement.name.text] : []
  })
}

function reExportedFile(statement: ts.Statement): string | null {
  const byName = ts.isExportDeclaration(statement) && statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause)
  if (!byName || statement.moduleSpecifier === undefined || !ts.isStringLiteral(statement.moduleSpecifier))
    return null
  return /^\.\/fake\/([\w-]+)\.js$/.exec(statement.moduleSpecifier.text)?.[1] ?? null
}

describe('the bus fake has one file per node', () => {
  it('bus-fake.ts declares nothing of its own and re-exports the files of the folder', () => {
    const { statements } = parsed(path.join(BUS_TESTS, 'bus-fake.ts'))
    expect(statements.filter(statement => reExportedFile(statement) === null).map(statement => statement.getText())).toEqual([])
    expect([...new Set(statements.map(reExportedFile))].sort()).toEqual(filesOfTheFolder())
  })

  it('the twin of each node is in the file of that node and imports no other node file', () => {
    expect(filesOfTheFolder()).toEqual(expect.arrayContaining([...Object.keys(TWINS_OF_A_NODE), ...OPEN_TO_A_NODE, 'joined']))
    for (const [node, twins] of Object.entries(TWINS_OF_A_NODE)) {
      expect(declaredIn(inFolder(node)), node).toEqual(expect.arrayContaining([...twins]))
      expect(siblingsImportedBy(node).filter(sibling => !OPEN_TO_A_NODE.includes(sibling)), node).toEqual([])
    }
  })

  it('what joins the nodes is in joined.ts, and no other file imports a node file', () => {
    expect(declaredIn(inFolder('joined'))).toEqual(expect.arrayContaining(JOINS_OF_THE_NODES))
    const importersOfANode = filesOfTheFolder().filter(name => name !== 'joined' && siblingsImportedBy(name).some(sibling => sibling in TWINS_OF_A_NODE))
    expect(importersOfANode).toEqual([])
  })

  it('no file of the folder imports bus-fake.ts back', () => {
    expect(filesOfTheFolder().filter(name => specifiersOf(inFolder(name)).some(specifier => path.basename(specifier, '.js') === 'bus-fake'))).toEqual([])
  })
})
