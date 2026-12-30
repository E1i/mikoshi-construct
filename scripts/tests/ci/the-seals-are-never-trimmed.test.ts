import type { Graph } from '../../ci/layers.js'
import type { GateWidth, SessionCard, SessionLists } from '../../ci/prepush.js'
import type { SandboxFailing } from '../../ci/sandbox-failing.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isSeal, NO_BASE, registryTier, SEAL_TESTS, sealsIn } from '../../ci/layers.js'
import { gateSelection, leftOut, SESSION_SLOW_TESTS, sessionArgs, skippedLines } from '../../ci/prepush.js'
import { SANDBOX_FAILING } from '../../ci/sandbox-failing.js'
import { budgetLine, budgetOf, ciJudgesIn, planWithSeals, readTestWeights, windowPlan } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const WEIGHTS = readTestWeights()
const MAP: LayerMap = { files: {}, folders: {} }
const NO_TEXT = (): string => ''
const LISTS: SessionLists = { failing: [], slow: [], weights: () => WEIGHTS }
const SUBJECT = 'scripts/ci/subject.ts'
const NEAR = 'scripts/tests/ci/near.test.ts'
const GRAPH: Graph = new Map<string, string[]>([
  [SUBJECT, []],
  [NEAR, [SUBJECT]],
  ...Object.keys(WEIGHTS).map((test): [string, string[]] => [test, []]),
])
const SIZES = ['XS', 'S', 'M', 'L', undefined] as const
const WIDTHS: readonly GateWidth[] = ['narrow', 'tier', 'closure']
const EVERY_GATE = WIDTHS.flatMap(width => SIZES.map(size => ({ width, size, label: size ?? 'unsized' })))

function cardOf(size: string | undefined, witnesses: readonly string[] = []): SessionCard {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: [...witnesses], touches: [SUBJECT], ...(size === undefined ? {} : { size }) }
}

function refusedEntry(file: string, test = ''): SandboxFailing {
  return { file, test, refused: 'spawnSync ps EPERM' }
}

function secondsOf(tests: readonly string[]): number {
  return tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0)
}

function selected(size: string | undefined, width: GateWidth, lists: SessionLists = LISTS): ReturnType<typeof gateSelection> {
  return gateSelection([SUBJECT], GRAPH, cardOf(size), NO_TEXT, MAP, lists, NO_BASE, width)
}

describe('the seals go first in the budget', () => {
  it('an M card whose tier is over its budget keeps every seal and trims other tests', () => {
    expect(secondsOf(registryTier(GRAPH, NO_TEXT))).toBeGreaterThan(budgetOf('M'))
    const { run, skipped } = selected('M', 'tier')
    const budget = skipped!.budget!
    expect(run.tests).toEqual(expect.arrayContaining([...SEAL_TESTS]))
    expect(new Set(run.tests).size).toBe(run.tests.length)
    expect(run.tests).toEqual([...run.tests].sort())
    expect(budget.trimmed.length).toBeGreaterThan(0)
    expect(budget.trimmed.filter(isSeal)).toEqual([])
    expect(budget.limit).toBe(budgetOf('M'))
    expect(budget.seconds).toBeLessThanOrEqual(budget.limit)
    expect(budget.seconds).toBeCloseTo(secondsOf(run.tests), 0)
  })

  it('a narrow gate, an XS card and the window gate hold every seal too', () => {
    for (const { width, size, label } of EVERY_GATE)
      expect(selected(size, width).run.tests, `${width} ${label}`).toEqual(expect.arrayContaining([...SEAL_TESTS]))
    expect(selected('S', 'narrow').run.tests).toEqual([NEAR, ...SEAL_TESTS, ...ciJudgesIn(GRAPH, 'S')].sort())
    for (const size of SIZES) {
      const run = { kind: 'layers' as const, layers: [], tests: [NEAR] }
      const plan = windowPlan(run, [SUBJECT], GRAPH, { witnesses: [], ...(size === undefined ? {} : { size }) }, WEIGHTS, MAP)
      const held = [NEAR, ...SEAL_TESTS, ...ciJudgesIn(GRAPH, size)].sort()
      expect(plan.run.tests, `window ${size ?? 'unsized'}`).toEqual(held)
      expect(plan.budget.seconds).toBeCloseTo(secondsOf(held), 0)
      expect(plan.budget.limit).toBe(budgetOf(size))
    }
  })

  it('every listed seal exists and none is on the sandbox list or the slow list', () => {
    expect(SEAL_TESTS).toHaveLength(2)
    expect(new Set(SEAL_TESTS).size).toBe(SEAL_TESTS.length)
    expect(SEAL_TESTS.filter(test => !existsSync(path.join(ROOT, test)))).toEqual([])
    const sandboxed = new Set(SANDBOX_FAILING.map(entry => entry.file))
    expect(SEAL_TESTS.filter(test => sandboxed.has(test))).toEqual([])
    expect(SEAL_TESTS.filter(test => SESSION_SLOW_TESTS.some(entry => entry.endsWith('/') ? test.startsWith(entry) : test === entry))).toEqual([])
  })

  it('a seal on the sandbox list or the slow list still runs, and any other test on them is still skipped', () => {
    const [sandboxed, slow] = SEAL_TESTS as [string, string]
    const other = 'scripts/tests/contract/other.test.ts'
    const slowOther = 'scripts/tests/ci/slow-other.test.ts'
    const helper = 'scripts/ci/helper.ts'
    const crowd = Array.from({ length: 11 }, (_, index): [string, string[]] => [`scripts/tests/ci/crowd-${index}.test.ts`, [helper]])
    const graph: Graph = new Map<string, string[]>([[helper, []], [sandboxed, []], [slow, [helper]], [other, []], [slowOther, [helper]], ...crowd])
    const failing = [sandboxed, other].map(file => refusedEntry(file))
    const card = { ...cardOf('M'), touches: [] }
    const { run, skipped } = gateSelection([helper], graph, card, NO_TEXT, MAP, { failing, slow: [slow, slowOther], weights: () => ({}) }, NO_BASE, 'tier')
    expect(run.tests).toEqual(expect.arrayContaining([sandboxed, slow]))
    expect(skipped).toMatchObject({ sandbox: [other], slow: [slowOther] })
  })

  it('the vitest arguments exclude no seal, by file or by test name', () => {
    const seal = SEAL_TESTS[0]!
    const run = { kind: 'layers' as const, layers: [], tests: [seal, NEAR] }
    const ofSeal = [refusedEntry(seal), refusedEntry(seal, 'a seal case')]
    const ofOther = refusedEntry(NEAR)
    expect(leftOut(run, [...ofSeal, ofOther])).toEqual([ofOther])
    expect(sessionArgs(run, ofSeal)).toEqual(sessionArgs(run, []))
  })

  it('the seconds of the seals are charged to the budget, a seal that is a witness once, and what no longer fits is named', () => {
    const [first, second] = SEAL_TESTS as [string, string]
    const graph: Graph = new Map<string, string[]>([[NEAR, []], [first, []], [second, []]])
    const { tests, budget } = planWithSeals([NEAR, first], graph, { size: 'M', witnesses: [first] }, [NEAR], { [NEAR]: 100, [first]: 300.25, [second]: 100 })
    expect(tests).toEqual([first, second].sort())
    expect(budget).toEqual({ trimmed: [NEAR], seconds: 400.3, limit: 480, size: 'M' })
    const line = budgetLine('prepush', budget)
    expect(line).toContain(`planned at 400.3 s of its 480 s budget by the measured test weights, the card's witnesses first; 1 test files over it are left to CI: ${NEAR}`)
    expect(line).not.toContain('beside')
    expect(skippedLines({ sandbox: [], slow: [], budget })).toEqual([line])
  })

  it('witnesses and seals heavier than the budget do not take the plan over it, and the ones that do not fit are named', () => {
    const [first, second] = SEAL_TESTS as [string, string]
    const graph: Graph = new Map<string, string[]>([[NEAR, []], [first, []], [second, []]])
    const { tests, budget } = planWithSeals([NEAR], graph, { size: 'S', witnesses: [] }, [NEAR], { [NEAR]: 150, [first]: 200, [second]: 210 })
    expect(tests).toEqual([first])
    expect(budget).toEqual({ trimmed: [NEAR, second].sort(), seconds: 200, limit: 300, size: 'S' })
    const witnessed = planWithSeals([NEAR], graph, { size: 'S', witnesses: [NEAR] }, [], { [NEAR]: 301, [first]: 100, [second]: 100 })
    expect(witnessed.tests).toEqual([first, second].sort())
    expect(budgetLine('prepush', witnessed.budget)).toContain(`1 test files over it are left to CI: ${NEAR}`)
  })

  it('a graph that holds no seal gets none, and its budget line names none', () => {
    const graph: Graph = new Map([[NEAR, []]])
    expect(sealsIn(graph)).toEqual([])
    const { tests, budget } = planWithSeals([NEAR], graph, { witnesses: [] }, [], {})
    expect(tests).toEqual([NEAR])
    expect(budgetLine('window', budget)).not.toContain('seals')
  })
})
