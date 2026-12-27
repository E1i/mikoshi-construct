import type { Graph } from '../../ci/layers.js'
import type { SessionCard, SessionLists } from '../../ci/prepush.js'
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { isSeal, NO_BASE, repositoryTests } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection } from '../../ci/prepush.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const ROOT_FILE = 'scripts/supervisor/composition.ts'
const QUERY_CALLS: ReadonlySet<string> = new Set(['prepare', 'exec'])

type FindingsIn = (source: ts.SourceFile) => ts.Node[]

function isNothing(returned: ts.Expression | undefined): boolean {
  return returned === undefined
    || returned.kind === ts.SyntaxKind.NullKeyword
    || ts.isVoidExpression(returned)
    || (ts.isIdentifier(returned) && returned.text === 'undefined')
    || (ts.isParenthesizedExpression(returned) && isNothing(returned.expression))
}

const decisionsIn: FindingsIn = (source) => {
  const found: ts.Node[] = []
  const visit = (node: ts.Node, inBranch: boolean): void => {
    if (inBranch && ts.isReturnStatement(node) && !isNothing(node.expression))
      found.push(node)
    ts.forEachChild(node, child => visit(child, !ts.isFunctionLike(node) && (inBranch || ts.isIfStatement(node) || ts.isSwitchStatement(node))))
  }
  visit(source, false)
  return found
}

function calledName({ expression }: ts.CallExpression): string | null {
  if (ts.isPropertyAccessExpression(expression))
    return expression.name.text
  return ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression) ? expression.argumentExpression.text : null
}

const queriesIn: FindingsIn = (source) => {
  const found: ts.Node[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && QUERY_CALLS.has(calledName(node) ?? ''))
      found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function functionNameOf(node: ts.Node): string {
  const named = ts.findAncestor(node, each => (ts.isFunctionLike(each) || ts.isVariableDeclaration(each) || ts.isPropertyAssignment(each)) && each.name !== undefined) as ts.NamedDeclaration | undefined
  return named?.name?.getText() ?? 'the module'
}

function findings(file: string, text: string, findingsIn: FindingsIn): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  return findingsIn(source).map(node => `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${functionNameOf(node)}`)
}

function findingsInTheRoot(findingsIn: FindingsIn): string[] {
  const files = globSync('scripts/supervisor/composition*.ts', { cwd: REPO_ROOT })
  expect(files).toContain(ROOT_FILE)
  return files.flatMap(file => findings(file, readFileSync(path.join(REPO_ROOT, file), 'utf8'), findingsIn))
}

const PLANTED_DECISIONS: Record<string, { text: string, found: string[] }> = {
  'a value returned from an if': { text: 'function pick(a: boolean) {\n  if (a)\n    return 1\n  return null\n}', found: ['planted.ts:3 pick'] },
  'a value returned from an else': { text: 'function pick(a: boolean) {\n  if (a) {\n    return null\n  }\n  else {\n    return 2\n  }\n}', found: ['planted.ts:6 pick'] },
  'a value returned from a switch in an arrow': { text: 'const lane = (a: string) => {\n  switch (a) {\n    case \'x\':\n      return 1\n    default:\n      return undefined\n  }\n}', found: ['planted.ts:4 lane'] },
  'a value returned from an if in a loop of a property': { text: 'const parts = { pick: (all: number[]) => {\n  for (const each of all) {\n    if (each > 1)\n      return each\n  }\n} }', found: ['planted.ts:4 pick'] },
  'an if that returns null, undefined or nothing': { text: 'function run(a: number) {\n  if (a === 1)\n    return null\n  if (a === 2)\n    return undefined\n  if (a === 3)\n    return\n  return a\n}', found: [] },
  'an if that throws': { text: 'function run(a: boolean) {\n  if (a)\n    throw new Error(\'no\')\n  return a\n}', found: [] },
  'an if that calls': { text: 'function run(a: boolean) {\n  if (a)\n    start(() => {\n      return 1\n    })\n  return a\n}', found: [] },
}

const PLANTED_QUERIES: Record<string, { text: string, found: string[] }> = {
  'a prepare on a connection': { text: 'const reads = {\n  stopOf: (db: Bus) => db.prepare(SQL).get(1),\n}', found: ['planted.ts:2 stopOf'] },
  'an exec on any object': { text: 'function drop(parts: Parts) {\n  parts.bus.exec(SQL)\n}', found: ['planted.ts:2 drop'] },
  'a prepare called by its key': { text: 'function read(db: Bus) {\n  return db[\'prepare\'](SQL)\n}', found: ['planted.ts:2 read'] },
  'a reading named and not called': { text: 'const reads = { stopOf, exec: run }\nprepare(reads)', found: [] },
}

const OWN = path.relative(REPO_ROOT, import.meta.filename).split(path.sep).join('/')
const CROWD = Array.from({ length: 20 }, (_, index) => `scripts/tests/crowd/crowd-${index}.test.ts`)
const CROWD_SECONDS = 100
const OWN_SECONDS = 200

describe('the composition root of the supervisor wires and decides nothing', () => {
  it('no composition file of the supervisor returns a decision from a branch', () => {
    expect(findingsInTheRoot(decisionsIn)).toEqual([])
  })

  it('a planted branch that returns a value is found, and one that returns null or throws is not', () => {
    for (const [name, { text, found }] of Object.entries(PLANTED_DECISIONS))
      expect(findings('planted.ts', text, decisionsIn), name).toEqual(found)
  })

  it('no composition file of the supervisor runs a query', () => {
    expect(findingsInTheRoot(queriesIn)).toEqual([])
    for (const [name, { text, found }] of Object.entries(PLANTED_QUERIES))
      expect(findings('planted.ts', text, queriesIn), name).toEqual(found)
  })

  it('the gate holds this test as a seal', () => {
    const graph: Graph = new Map([OWN, ROOT_FILE, ...CROWD].map((file): [string, string[]] => [file, []]))
    const ownText = readFileSync(import.meta.filename, 'utf8')
    const textOf = (file: string): string => file === OWN ? ownText : ''
    const lists: SessionLists = { failing: [], slow: [OWN], weights: () => ({ [OWN]: OWN_SECONDS, ...Object.fromEntries(CROWD.map(test => [test, CROWD_SECONDS])) }) }
    expect(isSeal(OWN)).toBe(false)
    expect(repositoryTests(graph, textOf).get(OWN)).toEqual(['scripts/supervisor/composition*.ts'])
    for (const size of ['XS', 'S', 'M', 'L']) {
      const card: SessionCard = { reading: { layers: [], paths: [], tests: CROWD }, witnesses: [], touches: [], size }
      for (const width of GATE_WIDTHS)
        expect(gateSelection([ROOT_FILE], graph, card, textOf, undefined, lists, NO_BASE, width).run.tests, `${width} ${size}`).toContain(OWN)
      expect(gateSelection([ROOT_FILE], graph, card, textOf, undefined, lists, NO_BASE, 'tier').skipped?.budget?.trimmed.length, size).toBeGreaterThan(0)
    }
  })
})
