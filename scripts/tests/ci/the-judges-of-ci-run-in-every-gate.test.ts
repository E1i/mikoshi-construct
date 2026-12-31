import type { Graph } from '../../ci/layers.js'
import type { GateWidth, SessionCard, SessionLists } from '../../ci/prepush.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CI_JUDGE_TESTS, NO_BASE, registryTier, SEAL_TESTS, selectRun, WIDE_CI_JUDGE_TESTS } from '../../ci/layers.js'
import { changesSince, gateBase, gateSelection, SESSION_SLOW_TESTS } from '../../ci/prepush.js'
import { SANDBOX_FAILING } from '../../ci/sandbox-failing.js'
import { budgetLine, budgetOf, ciJudgesIn, planWithSeals, readTestWeights, windowPlan } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const WEIGHTS = readTestWeights()
const MAP: LayerMap = { files: {}, folders: {} }
const LISTS: SessionLists = { failing: [], slow: SESSION_SLOW_TESTS, weights: () => WEIGHTS }
const SUBJECT = 'scripts/ci/subject.ts'
const EARLIER = 'scripts/ports/earlier.ts'
const ROUND_HEAD = 'a'.repeat(40)
const MAIN = 'b'.repeat(40)
const SIZES = ['XS', 'S', 'M', 'L', undefined] as const
const WIDTHS: readonly GateWidth[] = ['narrow', 'tier', 'closure']
const EVERY_JUDGE = [...CI_JUDGE_TESTS, ...WIDE_CI_JUDGE_TESTS]
const IMPORTERS = Object.keys(WEIGHTS).filter(test => !EVERY_JUDGE.includes(test) && !SEAL_TESTS.includes(test))
const GRAPH: Graph = new Map<string, string[]>([
  [SUBJECT, []],
  [EARLIER, []],
  ...[...SEAL_TESTS, ...EVERY_JUDGE].map((test): [string, string[]] => [test, []]),
  ...IMPORTERS.map((test): [string, string[]] => [test, [SUBJECT]]),
])
const JUDGES_OF_SIZE = { XS: CI_JUDGE_TESTS, S: CI_JUDGE_TESTS, M: EVERY_JUDGE, L: EVERY_JUDGE, unsized: EVERY_JUDGE }

function cardOf(size: string | undefined): SessionCard {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [SUBJECT], ...(size === undefined ? {} : { size }) }
}

function toMilliseconds(seconds: number): number {
  return Math.round(seconds * 1000) / 1000
}

function secondsOf(tests: readonly string[]): number {
  return toMilliseconds(tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0))
}

function changedOf(round: string | null): string[] {
  const read = (args: readonly string[]): string => {
    if (args[0] === 'diff')
      return args.at(-1) === ROUND_HEAD ? `${SUBJECT}\0` : `${SUBJECT}\0${EARLIER}\0`
    return args[0] === 'ls-files' ? '' : `${MAIN}\n`
  }
  return changesSince(read, gateBase(read, round, { successfulRunsOnMain: () => ({ kind: 'read', value: [] }) }).sha)
}

const PUSHES = [{ gate: 'a push', changed: changedOf(null) }, { gate: 'an answer round', changed: changedOf(ROUND_HEAD) }]

describe('the judges of the derived registries and contract seals run in every gate that lets a push out', () => {
  it('every size and width, for a push and for a round, runs every judge of its size and stays within its budget', () => {
    expect(PUSHES.map(({ changed }) => changed)).toEqual([[SUBJECT, EARLIER], [SUBJECT]])
    for (const { gate, changed } of PUSHES) {
      for (const size of SIZES) {
        const judges = JUDGES_OF_SIZE[size ?? 'unsized']
        expect([...ciJudgesIn(GRAPH, size)].sort()).toEqual([...judges].sort())
        for (const width of WIDTHS) {
          const label = `${gate} ${width} ${size ?? 'unsized'}`
          const { run, skipped } = gateSelection(changed, GRAPH, cardOf(size), () => '', MAP, LISTS, NO_BASE, width)
          expect(run.tests, label).toEqual(expect.arrayContaining([...judges, ...SEAL_TESTS]))
          if (width === 'closure')
            continue
          const budget = skipped!.budget!
          expect(budget.trimmed.filter(test => judges.includes(test)), label).toEqual([])
          expect(budget.trimmed.length, label).toBeGreaterThan(0)
          expect(budget.limit, label).toBe(budgetOf(size))
          expect(secondsOf(run.tests), label).toBeLessThanOrEqual(budgetOf(size))
        }
      }
    }
  })

  it('the window gate of every size and a push with no card hold them too', () => {
    for (const size of SIZES) {
      const judges = JUDGES_OF_SIZE[size ?? 'unsized']
      const plan = windowPlan({ kind: 'layers', layers: [], tests: [] }, [SUBJECT], GRAPH, { witnesses: [], ...(size === undefined ? {} : { size }) }, WEIGHTS, MAP)
      expect(plan.run.tests, `window ${size ?? 'unsized'}`).toEqual(expect.arrayContaining([...judges]))
      expect(plan.budget.seconds).toBeLessThanOrEqual(budgetOf(size))
    }
    expect(gateSelection([SUBJECT], GRAPH, null, () => '', MAP, LISTS).run.tests).toEqual(expect.arrayContaining(EVERY_JUDGE))
  })

  it('they go after the witnesses and the seals and before the direct importers, light first', () => {
    const [light, heavy] = CI_JUDGE_TESTS as [string, string]
    const [seal] = SEAL_TESTS as [string]
    const near = 'scripts/tests/ci/near.test.ts'
    const witness = 'scripts/tests/ci/witness.test.ts'
    const graph: Graph = new Map([near, witness, seal, light, heavy].map((file): [string, string[]] => [file, []]))
    const planned = (weights: Record<string, number>): string[] => [...planWithSeals([near, witness], graph, { size: 'S', witnesses: [witness] }, [near], weights).budget.trimmed]
    expect(planned({ [witness]: 100, [seal]: 100, [light]: 40, [heavy]: 60, [near]: 1 })).toEqual([near])
    expect(planned({ [witness]: 100, [seal]: 100, [light]: 40, [heavy]: 61, [near]: 1 })).toEqual([heavy])
  })

  it('an S card that selects the two contract judges keeps their rank, and its budget line names them when they are trimmed', () => {
    const near = 'scripts/tests/ci/near.test.ts'
    const graph: Graph = new Map([near, ...WIDE_CI_JUDGE_TESTS].map((file): [string, string[]] => [file, []]))
    const { budget } = planWithSeals([near, ...WIDE_CI_JUDGE_TESTS], graph, { size: 'S', witnesses: [] }, [near], { ...WEIGHTS, [near]: 290 })
    expect(budget.trimmed).toEqual([...WIDE_CI_JUDGE_TESTS].sort())
    for (const judge of WIDE_CI_JUDGE_TESTS)
      expect(budgetLine('prepush', budget)).toContain(judge)
  })

  it('every listed file exists once, and none is on the sandbox list or the slow list', () => {
    expect(new Set([...EVERY_JUDGE, ...SEAL_TESTS]).size).toBe(EVERY_JUDGE.length + SEAL_TESTS.length)
    expect(EVERY_JUDGE.filter(test => !existsSync(path.join(ROOT, test)))).toEqual([])
    expect(EVERY_JUDGE.filter(test => WEIGHTS[test] === undefined)).toEqual([])
    const sandboxed = new Set(SANDBOX_FAILING.map(entry => entry.file))
    expect(EVERY_JUDGE.filter(test => sandboxed.has(test))).toEqual([])
    expect(EVERY_JUDGE.filter(test => SESSION_SLOW_TESTS.some(entry => entry.endsWith('/') ? test.startsWith(entry) : test === entry))).toEqual([])
  })

  it('both halves of the split generated-files test stay read by every change, the light half is a judge, and each has a weight of its own', () => {
    const light = 'scripts/tests/core/generated-files.test.ts'
    const heavy = 'scripts/tests/ci/contract-records-select-their-readers.test.ts'
    const graph: Graph = new Map([light, heavy].map((file): [string, string[]] => [file, []]))
    expect(CI_JUDGE_TESTS).toContain(light)
    expect(EVERY_JUDGE).not.toContain(heavy)
    expect(registryTier(graph, () => '')).toEqual([heavy, light])
    for (const changed of ['.changeset/x.md', 'docs/cli.md'])
      expect(selectRun([changed], graph, () => '', MAP), changed).toMatchObject({ kind: 'layers', tests: [heavy, light] })
    expect([light, heavy].filter(test => WEIGHTS[test] === undefined)).toEqual([])
  })

  it('a judge the graph does not hold is not added', () => {
    const graph: Graph = new Map([[SUBJECT, []], [CI_JUDGE_TESTS[0]!, []]])
    expect(ciJudgesIn(graph, 'L')).toEqual([CI_JUDGE_TESTS[0]])
    expect(gateSelection([SUBJECT], graph, cardOf('L'), () => '', MAP, LISTS, NO_BASE, 'tier').run.tests).toEqual([CI_JUDGE_TESTS[0]])
  })
})
