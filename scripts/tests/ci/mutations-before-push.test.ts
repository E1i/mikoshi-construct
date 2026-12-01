import type { BranchCard, Selection } from '../../ci/prepush.js'
import type { TestWeights } from '../../ci/shard.js'
import type { Matrix, MatrixMutation, RunTest } from '../../cli/check-matrix.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fitMutations, mutationGate, mutationSeconds, RUNS_PER_MUTATION, SURVIVED_HEADER, UNCHECKED } from '../../ci/gate-mutations.js'
import { mutationStep, withinBudget } from '../../ci/prepush.js'
import { budgetOf, SIZE_BUDGET_SECONDS } from '../../ci/select.js'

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

function tree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mutations-before-push-'))
  roots.push(root)
  for (const [file, text] of [[FILE, SOURCE], [UNTOUCHED, SOURCE], [WITNESS, ''], [CHEAP, ''], [HEAVY, ''], [LAYER_TEST, '']] as const) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

function mutation(id: string, file: string, name: 'a' | 'b' | 'c', killedBy: string): MatrixMutation {
  return { card: 2525, id, file, layer: 'ci', operator: `${name} → 0`, find: `${name} = `, replacement: `${name} = 0 + `, killedBy }
}

const UNPREDICTED = mutation('M1', FILE, 'a', CHEAP)
const PREDICTED = mutation('M2', FILE, 'b', WITNESS)
const OVER_BUDGET = mutation('M3', FILE, 'c', HEAVY)
const ELSEWHERE = mutation('M4', UNTOUCHED, 'a', CHEAP)

function matrixOf(mutations: MatrixMutation[]): Matrix {
  return { full: null, layers: [{ layer: 'ci', tests: [WITNESS, CHEAP, HEAVY], mutations }], skipped: [] }
}

const CARD: BranchCard = { kind: 'card', card: 2525, touches: [FILE], reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS], size: 'S' }

function mutatedIn(root: string): boolean {
  return readFileSync(path.join(root, FILE), 'utf8').includes('= 0 + ')
}

function recording(ran: string[], killers: readonly string[] = []): RunTest {
  return (root, test) => {
    const mutated = mutatedIn(root)
    ran.push(`${test}:${mutated ? 'mutated' : 'clean'}`)
    return mutated && killers.includes(test) ? 'failed' : 'passed'
  }
}

function sGateSelection(): Selection {
  const graph = new Map([[WITNESS, [FILE]], [LAYER_TEST, [FILE]]])
  return withinBudget({ changed: [FILE], run: { kind: 'layers', layers: ['ci'], tests: [LAYER_TEST, WITNESS] }, why: 'an S fixture' }, graph, CARD, WEIGHTS)
}

describe('mutations before push: the card session mutates its own changed code', () => {
  it('a surviving mutation no witness predicted, on a changed file, fails the session gate, so the bus does not push', async () => {
    const root = tree()
    const ran: string[] = []
    const lines: string[] = []

    const code = await mutationStep([FILE], new Map(), CARD, {
      log: line => lines.push(line),
      mutations: (changed, _graph, witnesses) => mutationGate({ matrix: () => matrixOf([UNPREDICTED]), witnesses, changed, root, runTest: recording(ran) }),
    })

    expect(code).toBe(1)
    expect(ran).toEqual([`${CHEAP}:clean`, `${CHEAP}:mutated`])
    expect(lines.join('\n')).toBe([SURVIVED_HEADER, `survived: ${FILE}:1 ${UNPREDICTED.operator}`].join('\n'))
    expect(readFileSync(path.join(root, FILE), 'utf8')).toBe(SOURCE)
  })

  it('once a test kills it the same gate is green and the push goes', async () => {
    const root = tree()

    const gate = await mutationGate({ matrix: () => matrixOf([UNPREDICTED]), witnesses: [WITNESS], changed: [FILE], root, runTest: recording([], [CHEAP]) })

    expect(gate).toEqual({ lines: [], code: 0 })
  })

  it('stays scoped to the changed code: a mutation on a file the change did not touch never runs', async () => {
    const root = tree()
    const ran: string[] = []

    const gate = await mutationGate({ matrix: () => matrixOf([ELSEWHERE]), witnesses: [WITNESS], changed: [FILE], root, runTest: recording(ran) })

    expect(gate).toEqual({ lines: [], code: 0 })
    expect(ran).toEqual([])
  })

  it('on an S fixture the gate run with the widened mutations stays within the session gate budget, cutting the mutation set and not the budget', async () => {
    const root = tree()
    const selection = sGateSelection()
    const budget = selection.skipped!.budget!
    const ran: string[] = []
    const lines: string[] = []
    const offered: (number | null)[] = []

    const code = await mutationStep([FILE], new Map(), CARD, {
      log: line => lines.push(line),
      mutations: async (changed, _graph, witnesses, seconds) => {
        offered.push(seconds)
        return mutationGate({ matrix: () => matrixOf([OVER_BUDGET, UNPREDICTED, PREDICTED]), witnesses, changed, root, runTest: recording(ran, [WITNESS, CHEAP, HEAVY]), budget: { seconds: seconds!, weights: WEIGHTS } })
      },
    }, budget)

    const ranSeconds = ran.reduce((sum, run) => sum + WEIGHTS[run.split(':')[0]!]!, 0)
    expect(budget.limit).toBe(SIZE_BUDGET_SECONDS.S)
    expect(budget.limit).toBe(budgetOf('S'))
    expect(budget.seconds).toBe(255)
    expect(offered).toEqual([budget.limit - budget.seconds])
    expect(code).toBe(0)
    expect(ran).toEqual([`${CHEAP}:clean`, `${CHEAP}:mutated`, `${WITNESS}:clean`, `${WITNESS}:mutated`])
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
