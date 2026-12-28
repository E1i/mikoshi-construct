import type { BusEventRow } from '../../../core/ports/bus-contract.js'
import type { LaunchRepository } from '../../../core/repositories/launch-repository.js'
import type { LaneHeadHold, MachineReader, StartableHold } from '../../../nodes/launch/launch-holds.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_CLOSED, CARD_FELL, CARD_STARTED, CARD_STOPPED, GHOST_ROW, LANE_HELD, PR_CLOSED, PR_OPENED, SESSION_HEARTBEAT, TASK_REQUEUED } from '../../../core/events/events.js'
import { NO_DECLARATIONS } from '../../../core/order/overlap.js'
import { cardLives, fallCounts, FALLS_BEFORE_CUT, launchableCard, launchGenerationOf } from '../../../nodes/launch/card-lives.js'
import { holderOf } from '../../../nodes/launch/holders.js'
import { launchCandidates, startableCards } from '../../../nodes/launch/launch-candidates.js'
import { holdReason, laneHold, recordLaneHolds, startHold, UNEXPLAINED_HOLD, unexplainedStall } from '../../../nodes/launch/launch-holds.js'
import { launchesInMemory } from './launches-in-memory.js'

const NODE_DIR = path.resolve(import.meta.dirname, '../../../nodes/launch')
const LIST = 'launch-candidates.ts'
const PARTS = ['card-lives.ts', 'launch-holds.ts']
const LINE_LIMIT = 700
const TS = '2026-12-25T10:00:00.000Z'
const NOW = Date.parse(TS)
const CARD = 7
const OTHER = 8
const PR = 70
const LANES = 5
const STAMP = { ts: TS, actor: 'policy' }
const FREE_MACHINE: MachineReader = { free: () => LANES, held: () => null, waiting: () => [] }
const FULL_MACHINE: MachineReader = { ...FREE_MACHINE, free: () => 0 }

const sourceOf = (part: string): string => readFileSync(path.join(NODE_DIR, part), 'utf8')

function row(id: number, type: string, cardId: number, data: Record<string, unknown> = {}, pr: number | null = null): BusEventRow {
  return { id, ts: TS, type, actor: 'test', card_id: cardId, pr, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(data), legacy: false, data } as BusEventRow
}

function admitted(id: number, cardId: number, over: Record<string, unknown> = {}): BusEventRow {
  const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  return row(id, CARD_ADMITTED, cardId, { text, depends: [], contour: 'cheap', ...over })
}

const over = (rows: readonly BusEventRow[], repository: Partial<LaunchRepository> = {}): LaunchRepository => launchesInMemory(rows, repository).launches
const lifeAfter = (...rows: BusEventRow[]) => cardLives(over([admitted(1, CARD), ...rows])).get(CARD)!

describe('the launch candidates are split by duty', () => {
  it('the launch candidates and the parts split from them have at most 700 lines each', () => {
    for (const part of [LIST, ...PARTS])
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('no part loads the list, the life loads no hold, and the list re-exports nothing', () => {
    for (const part of PARTS)
      expect(sourceOf(part), part).not.toMatch(/launch-candidates\.js/)
    expect(sourceOf('card-lives.ts')).not.toMatch(/launch-holds\.js/)
    expect(sourceOf(LIST)).not.toMatch(/^export (?:type )?(?:\{|\*)/m)
  })
})

describe('the life of a card stands alone', () => {
  it('the life of a card is folded without the list of the launch', () => {
    expect(lifeAfter()).toMatchObject({ cardId: CARD, generation: `${CARD_ADMITTED}:1`, admittedAt: 1, admittedTs: TS, contour: 'cheap', started: false, closed: false, windowsToWork: false })
    expect(lifeAfter(row(2, CARD_STARTED, CARD))).toMatchObject({ started: true, startedAt: 2, closed: false })
    expect(lifeAfter(row(2, CARD_STARTED, CARD), row(3, CARD_CLOSED, CARD))).toMatchObject({ closed: true, ended: true, stoppedByFault: false })
  })

  it('a fault stop is taken back by a requeue of the launch, and a plain stop is not', () => {
    const requeued = row(4, TASK_REQUEUED, CARD, { queue: 'launch', request: 9 })
    const started = row(2, CARD_STARTED, CARD)
    expect(lifeAfter(started, row(3, CARD_STOPPED, CARD, { reason: 'fault' }))).toMatchObject({ closed: true, ended: false, stoppedByFault: true })
    expect(lifeAfter(started, row(3, CARD_STOPPED, CARD, { reason: 'fault' }), requeued)).toMatchObject({ started: false, closed: false, stoppedByFault: false })
    expect(lifeAfter(started, row(3, CARD_STOPPED, CARD, { reason: 'other' }), requeued)).toMatchObject({ started: true, closed: true })
  })

  it('the first free ghost after a start is kept, and one before the start is not', () => {
    const free = (id: number) => row(id, GHOST_ROW, CARD, { state: 'free' })
    expect(lifeAfter(free(2)).freeRow).toBeNull()
    expect(lifeAfter(row(2, CARD_STARTED, CARD), free(3), free(4)).freeRow).toBe(3)
  })

  it('an admission over a running card keeps it started, unless its pull request closed unmerged', () => {
    const [started, opened, again] = [row(2, CARD_STARTED, CARD), row(3, PR_OPENED, CARD, {}, PR), admitted(5, CARD)]
    expect(lifeAfter(started, opened, again).started).toBe(true)
    expect(lifeAfter(started, opened, row(4, PR_CLOSED, CARD, { merged: false }, PR), again).started).toBe(false)
  })

  it('the generation of a launch is the key of the admission or the admission it names', () => {
    expect(launchGenerationOf(over([]), CARD)).toBeNull()
    expect(launchGenerationOf(over([admitted(1, CARD)]), CARD)).toBe(`${CARD_ADMITTED}:1`)
    expect(launchGenerationOf(over([admitted(1, CARD, { admission: 'admit-7' })]), CARD)).toBe('admit-7')
  })

  it('a card is launchable until it falls twice or leaves the queue', () => {
    const falls = Array.from({ length: FALLS_BEFORE_CUT }, (_, at) => row(at + 2, CARD_FELL, CARD))
    expect(launchableCard(over([admitted(1, CARD, { lane: 'lane-1' })]), CARD)).toEqual({ lane: 'lane-1', contour: 'cheap' })
    expect(launchableCard(over([admitted(1, CARD), ...falls.slice(1)]), CARD)).not.toBeNull()
    expect(fallCounts(over(falls)).get(CARD)).toBe(FALLS_BEFORE_CUT)
    expect(launchableCard(over([admitted(1, CARD), ...falls]), CARD)).toBeNull()
    expect(launchableCard(over([admitted(1, CARD)], { archivedInState: () => [CARD] }), CARD)).toBeNull()
    expect(launchableCard(over([]), CARD)).toBeNull()
  })
})

describe('what holds a card stands alone', () => {
  it('a running session holds the card that touches the same file, and the list names the same holder', () => {
    const rows = [admitted(1, CARD), row(2, CARD_STARTED, CARD), admitted(3, OTHER), row(4, SESSION_HEARTBEAT, CARD)]
    const launches = over(rows, { unsatisfiedDependencies: () => () => [] })
    const launch: ReturnType<LaunchRepository['tasksOfQueue']>[number] = { id: 1, task_key: `launch:${OTHER}`, queue: 'launch', card_id: OTHER, pr: null, head: null, state: 'queued', lease_gen: 0, lease_until: null, failures: 0, event_id: 3 }
    const held = startHold(over(rows, { tasksOfQueue: () => [launch] }), OTHER, LANES, FREE_MACHINE, NOW, [])
    expect(held).toMatchObject({ kind: 'session', cardId: CARD, path: 'src/a.ts' })
    expect(holdReason(held!)).toBe(`overlap with the session of #${CARD} on src/a.ts`)
    expect(startableCards(launches, () => false, () => NOW, [], () => LANES, FREE_MACHINE)).toEqual([{ cardId: OTHER, admittedTs: TS, hold: held }])
    expect(launchCandidates(launches, () => false, () => NOW, undefined, [], () => LANES, FREE_MACHINE)).toEqual([])
  })

  it('a card with no holder is held only by a machine with no free slot', () => {
    const launches = over([admitted(1, CARD)], { unsatisfiedDependencies: () => () => [] })
    const holdOn = (machine: MachineReader): StartableHold => startableCards(launches, () => false, () => NOW, [], () => LANES, machine)[0]!.hold
    expect(startHold(launches, CARD, LANES, FREE_MACHINE, NOW, [])).toBeNull()
    expect(holdOn(FREE_MACHINE)).toEqual({ kind: 'none' })
    expect(holdOn(FULL_MACHINE)).toEqual({ kind: 'slots' })
    expect(unexplainedStall(`#${CARD}: ${UNEXPLAINED_HOLD}`)).toBe(true)
    expect(unexplainedStall(holdReason({ kind: 'slots' }))).toBe(false)
  })

  it('a stalled card of the lane holds a card behind it by a shared path, and not by a path the declarations call derived', () => {
    const [derived, written] = ['src/derived.ts', 'src/a.ts']
    const launches = over([], { overlapDeclarations: () => ({ ...NO_DECLARATIONS, derived: [derived] }) })
    const touching = (cardId: number, touches: string[]) => {
      const life = cardLives(over([admitted(1, cardId)])).get(cardId)!
      return { ...life, lane: 'lane-1', task: { ...life.task!, touches } }
    }
    const heldBy = (stalled: string[], waiting: string[]): StartableHold | null => {
      const holder = touching(OTHER, stalled)
      return laneHold(launches, touching(CARD, waiting), LANES, [], new Map([['lane-1', [holderOf(holder, holder.task, false)]]]), [])
    }
    const held = { kind: 'lane', cardId: OTHER, lane: 'lane-1' }

    expect(heldBy([written], [written, derived])).toEqual(held)
    expect(heldBy(['src/**'], [written])).toEqual(held)
    expect(heldBy(['src/**'], [derived])).toBeNull()
    expect(heldBy([derived], ['src/**'])).toBeNull()
  })

  it('the hold of a lane is recorded once under its own key', () => {
    const { launches, appended } = launchesInMemory([])
    const head: LaneHeadHold = { lane: 'lane-1', cardId: CARD, hold: { kind: 'depends', depends: OTHER } }
    recordLaneHolds(launches, [head], STAMP)
    expect(appended).toEqual([{ ts: TS, type: LANE_HELD, actor: STAMP.actor, cardId: CARD, pr: null, head: null, dedupeKey: `${LANE_HELD}:lane-1:0`, payload: { lane: 'lane-1', card: CARD, hold: 'depends', reason: `its dependency #${OTHER} is not merged yet` }, legacy: false }])

    const slices: ReturnType<LaunchRepository['slices']> = { where: () => slices, slice: () => [{ id: 4, card: CARD, fields: appended[0]!.payload }] as never }
    const again = launchesInMemory([], { slices: () => slices })
    recordLaneHolds(again.launches, [head], STAMP)
    expect(again.appended).toEqual([])
    recordLaneHolds(again.launches, [], STAMP)
    expect(again.appended).toMatchObject([{ dedupeKey: `${LANE_HELD}:lane-1:4`, payload: { lane: 'lane-1', card: null, hold: null, reason: null } }])
  })
})
