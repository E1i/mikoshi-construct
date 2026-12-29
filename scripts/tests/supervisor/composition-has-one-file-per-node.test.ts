import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { COMPOSITION_ROOTS } from '../../contract/factory/modules.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const SUPERVISOR = 'scripts/supervisor'
const ASSEMBLER = `${SUPERVISOR}/composition.ts`
const NODE_FILE = /^composition-[a-z]+\.ts$/

const DECLARED_BY_NODE: Readonly<Record<string, readonly string[]>> = {
  update: ['UPDATE_BUS', 'updateBusUnder', 'updateParts', 'updateQueueRow', 'updatesDue', 'ratchetThresholdSets', 'derivedHolds'],
  witness: ['WITNESS_BUS', 'witnessBusUnder', 'witnessParts', 'witnessChildIdentity', 'witnessQueueRow'],
  merge: ['MERGE_BUS', 'mergeReadsUnder', 'mergeParts', 'mergeQueueRow', 'mergesDue', 'mergeCardsSelected', 'mainOverlapAt', 'mutationSurvivorsWatch', 'ownerOfPull', 'weightsDriftWatch'],
  close: ['CLOSE_BUS', 'closesDue', 'closeCardsSelected'],
  review: ['REVIEW_BUS', 'cardSessionMeasure', 'reviewsDue', 'reviewCardsSelected', 'reviewQueueRow'],
  launch: ['LAUNCH_BUS', 'launchSessionEnv', 'launchQueueRow', 'mutationFiller', 'packVerdicts'],
  answer: ['ANSWER_BUS', 'CONTINUATION_READS', 'answerParts', 'answerQueueRow', 'noCardTreeRow', 'downgradeParkedRow', 'stopNoLongerHoldsRow'],
}

const ROWS_THAT_JOIN_NODES = /\{ node: (?:'window'|'restart'|'supervisor'|OWNER),|source: dueAgainSource\(/
const ROW = /^ {4}\{ node: .*\},$/gm
const ONE_CALL_OF_A_NODE_FUNCTION = /^ {4}\{ node: '[a-z]+', (?:source|selects): ([a-zA-Z]+)\((?:[\w, ]|answerParts\(\))*\) \},$/

const nodeFileOf = (node: string): string => `${SUPERVISOR}/composition-${node}.ts`

function sourceOf(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(path.join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true)
}

function exportedNames(statement: ts.Statement): string[] {
  if (ts.isExportDeclaration(statement) && statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause))
    return statement.exportClause.elements.map(element => element.name.text)
  if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword))
    return []
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations.map(({ name }) => name.getText())
  return ts.isFunctionDeclaration(statement) && statement.name !== undefined ? [statement.name.text] : []
}

function exportsOf(file: string): string[] {
  return sourceOf(file).statements.flatMap(exportedNames)
}

function importsOf(file: string): string[] {
  return ts.preProcessFile(readFileSync(path.join(ROOT, file), 'utf8'), true, true).importedFiles.filter(({ fileName }) => fileName.startsWith('.')).map(({ fileName }) => path.posix.join(path.posix.dirname(file), fileName).replace(/\.js$/, '.ts'))
}

describe('each node of the conveyor has its own file of bindings', () => {
  it('the bus and the parts of each node are declared in the composition file of that node', () => {
    const files = readdirSync(path.join(ROOT, SUPERVISOR)).filter(file => NODE_FILE.test(file)).map(file => `${SUPERVISOR}/${file}`)
    expect(files.sort()).toEqual(Object.keys(DECLARED_BY_NODE).map(nodeFileOf).sort())
    for (const [node, names] of Object.entries(DECLARED_BY_NODE))
      expect(exportsOf(nodeFileOf(node)).sort(), node).toEqual([...names].sort())
    expect(files.filter(file => !COMPOSITION_ROOTS.includes(file))).toEqual([])
  })

  it('no composition file of a node imports composition.ts or the file of another node', () => {
    const compositions = [ASSEMBLER, ...Object.keys(DECLARED_BY_NODE).map(nodeFileOf)]
    const met = Object.keys(DECLARED_BY_NODE).map(nodeFileOf).flatMap(file => importsOf(file).filter(to => compositions.includes(to)).map(to => `${file} -> ${to}`))
    expect(met).toEqual([])
    expect(importsOf(ASSEMBLER).filter(to => compositions.includes(to)).sort()).toEqual(expect.arrayContaining(Object.keys(DECLARED_BY_NODE).map(nodeFileOf)))
  })

  it('a row of the queue sources and of the candidates is one call of the function of its node', () => {
    const rows = readFileSync(path.join(ROOT, ASSEMBLER), 'utf8').match(ROW) ?? []
    const ofOneNode = rows.filter(row => !ROWS_THAT_JOIN_NODES.test(row))
    expect(ofOneNode).toHaveLength(12)
    for (const row of ofOneNode) {
      const node = /node: '([a-z]+)'/.exec(row)![1]!
      expect(DECLARED_BY_NODE[node], row).toContain(ONE_CALL_OF_A_NODE_FUNCTION.exec(row)?.[1])
    }
  })
})
