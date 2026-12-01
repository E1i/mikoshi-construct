import type { GateMatrix, GateMutation, GateResult, MutationRunner } from '../../ci/gate-mutations.js'
import type { SizedBudget } from '../../ci/select.js'
import type { TestWeights } from '../../ci/shard.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fitMutations, mutationGate, mutationSeconds, mutationStep, RUNS_PER_MUTATION, SURVIVED_HEADER, UNCHECKED } from '../../ci/gate-mutations.js'
import { budgetOf, budgetPlan, SIZE_BUDGET_SECONDS } from '../../ci/select.js'

const FILE = 'scripts/ci/changed.ts'
const UNTOUCHED = 'scripts/ci/untouched.ts'
const WITNESS = 'scripts/tests/ci/changed-witness.test.ts'
const CHEAP = 'scripts/tests/ci/changed-cheap.test.ts'
const HEAVY = 'scripts/tests/ci/changed-heavy.test.ts'
const LAYER_TEST = 'scripts/tests/ci/changed-layer.test.ts'
const SOURCE = 'export const a = 1\nexport const b = 2\nexport const c = 3\n'
const WEIGHTS: TestWeights = { [WITNESS]: 5, [CHEAP]: 10, [HEAVY]: 100, [LAYER_TEST]: 250 }
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Mutation extends GateMutation { readonly replacement: string }

function tree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mutations-before-push-'))
  roots.push(root)
  for (const [file, text] of [[FILE, SOURCE], [UNTOUCHED, SOURCE]] as const) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

function mutation(file: string, name: 'a' | 'b' | 'c', killedBy: string): Mutation {
  return { file, operator: `${name} → 0`, find: `${name} = `, replacement: `${name} = 0 + `, killedBy }
}

const UNPREDICTED = mutation(FILE, 'a', CHEAP)
const PREDICTED = mutation(FILE, 'b', WITNESS)
const OVER_BUDGET = mutation(FILE, 'c', HEAVY)
const ELSEWHERE = mutation(UNTOUCHED, 'a', CHEAP)

function matrixOf(mutations: Mutation[]): GateMatrix<Mutation> {
  return { full: null, layers: [{ mutations }] }
}

const CARD = { witnesses: [WITNESS] }

function fakeRunner(root: string, ran: string[], killers: readonly string[] = []): MutationRunner<Mutation> {
  return async (mutations) => {
    const results: GateResult<Mutation>[] = []
    for (const one of mutations) {
      const target = path.join(root, one.file)
      const original = readFileSync(target, 'utf8')
      ran.push(`${one.killedBy}:clean`)
      writeFileSync(target, original.replace(one.find!, one.replacement))
      ran.push(`${one.killedBy}:mutated`)
      writeFileSync(target, original)
      results.push({ mutation: one, outcome: killers.includes(one.killedBy!) ? 'killed' : 'survived', why: null })
    }
    return results
  }
}

function sGateBudget(): SizedBudget {
  const limit = budgetOf('S')
  const plan = budgetPlan([LAYER_TEST, WITNESS], CARD.witnesses, [LAYER_TEST], WEIGHTS, limit)
  return { trimmed: plan.trimmed, seconds: plan.seconds, limit, size: 'S' }
}

describe('mutations before push: the card session mutates its own changed code', () => {
  it('a surviving mutation no witness predicted, on a changed file, fails the session gate, so the bus does not push', async () => {
    const root = tree()
    const ran: string[] = []
    const lines: string[] = []

    const code = await mutationStep([FILE], new Map(), CARD, {
      log: line => lines.push(line),
      mutations: (changed, _graph, witnesses) => mutationGate({ matrix: () => matrixOf([UNPREDICTED]), run: fakeRunner(root, ran), witnesses, changed, root }),
    })

    expect(code).toBe(1)
    expect(ran).toEqual([`${CHEAP}:clean`, `${CHEAP}:mutated`])
    expect(lines.join('\n')).toBe([SURVIVED_HEADER, `survived: ${FILE}:1 ${UNPREDICTED.operator}`].join('\n'))
    expect(readFileSync(path.join(root, FILE), 'utf8')).toBe(SOURCE)
  })

  it('once a test kills it the same gate is green and the push goes', async () => {
    const root = tree()

    const gate = await mutationGate({ matrix: () => matrixOf([UNPREDICTED]), run: fakeRunner(root, [], [CHEAP]), witnesses: [WITNESS], changed: [FILE], root })

    expect(gate).toEqual({ lines: [], code: 0 })
  })

  it('stays scoped to the changed code: a mutation on a file the change did not touch never runs', async () => {
    const root = tree()
    const ran: string[] = []

    const gate = await mutationGate({ matrix: () => matrixOf([ELSEWHERE]), run: fakeRunner(root, ran), witnesses: [WITNESS], changed: [FILE], root })

    expect(gate).toEqual({ lines: [], code: 0 })
    expect(ran).toEqual([])
  })

  it('on an S fixture the gate run with the widened mutations stays within the session gate budget, cutting the mutation set and not the budget', async () => {
    const root = tree()
    const budget = sGateBudget()
    const ran: string[] = []
    const lines: string[] = []
    const offered: (number | null)[] = []
    const ceilings: number[] = []
    const runner = fakeRunner(root, ran, [WITNESS, CHEAP, HEAVY])

    const code = await mutationStep([FILE], new Map(), CARD, {
      log: line => lines.push(line),
      mutations: async (changed, _graph, witnesses, seconds) => {
        offered.push(seconds)
        return mutationGate({ matrix: () => matrixOf([OVER_BUDGET, UNPREDICTED, PREDICTED]), run: async (mutations, ceilingMs) => {
          ceilings.push(ceilingMs)
          return runner(mutations, ceilingMs)
        }, witnesses, changed, root, budget: { seconds: seconds!, weights: WEIGHTS } })
      },
    }, budget)

    const ranSeconds = ran.reduce((sum, run) => sum + WEIGHTS[run.split(':')[0]!]!, 0)
    expect(budget.limit).toBe(SIZE_BUDGET_SECONDS.S)
    expect(budget.seconds).toBe(255)
    expect(offered).toEqual([budget.limit - budget.seconds])
    expect(ceilings).toEqual([(budget.limit - budget.seconds) * 1000])
    expect(code).toBe(0)
    expect(ran).toEqual([`${WITNESS}:clean`, `${WITNESS}:mutated`, `${CHEAP}:clean`, `${CHEAP}:mutated`])
    expect(budget.seconds + ranSeconds).toBeLessThanOrEqual(budgetOf('S'))
    expect(lines).toEqual([`${UNCHECKED}: 1 mutations on the changed files did not fit the 45 s the session gate's budget leaves after its tests; review checks them`])
  })

  it('fits witness-predicted mutations first, then the cheapest, and never plans past the seconds it is given', () => {
    const fit = fitMutations([OVER_BUDGET, UNPREDICTED, PREDICTED], [WITNESS], { seconds: 45, weights: WEIGHTS })

    expect(fit.kept).toEqual([PREDICTED, UNPREDICTED])
    expect(fit.cut).toEqual([OVER_BUDGET])
    expect(fit.seconds).toBe(RUNS_PER_MUTATION * (WEIGHTS[WITNESS]! + WEIGHTS[CHEAP]!))
    expect(mutationSeconds(OVER_BUDGET, WEIGHTS)).toBeGreaterThan(45 - fit.seconds)
    expect(fitMutations([PREDICTED], [WITNESS], { seconds: 0, weights: WEIGHTS }).kept).toEqual([])
  })
})
