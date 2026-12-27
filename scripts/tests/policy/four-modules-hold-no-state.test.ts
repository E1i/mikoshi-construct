import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const STATELESS_MODULES = ['scripts/ports/git.ts', 'scripts/core/declarations.ts', 'scripts/scratch/run-root.ts', 'src/detect/package-manager.ts']

const COLLECTIONS: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Array'])
const WRITING_METHODS: ReadonlySet<string> = new Set(['set', 'add', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'])
const WRITING_STATICS: ReadonlySet<string> = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set', 'deleteProperty'])
const STATIC_OWNERS: ReadonlySet<string> = new Set(['Object', 'Reflect'])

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

function rootNameOf(node: ts.Expression): string | null {
  const value = bare(node)
  if (ts.isIdentifier(value))
    return value.text
  return ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value) ? rootNameOf(value.expression) : null
}

function isAssignment(node: ts.Node): node is ts.BinaryExpression {
  return ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
}

function isStep(node: ts.Node): node is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression {
  return (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
    && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
}

function nameWrittenByCall(node: ts.CallExpression): string | null {
  if (!ts.isPropertyAccessExpression(node.expression))
    return null
  const { expression: owner, name } = node.expression
  if (ts.isIdentifier(owner) && STATIC_OWNERS.has(owner.text))
    return WRITING_STATICS.has(name.text) && node.arguments[0] !== undefined ? rootNameOf(node.arguments[0]) : null
  return WRITING_METHODS.has(name.text) ? rootNameOf(owner) : null
}

function nameWrittenBy(node: ts.Node): string | null {
  if (isAssignment(node))
    return rootNameOf(node.left)
  if (isStep(node))
    return rootNameOf(node.operand)
  if (ts.isDeleteExpression(node))
    return rootNameOf(node.expression)
  return ts.isCallExpression(node) ? nameWrittenByCall(node) : null
}

function namesWrittenInFunctions(source: ts.SourceFile): Set<string> {
  const written = new Set<string>()
  const visit = (node: ts.Node, inFunction: boolean): void => {
    const name = inFunction ? nameWrittenBy(node) : null
    if (name !== null)
      written.add(name)
    ts.forEachChild(node, child => visit(child, inFunction || ts.isFunctionLike(node)))
  }
  visit(source, false)
  return written
}

function stateHeldBy(text: string): string[] {
  const source = ts.createSourceFile('module.ts', text, ts.ScriptTarget.Latest, true)
  const written = namesWrittenInFunctions(source)
  return source.statements.filter(ts.isVariableStatement).flatMap(({ declarationList }) => {
    const isConst = (declarationList.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const
    return declarationList.declarations
      .filter(({ name, initializer }) => !isConst || (isWritable(initializer) && written.has(name.getText(source))))
      .map(({ name }) => name.getText(source))
  })
}

const PLANTED: Record<string, { text: string, held: string[] }> = {
  'a let nobody writes': { text: 'let root: string | undefined', held: ['root'] },
  'an exported var': { text: 'export var count = 0', held: ['count'] },
  'an array pushed to in an arrow': { text: 'const SEEN: string[] = []\nconst see = (name: string) => SEEN.push(name)', held: ['SEEN'] },
  'an object literal assigned by key': { text: 'const CACHE = {} as Record<string, string>\nfunction keep(key: string) { CACHE[key] = key }', held: ['CACHE'] },
  'a nested field stepped': { text: 'const STATE = { runs: { count: 0 } }\nfunction run() { STATE.runs.count++ }', held: ['STATE'] },
  'a key deleted': { text: 'const CACHE = { a: 1 }\nfunction drop() { delete CACHE.a }', held: ['CACHE'] },
  'an object written through Object.assign': { text: 'const STATE = {}\nfunction keep() { Object.assign(STATE, { a: 1 }) }', held: ['STATE'] },
  'a weak map written in a method': { text: 'const RAW = new WeakMap()\nclass Port { keep(key: object) { RAW.set(key, 1) } }', held: ['RAW'] },
  'a set only read': { text: 'const NAMES = new Set([\'a\'])\nfunction has(name: string) { return NAMES.has(name) }', held: [] },
  'a map filled while the module loads': { text: 'const NAMES = new Map()\nNAMES.set(\'a\', 1)', held: [] },
  'a let and a map inside a function': { text: 'function count() { let at = 0; const seen = new Map(); at += 1; seen.set(at, at); return seen }', held: [] },
  'a const copied by Object.assign': { text: 'const BASE = { a: 1 }\nfunction copy() { return Object.assign({}, BASE) }', held: [] },
}

describe('modules without state at their top level', () => {
  it('none of the four modules holds state at its top level', () => {
    const held = STATELESS_MODULES.map(file => [file, stateHeldBy(readFileSync(path.join(REPO_ROOT, file), 'utf8'))])
    expect(held).toEqual(STATELESS_MODULES.map(file => [file, []]))
  })

  it('a planted let and a planted map written in a function are both found', () => {
    expect(stateHeldBy('let cache: string | undefined\nconst MEMO = new Map<string, string>()\nfunction keep(key: string) { MEMO.set(key, key) }')).toEqual(['cache', 'MEMO'])
  })

  it.each(Object.entries(PLANTED))('%s', (_name, { text, held }) => {
    expect(stateHeldBy(text)).toEqual(held)
  })
})
