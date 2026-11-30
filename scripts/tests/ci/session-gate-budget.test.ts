import type { Graph } from '../../ci/layers.js'
import type { SessionCard } from '../../ci/prepush.js'
import type { LayerMap } from '../../core/layer-map.js'
import { describe, expect, it } from 'vitest'
import { NO_BASE } from '../../ci/layers.js'
import { gateSelection } from '../../ci/prepush.js'
import { budgetPlan, readTestWeights, SESSION_BUDGET_SECONDS } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'

interface Fixture { card: number, changed: string[], witnesses: string[] }

const TODAYS_S_CARDS: readonly Fixture[] = [
  { card: 2474, changed: ['.dependency-cruiser-known-violations.json', '.dependency-cruiser.mjs', 'scripts/tests/ci/layers.test.ts', 'scripts/tests/contract/module-graph-boundary.test.ts'], witnesses: ['scripts/tests/ci/layers.test.ts', 'scripts/tests/contract/module-graph-boundary.test.ts'] },
  { card: 2481, changed: ['contract/factory.json', 'contract/module-files.json', 'scripts/nodes/close/artifact-lifetimes.ts', 'scripts/nodes/close/close-executor.ts', 'scripts/nodes/close/close-worker.ts', 'scripts/nodes/close/ended-card-trees.ts', 'scripts/nodes/review/reviewer.ts', 'scripts/ports/prepare-tree.ts', 'scripts/tests/ports/failure-of-one-home.test.ts'], witnesses: ['scripts/tests/ports/failure-of-one-home.test.ts'] },
  { card: 2482, changed: ['contract/factory.json', 'contract/module-files.json', 'contract/ratchet.json', 'declarations/modules/layout.json', 'scripts/contract/factory/module-owns.ts', 'scripts/core/known-sites.ts', 'scripts/core/projection-writes.ts', 'scripts/supervisor/liveness-sites.ts', 'scripts/tests/core/known-site-ratchet-one-home.test.ts'], witnesses: ['scripts/tests/core/known-site-ratchet-one-home.test.ts'] },
  { card: 2502, changed: ['scripts/ci/test-weights.json'], witnesses: ['scripts/tests/ci/test-weights-fresh.test.ts'] },
]

const WEIGHTS = readTestWeights()
const MEASURED_TESTS = Object.keys(WEIGHTS)
const MAP: LayerMap = { files: {}, folders: {} }
const NO_TEXT = (): string => ''

function everyTestReaches(fixture: Fixture): Graph {
  const subject = fixture.changed.find(file => !file.endsWith('.test.ts')) ?? fixture.changed[0]!
  const tests = [...new Set([...MEASURED_TESTS, ...fixture.witnesses])]
  return new Map<string, string[]>([
    ...fixture.changed.filter(file => !tests.includes(file)).map((file): [string, string[]] => [file, []]),
    ...tests.map((test): [string, string[]] => [test, [subject]]),
  ])
}

function cardOf(fixture: Fixture, size: string): SessionCard {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: fixture.witnesses, touches: fixture.changed, size }
}

function plannedSeconds(tests: readonly string[]): number {
  return tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0)
}

const LISTS = { failing: [], slow: [], weights: () => WEIGHTS }

describe('the session gate of an XS or S card has a five-minute budget', () => {
  it.each(TODAYS_S_CARDS)('the session gate of an S card is planned within 300 s and keeps its witnesses (#$card)', (fixture) => {
    const graph = everyTestReaches(fixture)
    const selection = gateSelection(fixture.changed, graph, cardOf(fixture, 'S'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(plannedSeconds(selection.run.tests)).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
    expect(selection.skipped?.budget?.seconds).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.skipped?.budget?.trimmed.length).toBeGreaterThan(0)
    expect(selection.run.tests.some(test => selection.skipped?.budget?.trimmed.includes(test))).toBe(false)
  })

  it('an XS card is budgeted like an S card', () => {
    const fixture = TODAYS_S_CARDS[1]!
    const selection = gateSelection(fixture.changed, everyTestReaches(fixture), cardOf(fixture, 'XS'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(plannedSeconds(selection.run.tests)).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
  })

  it.each(TODAYS_S_CARDS)('an M card keeps the untrimmed gate (#$card)', (fixture) => {
    const graph = everyTestReaches(fixture)
    const untrimmed = gateSelection(fixture.changed, graph, cardOf(fixture, 'M'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(untrimmed.skipped?.budget).toBeUndefined()
    expect(plannedSeconds(untrimmed.run.tests)).toBeGreaterThan(SESSION_BUDGET_SECONDS)
    expect(untrimmed.run.tests).toEqual(expect.arrayContaining(MEASURED_TESTS))
  })

  it('a witness heavier than the budget is still kept, and the other tests fill what is left lightest first', () => {
    const plan = budgetPlan(['a.test.ts', 'b.test.ts', 'c.test.ts', 'w.test.ts'], ['w.test.ts'], [], { 'a.test.ts': 2, 'b.test.ts': 1, 'c.test.ts': 9, 'w.test.ts': 6 }, 10)
    expect(plan).toEqual({ kept: ['a.test.ts', 'b.test.ts', 'w.test.ts'], trimmed: ['c.test.ts'], seconds: 9 })
    expect(budgetPlan(['w.test.ts', 'x.test.ts'], ['w.test.ts'], [], { 'w.test.ts': 400, 'x.test.ts': 0.1 }).kept).toEqual(['w.test.ts'])
  })

  it('the direct importers of the change come before the rest', () => {
    const plan = budgetPlan(['near.test.ts', 'far.test.ts'], [], ['near.test.ts'], { 'near.test.ts': 6, 'far.test.ts': 1 }, 6)
    expect(plan.kept).toEqual(['near.test.ts'])
    expect(plan.trimmed).toEqual(['far.test.ts'])
  })
})
