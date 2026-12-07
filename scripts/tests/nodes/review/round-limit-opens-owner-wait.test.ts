import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import * as tail from '../../../nodes/review/tail-card.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const REVIEW_WORKER = 'scripts/nodes/review/review-worker.ts'
const RECUTTER = 'RoundLimitRecutter'
const TAIL_CARD = './tail-card.js'

interface RecutterWiring {
  waitText: string | null
  importedFrom: string | null
}

function productionSource(): ts.SourceFile {
  return ts.createSourceFile(REVIEW_WORKER, readFileSync(path.join(ROOT, REVIEW_WORKER), 'utf8'), ts.ScriptTarget.Latest, true)
}

function recutterConstructions(source: ts.SourceFile): ts.NewExpression[] {
  const found: ts.NewExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === RECUTTER)
      found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function importOrigin(source: ts.SourceFile, name: string): string | null {
  for (const statement of source.statements.filter(ts.isImportDeclaration)) {
    const bindings = statement.importClause?.namedBindings
    if (bindings !== undefined && ts.isNamedImports(bindings) && bindings.elements.some(element => element.name.text === name && (element.propertyName ?? element.name).text === name))
      return (statement.moduleSpecifier as ts.StringLiteral).text
  }
  return null
}

function waitTextWiring(source: ts.SourceFile, construction: ts.NewExpression): RecutterWiring {
  const parts = construction.arguments?.[0]
  if (parts === undefined || !ts.isObjectLiteralExpression(parts))
    return { waitText: null, importedFrom: null }
  for (const property of parts.properties) {
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'waitText' && ts.isIdentifier(property.initializer))
      return { waitText: property.initializer.text, importedFrom: importOrigin(source, property.initializer.text) }
    if (ts.isShorthandPropertyAssignment(property) && property.name.text === 'waitText')
      return { waitText: 'waitText', importedFrom: importOrigin(source, 'waitText') }
  }
  return { waitText: null, importedFrom: null }
}

const PR = 2724
const CARD = PR + 100
const LIMIT_LINE = `PR #${PR} reached the review round limit (D-104).`
const REPEAT_LINE = `Review stopped on a repeat: every finding of this round on PR #${PR} repeats an earlier round.`
const STOP = { cardId: CARD, pr: PR, line: LIMIT_LINE }

describe('the review round limit', () => {
  it('a review that reaches the round limit opens an owner wait offering merge, slices or stop, with no re-cut outcome', () => {
    const wait = tail.limitWaitOf(STOP, null)

    expect(wait).toEqual({ need: 'decision', text: tail.limitChoiceLine(CARD, PR, LIMIT_LINE), card: CARD, pr: PR, lift: { on: ['decision', 'amend', 'pr-merged'] } })
    expect(wait!.text.startsWith(LIMIT_LINE)).toBe(true)
    for (const choice of tail.LIMIT_CHOICES)
      expect(wait!.text).toContain(choice)
    expect(wait!.text).toContain(`#${CARD}`)
  })

  it('a review that stops on a repeat opens the same choice, naming the repeat', () => {
    expect(tail.limitWaitOf({ ...STOP, line: REPEAT_LINE }, null)?.text).toBe(tail.limitChoiceLine(CARD, PR, REPEAT_LINE))
  })

  it.each(['recut', 'parked', 'owner_wait'])('a re-cut that routes the PR or opens its own wait (%s) leaves the review no second wait', (kind) => {
    expect(tail.limitWaitOf(STOP, { kind })).toBeNull()
  })

  it('the production re-cut opens its own owner wait with the merge / slices / stop choice line', () => {
    const source = productionSource()
    const constructions = recutterConstructions(source)

    expect(constructions).toHaveLength(1)
    expect(waitTextWiring(source, constructions[0]!)).toEqual({ waitText: 'limitChoiceLine', importedFrom: TAIL_CARD })
  })
})
