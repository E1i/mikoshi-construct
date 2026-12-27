import type { Graph } from '../../ci/layers.js'
import type { GateWidth, Selection } from '../../ci/prepush.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { judgesMet, NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection } from '../../ci/prepush.js'
import { budgetOf } from '../../ci/select.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SELF = 'scripts/tests/policy/module-state-seal.test.ts'
const PLANTED_FILE = 'scripts/planted.ts'
const SOURCE_TREES = ['scripts', 'src']
const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const TEST_FILE = /\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/
const OUTSIDE_THE_SOURCES: ReadonlySet<string> = new Set(['tests', 'node_modules'])
const HOLDS_STATE_BY_THE_OWNERS_WORD = 'scripts/ci/mutants/child.ts'

const COLLECTIONS: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Array'])
const WRITING_METHODS: ReadonlySet<string> = new Set(['set', 'add', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'])
const WRITING_STATICS: ReadonlySet<string> = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set', 'deleteProperty'])
const STATIC_OWNERS: ReadonlySet<string> = new Set(['Object', 'Reflect'])

function sourceFiles(): string[] {
  return SOURCE_TREES
    .flatMap(tree => readdirSync(path.join(REPO_ROOT, tree), { recursive: true, encoding: 'utf8' }).map(file => path.posix.join(tree, file.split(path.sep).join('/'))))
    .filter(file => SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !file.split('/').some(segment => OUTSIDE_THE_SOURCES.has(segment)))
    .sort()
}

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function bare(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ? bare(node.expression) : node
}

function isWritable(initializer: ts.Expression | undefined): boolean {
  if (initializer === undefined)
    return false
  const value = bare(initializer)
  return ts.isObjectLiteralExpression(value)
    || ts.isArrayLiteralExpression(value)
    || (ts.isNewExpression(value) && ts.isIdentifier(value.expression) && COLLECTIONS.has(value.expression.text))
}

function rootOf(node: ts.Expression): ts.Identifier | null {
  const value = bare(node)
  if (ts.isIdentifier(value))
    return value
  return ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value) ? rootOf(value.expression) : null
}

function isAssignment(node: ts.Node): node is ts.BinaryExpression {
  return ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
}

function isStep(node: ts.Node): node is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression {
  return (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
    && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
}

function writtenByCall(node: ts.CallExpression): ts.Identifier | null {
  if (!ts.isPropertyAccessExpression(node.expression))
    return null
  const { expression: owner, name } = node.expression
  if (ts.isIdentifier(owner) && STATIC_OWNERS.has(owner.text))
    return WRITING_STATICS.has(name.text) && node.arguments[0] !== undefined ? rootOf(node.arguments[0]) : null
  return WRITING_METHODS.has(name.text) ? rootOf(owner) : null
}

function writtenBy(node: ts.Node): ts.Identifier | null {
  if (isAssignment(node))
    return rootOf(node.left)
  if (isStep(node))
    return rootOf(node.operand)
  if (ts.isDeleteExpression(node))
    return rootOf(node.expression)
  return ts.isCallExpression(node) ? writtenByCall(node) : null
}

function boundNames(name: ts.BindingName): string[] {
  return ts.isIdentifier(name) ? [name.text] : name.elements.flatMap(element => ts.isBindingElement(element) ? boundNames(element.name) : [])
}

function namesOfList(list: ts.Node | undefined): string[] {
  return list !== undefined && ts.isVariableDeclarationList(list) ? list.declarations.flatMap(({ name }) => boundNames(name)) : []
}

function namesOfStatement(statement: ts.Statement): string[] {
  if (ts.isVariableStatement(statement))
    return namesOfList(statement.declarationList)
  return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name !== undefined ? [statement.name.text] : []
}

function namesDeclaredIn(scope: ts.Node): string[] {
  if (ts.isFunctionLike(scope))
    return scope.parameters.flatMap(({ name }) => boundNames(name))
  if (ts.isBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope))
    return scope.statements.flatMap(namesOfStatement)
  if (ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope))
    return namesOfList(scope.initializer)
  return ts.isCatchClause(scope) && scope.variableDeclaration !== undefined ? boundNames(scope.variableDeclaration.name) : []
}

function isOfTheModule(name: ts.Identifier): boolean {
  for (let scope: ts.Node = name.parent; !ts.isSourceFile(scope); scope = scope.parent) {
    if (namesDeclaredIn(scope).includes(name.text))
      return false
  }
  return true
}

function namesWrittenInFunctions(source: ts.SourceFile): Set<string> {
  const written = new Set<string>()
  const visit = (node: ts.Node, inFunction: boolean): void => {
    const name = inFunction ? writtenBy(node) : null
    if (name !== null && isOfTheModule(name))
      written.add(name.text)
    ts.forEachChild(node, child => visit(child, inFunction || ts.isFunctionLike(node)))
  }
  visit(source, false)
  return written
}

function stateHeldBy(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const written = namesWrittenInFunctions(source)
  return source.statements.filter(ts.isVariableStatement).flatMap(({ declarationList }) => {
    const isConst = (declarationList.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const
    return declarationList.declarations
      .filter(({ name, initializer }) => !isConst || (isWritable(initializer) && written.has(name.getText(source))))
      .map(({ name }) => `${file}:${source.getLineAndCharacterOfPosition(name.getStart(source)).line + 1}: ${name.getText(source)}`)
  })
}

const PLANTED: Record<string, { text: string, held: string[] }> = {
  'a let nobody writes': { text: 'let root: string | undefined', held: ['1: root'] },
  'an exported var': { text: 'export var count = 0', held: ['1: count'] },
  'an array pushed to in an arrow': { text: 'const SEEN: string[] = []\nconst see = (name: string) => SEEN.push(name)', held: ['1: SEEN'] },
  'an object literal assigned by key': { text: 'const CACHE = {} as Record<string, string>\nfunction keep(key: string) { CACHE[key] = key }', held: ['1: CACHE'] },
  'a nested field stepped': { text: 'const STATE = { runs: { count: 0 } }\nfunction run() { STATE.runs.count++ }', held: ['1: STATE'] },
  'a key deleted': { text: 'const CACHE = { a: 1 }\nfunction drop() { delete CACHE.a }', held: ['1: CACHE'] },
  'an object written through Object.assign': { text: 'const STATE = {}\nfunction keep() { Object.assign(STATE, { a: 1 }) }', held: ['1: STATE'] },
  'a weak map written in a method': { text: 'const RAW = new WeakMap()\nclass Port { keep(key: object) { RAW.set(key, 1) } }', held: ['1: RAW'] },
  'a map written beside a local of its name in another function': { text: 'const KEPT = new Map()\nfunction own() { const KEPT = new Map(); KEPT.set(1, 1) }\nfunction keep() { KEPT.set(1, 1) }', held: ['1: KEPT'] },
  'a set only read': { text: 'const NAMES = new Set([\'a\'])\nfunction has(name: string) { return NAMES.has(name) }', held: [] },
  'a map filled while the module loads': { text: 'const NAMES = new Map()\nNAMES.set(\'a\', 1)', held: [] },
  'a let and a map inside a function': { text: 'function count() { let at = 0; const seen = new Map(); at += 1; seen.set(at, at); return seen }', held: [] },
  'a const copied by Object.assign': { text: 'const BASE = { a: 1 }\nfunction copy() { return Object.assign({}, BASE) }', held: [] },
  'a local, a parameter, a loop name and a caught name that shadow the const': { text: 'const lines: string[] = []\nfunction own() { const lines: string[] = []; lines.push(\'a\') }\nfunction given(lines: string[]) { lines.push(\'a\') }\nfunction each(all: string[][]) { for (const lines of all) lines.push(\'a\') }\nfunction caught() { try { own() } catch (lines) { lines.push(\'a\') } }', held: [] },
  'the place of a sticky regex': { text: 'const WORD = /a/y\nfunction at(place: number) { WORD.lastIndex = place }', held: [] },
  'an instance of a class': { text: 'const LOG = new SkipLog()\nfunction keep() { LOG.set(1, 1) }', held: [] },
}

describe('no module holds state at its top level', () => {
  it('no module of scripts or src holds changing state at its top level', () => {
    const files = sourceFiles()

    expect(files).toEqual(expect.arrayContaining(['scripts/core/db.ts', 'scripts/ci/layers.ts', 'scripts/contract/factory/modules.ts', 'src/cli.ts', HOLDS_STATE_BY_THE_OWNERS_WORD]))
    expect(files.filter(file => file !== HOLDS_STATE_BY_THE_OWNERS_WORD).flatMap(file => stateHeldBy(file, textOf(file)))).toEqual([])
  })

  it('a planted let and a collection written in a function are found, and a write while the module loads is not', () => {
    const planted = ['const LOADED = new Map<string, string>()', 'LOADED.set(\'a\', \'a\')', 'let cache: string | undefined', 'const MEMO = new Map<string, string>()', 'function keep(key: string) { MEMO.set(key, key) }'].join('\n')

    expect(stateHeldBy(PLANTED_FILE, planted)).toEqual([`${PLANTED_FILE}:3: cache`, `${PLANTED_FILE}:4: MEMO`])
  })

  it.each(Object.entries(PLANTED))('%s', (_name, { text, held }) => {
    expect(stateHeldBy(PLANTED_FILE, text)).toEqual(held.map(found => `${PLANTED_FILE}:${found}`))
  })

  it('the gate holds this test as a seal', () => {
    const changed = 'scripts/core/db.ts'
    const graph: Graph = new Map([[changed, []], [SELF, []]])
    const card = { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [], size: 'XS' }
    const selected = (seconds: number, width: GateWidth): Selection =>
      gateSelection([changed], graph, card, textOf, { files: {}, folders: {} }, { failing: [], slow: [SELF], weights: () => ({ [SELF]: seconds }) }, NO_BASE, width)

    expect(SEAL_TESTS).not.toContain(SELF)
    expect(judgesMet(repositoryTests(graph, textOf), [changed])).toEqual([SELF])
    expect(judgesMet(repositoryTests(graph, textOf), ['src/cli.ts'])).toEqual([SELF])
    for (const width of GATE_WIDTHS)
      expect(selected(budgetOf(card.size), width).run.tests, width).toContain(SELF)
    expect(selected(budgetOf(card.size) + 1, 'closure').run.tests).toContain(SELF)
  })
})
