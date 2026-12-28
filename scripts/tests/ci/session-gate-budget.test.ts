import type { Graph } from '../../ci/layers.js'
import type { SessionCard } from '../../ci/prepush.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { isSeal, NARROW_WHY, NO_BASE } from '../../ci/layers.js'
import { cardOfBranch, cardSizeOf, gateSelection, skippedLines } from '../../ci/prepush.js'
import { budgetOf, budgetPlan, readTestWeights, SESSION_BUDGET_SECONDS, SIZE_BUDGET_SECONDS } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake } from '../bus/merge-bench.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CATALOGS = checkCatalogsOf(BUS_CONTRACT)

interface RecordedGateRun { seconds: number, tests: number }
interface Fixture { card: number, changed: string[], witnesses: string[], gateRun: RecordedGateRun | null }

const TODAYS_S_CARDS: readonly Fixture[] = [
  { card: 2474, changed: ['.dependency-cruiser-known-violations.json', '.dependency-cruiser.mjs', 'scripts/tests/ci/layers.test.ts', 'scripts/tests/contract/module-graph-boundary.test.ts'], witnesses: ['scripts/tests/ci/layers.test.ts', 'scripts/tests/contract/module-graph-boundary.test.ts'], gateRun: { seconds: 756, tests: 484 } },
  { card: 2481, changed: ['contract/factory.json', 'contract/module-files.json', 'scripts/nodes/close/artifact-lifetimes.ts', 'scripts/nodes/close/close-executor.ts', 'scripts/nodes/close/close-worker.ts', 'scripts/nodes/close/ended-card-trees.ts', 'scripts/nodes/review/reviewer.ts', 'scripts/ports/prepare-tree.ts', 'scripts/tests/ports/failure-of-one-home.test.ts'], witnesses: ['scripts/tests/ports/failure-of-one-home.test.ts'], gateRun: null },
  { card: 2482, changed: ['contract/factory.json', 'contract/module-files.json', 'contract/ratchet.json', 'declarations/modules/layout.json', 'scripts/contract/factory/module-owns.ts', 'scripts/core/layout/known-sites.ts', 'scripts/core/projection-writes.ts', 'scripts/supervisor/liveness-sites.ts', 'scripts/tests/core/known-site-ratchet-one-home.test.ts'], witnesses: ['scripts/tests/core/known-site-ratchet-one-home.test.ts'], gateRun: { seconds: 1041, tests: 1041 } },
  { card: 2502, changed: ['scripts/ci/test-weights.json'], witnesses: ['scripts/tests/ci/test-weights-fresh.test.ts'], gateRun: { seconds: 583, tests: 228 } },
]

const WEIGHTS = readTestWeights()
const MEASURED_TESTS = Object.keys(WEIGHTS)
const MAP: LayerMap = { files: {}, folders: {} }
const NO_TEXT = (): string => ''
const LISTS = { failing: [], slow: [], weights: () => WEIGHTS }

function everyTestReaches(fixture: Pick<Fixture, 'changed' | 'witnesses'>): Graph {
  const subject = fixture.changed.find(file => !file.endsWith('.test.ts')) ?? fixture.changed[0]!
  const tests = [...new Set([...MEASURED_TESTS, ...fixture.witnesses])]
  return new Map<string, string[]>([
    ...fixture.changed.filter(file => !tests.includes(file)).map((file): [string, string[]] => [file, []]),
    ...tests.map((test): [string, string[]] => [test, [subject]]),
  ])
}

function cardOf(fixture: Pick<Fixture, 'changed' | 'witnesses'>, size: string): SessionCard {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: fixture.witnesses, touches: fixture.changed, size }
}

function plannedSeconds(tests: readonly string[]): number {
  return Math.round(tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0) * 10) / 10
}

function chargedSeconds(tests: readonly string[]): number {
  return plannedSeconds(tests.filter(test => !isSeal(test)))
}

describe('the session gate of an XS or S card has a five-minute budget', () => {
  it.each(TODAYS_S_CARDS)('the session gate of an S card is planned within 300 s and keeps its witnesses (#$card)', (fixture) => {
    const graph = everyTestReaches(fixture)
    const selection = gateSelection(fixture.changed, graph, cardOf(fixture, 'S'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(chargedSeconds(selection.run.tests)).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
    expect(selection.skipped?.budget?.seconds).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.skipped?.budget?.trimmed.length).toBeGreaterThan(0)
    expect(selection.run.tests.some(test => selection.skipped?.budget?.trimmed.includes(test))).toBe(false)
  })

  it.each(TODAYS_S_CARDS.filter(fixture => fixture.gateRun !== null))('the recorded gate.run of #$card was over the budget, and its planned gate fits it', (fixture) => {
    const recorded = fixture.gateRun!
    expect(recorded.seconds).toBeGreaterThan(SESSION_BUDGET_SECONDS)
    const selection = gateSelection(fixture.changed, everyTestReaches(fixture), cardOf(fixture, 'S'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(selection.skipped?.budget?.seconds).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.skipped!.budget!.seconds).toBeLessThan(recorded.seconds)
  })

  it('#2481 is the one fixture with no gate.run recorded on the bus', () => {
    expect(TODAYS_S_CARDS.filter(fixture => fixture.gateRun === null).map(fixture => fixture.card)).toEqual([2481])
  })

  it('an XS card is budgeted like an S card', () => {
    const fixture = TODAYS_S_CARDS[1]!
    const selection = gateSelection(fixture.changed, everyTestReaches(fixture), cardOf(fixture, 'XS'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(chargedSeconds(selection.run.tests)).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
    expect(selection.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
  })

  it.each(TODAYS_S_CARDS)('an M card is trimmed to its own larger budget, not to the S one (#$card)', (fixture) => {
    const graph = everyTestReaches(fixture)
    const planned = gateSelection(fixture.changed, graph, cardOf(fixture, 'M'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(planned.skipped?.budget?.limit).toBe(SIZE_BUDGET_SECONDS.M)
    expect(chargedSeconds(planned.run.tests)).toBeLessThanOrEqual(SIZE_BUDGET_SECONDS.M!)
    expect(chargedSeconds(planned.run.tests)).toBeGreaterThan(SESSION_BUDGET_SECONDS)
    expect(planned.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
  })

  it('an S card run at the closure width keeps the untrimmed gate', () => {
    const fixture = TODAYS_S_CARDS[3]!
    const closure = gateSelection(fixture.changed, everyTestReaches(fixture), cardOf(fixture, 'S'), NO_TEXT, MAP, LISTS, NO_BASE, 'closure')
    expect(closure.skipped?.budget).toBeUndefined()
    expect(plannedSeconds(closure.run.tests)).toBeGreaterThan(SESSION_BUDGET_SECONDS)
  })

  it('an S card that touches a shared file gets the direct importers and the registry tier, not the session closure an M card gets', () => {
    const fixture = { changed: ['contract/factory.json'], witnesses: [] }
    const graph = everyTestReaches(fixture)
    expect(gateSelection(fixture.changed, graph, cardOf(fixture, 'S'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier').why).toBe(NARROW_WHY)
    expect(gateSelection(fixture.changed, graph, cardOf(fixture, 'M'), NO_TEXT, MAP, LISTS, NO_BASE, 'tier').why).not.toBe(NARROW_WHY)
  })

  it('through the gate, a direct importer of the change is kept before a lighter registry-tier test', () => {
    const subject = 'scripts/ci/subject.ts'
    const near = 'scripts/tests/ci/near.test.ts'
    const far = 'scripts/tests/contract/far.test.ts'
    const graph: Graph = new Map([[subject, []], [near, [subject]], [far, []]])
    const card: SessionCard = { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [subject], size: 'S' }
    const selection = gateSelection([subject], graph, card, NO_TEXT, MAP, { failing: [], slow: [], weights: () => ({ [near]: 299, [far]: 2 }) }, NO_BASE, 'tier')
    expect(selection.run.tests).toEqual([near])
    expect(selection.skipped?.budget?.trimmed).toEqual([far])
  })

  it('the prepush output names the budget and every test file left to CI', () => {
    const lines = skippedLines({ sandbox: [], slow: [], budget: { trimmed: ['scripts/tests/a.test.ts', 'scripts/tests/b.test.ts'], seconds: 287.5, limit: SESSION_BUDGET_SECONDS, size: 'S' } })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`the S card's gate is planned at 287.5 s of its ${SESSION_BUDGET_SECONDS} s budget`)
    expect(lines[0]).toContain('2 test files over it are left to CI: scripts/tests/a.test.ts, scripts/tests/b.test.ts')
    expect(skippedLines({ sandbox: [], slow: [], budget: { trimmed: [], seconds: 12, limit: SESSION_BUDGET_SECONDS } })[0]).toContain('nothing is left out')
  })

  it('a witness goes before a lighter test, one heavier than the budget is left to CI, and the other tests fill what is left lightest first', () => {
    const plan = budgetPlan(['a.test.ts', 'b.test.ts', 'c.test.ts', 'w.test.ts'], ['w.test.ts'], [], { 'a.test.ts': 2, 'b.test.ts': 1, 'c.test.ts': 9, 'w.test.ts': 7 }, 10)
    expect(plan).toEqual({ kept: ['a.test.ts', 'b.test.ts', 'w.test.ts'], trimmed: ['c.test.ts'], seconds: 10 })
    expect(budgetPlan(['w.test.ts', 'x.test.ts'], ['w.test.ts'], [], { 'w.test.ts': 400, 'x.test.ts': 0.1 })).toEqual({ kept: ['x.test.ts'], trimmed: ['w.test.ts'], seconds: 0.1 })
    expect(budgetPlan(['a.test.ts', 'b.test.ts', 'c.test.ts'], [], [], { 'a.test.ts': 1, 'b.test.ts': 2, 'c.test.ts': 3 }, 4)).toEqual({ kept: ['a.test.ts', 'b.test.ts'], trimmed: ['c.test.ts'], seconds: 3 })
  })

  it('a lighter test that still fits after a heavier one was trimmed is kept', () => {
    const plan = budgetPlan(['near.test.ts', 'far.test.ts'], [], ['near.test.ts'], { 'near.test.ts': 7, 'far.test.ts': 1 }, 6)
    expect(plan).toEqual({ kept: ['far.test.ts'], trimmed: ['near.test.ts'], seconds: 1 })
  })

  it('the direct importers of the change come before the rest', () => {
    const plan = budgetPlan(['near.test.ts', 'far.test.ts'], [], ['near.test.ts'], { 'near.test.ts': 6, 'far.test.ts': 1 }, 6)
    expect(plan.kept).toEqual(['near.test.ts'])
    expect(plan.trimmed).toEqual(['far.test.ts'])
  })
})

describe('the size of the branch card is read from the bus', () => {
  const CARD = 4242
  const BRANCH = 'feat/a-sized-card'
  const roots: string[] = []

  afterAll(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })))

  function freshDir(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'session-gate-budget-'))
    roots.push(root)
    return root
  }

  function busWithCard(size: string, body?: string): string {
    const bus = path.join(freshDir(), 'bus.db')
    const db = openBus(bus)
    const text = parkingFileText({ card: `#${CARD} a-sized-card [implement/construct/${size}/cheap/auto] · depends — · blocks —`, branch: BRANCH, touches: ['scripts/ci/select.ts'], continue: 'stop', who: 'shift', body: 'Do it.' })
    appendCardEvent(BUS_CONTRACT, db, 'owner', { ts: '2026-11-30T00:00:00.000Z', type: CARD_ADMITTED, cardId: CARD, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { text, textSha: textSha(text) } })
    reduce(db, 'pending', projectionsOnTheFake())
    if (body !== undefined)
      db.prepare('UPDATE card_bodies SET text = ? WHERE card_id = ?').run(body, CARD)
    db.close()
    return bus
  }

  it('a card body that reads S gives S, and one that reads M gives M', () => {
    expect(cardSizeOf(CARD, CATALOGS, busWithCard('S'))).toBe('S')
    expect(cardSizeOf(CARD, CATALOGS, busWithCard('M'))).toBe('M')
  })

  it('an unparsable body, an unknown card, a missing bus and a file that is no bus give no size', () => {
    expect(cardSizeOf(CARD, CATALOGS, busWithCard('S', 'not a card line'))).toBeUndefined()
    expect(cardSizeOf(CARD + 1, CATALOGS, busWithCard('S'))).toBeUndefined()
    expect(cardSizeOf(CARD, CATALOGS, path.join(freshDir(), 'absent.db'))).toBeUndefined()
    const notABus = path.join(freshDir(), 'not-a-bus.db')
    writeFileSync(notABus, 'plain text, not sqlite')
    expect(cardSizeOf(CARD, CATALOGS, notABus)).toBeUndefined()
  })

  it('the prepush card of an S branch carries its size, which turns the budget on', () => {
    const read = (): string => `${BRANCH}\n`
    const card = cardOfBranch(read, new Map(), CATALOGS, busWithCard('S'))
    expect(card?.card).toBe(CARD)
    expect(card?.size).toBe('S')
    const fixture = TODAYS_S_CARDS[3]!
    const selection = gateSelection(fixture.changed, everyTestReaches(fixture), { ...card!, witnesses: fixture.witnesses }, NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(selection.skipped?.budget?.seconds).toBeLessThanOrEqual(SESSION_BUDGET_SECONDS)
  })
})

const MERGED_M_AND_L_CARDS: readonly Pick<Fixture, 'card' | 'changed' | 'witnesses'>[] = [
  { card: 2508, changed: ['.changeset/answer-touches-at-the-edit.md', 'contract/module-files.json', 'contract/ratchet.json', 'scripts/nodes/answer/answer-executor.ts', 'scripts/nodes/answer/answerer.ts', 'scripts/nodes/answer/stream-edits.ts', 'scripts/tests/ci/prepush-session-selection.test.ts', 'scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'], witnesses: ['scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'] },
  { card: 2542, changed: ['contract/factory.json', 'contract/module-files.json', 'contract/ratchet.json', 'scripts/core/archive.ts', 'scripts/core/session/report.ts', 'scripts/tests/bus/replay-after-archive.test.ts'], witnesses: ['scripts/tests/bus/replay-after-archive.test.ts'] },
]
const M_AND_L_CASES = MERGED_M_AND_L_CARDS.flatMap(fixture => (['M', 'L'] as const).map(size => ({ ...fixture, size })))

describe('the session gate of an M or L card has the budget of its size', () => {
  it.each(M_AND_L_CASES)('the session gate of #$card as an $size card is planned within its budget, witnesses kept', ({ size, ...fixture }) => {
    const graph = everyTestReaches(fixture)
    expect(plannedSeconds([...graph.keys()].filter(file => file.endsWith('.test.ts')))).toBeGreaterThan(budgetOf(size))
    const selection = gateSelection(fixture.changed, graph, cardOf(fixture, size), NO_TEXT, MAP, LISTS, NO_BASE, 'tier')
    expect(chargedSeconds(selection.run.tests)).toBeLessThanOrEqual(budgetOf(size))
    expect(selection.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
    expect(selection.skipped?.budget).toMatchObject({ limit: budgetOf(size), size })
    expect(selection.skipped!.budget!.trimmed.length).toBeGreaterThan(0)
  })
})
