import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_PLANNED, CARD_STARTED, LANE_HELD, PLAN_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { laneOverlapRecorder, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates, launchLeaseOrder } from '../../nodes/launch/launch-candidates.js'
import { holdReason, laneHeadHolds, startHold } from '../../nodes/launch/launch-holds.js'
import { busOnFakeStore } from './bus-fake.js'
import { busCardEvents } from './intake-on-fake.js'
import { LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const TS = '2026-11-17T10:00:00.000Z'
const LANES = 3
const IDLE_MACHINE = { free: () => LANES, held: () => null, waiting: () => [] }
const ONE_LANE = 1
const EARLIER = 'factory-0.48.1'
const LATER = 'factory-0.49.0'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string, depends: number[], priority: string | null = null): string {
  const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n${priority === null ? '' : `priority: ${priority}\n`}\nDo the thing.\n`
}

class Lanes {
  readonly db: DatabaseSync
  private seq = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'lane-held-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
  }

  admit(id: number, touches: string, depends: number[] = [], priority: string | null = null): this {
    const text = cardText(id, touches, depends, priority)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(LAUNCH_BUS.launches(this.db), LANES, TS, 'worker:launch:s1', id)
    return this.settle()
  }

  append(type: string, id: number): this {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor: 'policy', cardId: id, pr: null, head: null, dedupeKey: `${type}:${id}:${this.seq}`, payload: {}, legacy: false })
    return this.settle()
  }

  candidates(lanes: number, free: number): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => false, Date.now, () => {}, [], () => lanes, { ...IDLE_MACHINE, free: () => free }).map(candidate => candidate.cardId)
  }

  tick(): this {
    launchCandidates(LAUNCH_BUS.launches(this.db), () => false, Date.now, laneOverlapRecorder(LAUNCH_BUS.launches(this.db), TS, 'worker:launch:w1'), [], () => LANES, IDLE_MACHINE)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  held(): { card: number | null, lane: unknown, hold: unknown, reason: unknown }[] {
    return LAUNCH_BUS.slicesOf(this.db).slice(LANE_HELD, ['lane', 'hold', 'reason']).map(row => ({ card: row.card, ...row.fields })) as { card: number | null, lane: unknown, hold: unknown, reason: unknown }[]
  }

  private settle(): this {
    reduce(this.db, 'pending', projectionsOnTheFake())
    layLanes(LAUNCH_BUS.launches(this.db), LANES, TS, 'policy')
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}

describe('the launch node records what holds the head of each lane', () => {
  it('names a dependency that is not merged yet, with the hold reason the launch node logs', () => {
    const lanes = new Lanes().admit(1, 'scripts/a.ts').append(CARD_STARTED, 1).admit(2, 'scripts/b.ts', [1])
    const heads = laneHeadHolds(LAUNCH_BUS.launches(lanes.db), () => false, Date.now, [], () => LANES, IDLE_MACHINE)
    expect(heads.map(head => [head.cardId, head.hold])).toEqual([[2, { kind: 'depends', depends: 1 }]])
    expect(holdReason(heads[0]!.hold)).toContain('#1')
  })

  it('records one lane.held per lane and writes nothing while the hold stays the same', () => {
    const lanes = new Lanes().admit(1, 'scripts/a.ts').admit(2, 'scripts/b.ts', [1]).append(CARD_DROPPED, 1).tick().tick().tick()
    expect(lanes.held()).toHaveLength(1)
    expect(lanes.held()[0]).toMatchObject({ card: 2, hold: 'dropped-depends', reason: holdReason({ kind: 'dropped-depends', dropped: 1 }) })
  })

  it('clears a lane once its head no longer waits', () => {
    const lanes = new Lanes().admit(1, 'scripts/a.ts').admit(2, 'scripts/b.ts', [1]).append(CARD_DROPPED, 1).tick()
    const lane = lanes.held()[0]!.lane
    lanes.append(CARD_DROPPED, 2).tick().tick()
    expect(lanes.held()).toEqual([expect.objectContaining({ card: 2, lane }), { card: null, lane, hold: null, reason: null }])
  })

  it('a head chosen to launch leaves its lane with no recorded hold', () => {
    const lanes = new Lanes().admit(3, 'scripts/c.ts').tick()
    expect(lanes.held()).toEqual([])
  })
})

describe('a queued p0 starts before any other card, whatever its lane', () => {
  it('takes the one free slot before a card that blocks another p0', () => {
    const lanes = new Lanes().admit(4, 'scripts/d.ts', [], 'p2').admit(5, 'scripts/e.ts', [4], 'p0').admit(3, 'scripts/c.ts', [], 'p0')
    expect(lanes.candidates(LANES, 1)).toEqual([3])
  })

  it('is not held outside the lane count that holds every other card back', () => {
    const lanes = new Lanes().admit(1, 'scripts/a.ts').admit(2, 'scripts/b.ts', [], 'p0')
    expect(lanes.candidates(0, LANES)).toEqual([2])
    expect(startHold(LAUNCH_BUS.launches(lanes.db), 1, 0, IDLE_MACHINE, Date.now())).toMatchObject({ kind: 'lane-outside' })
    expect(startHold(LAUNCH_BUS.launches(lanes.db), 2, 0, IDLE_MACHINE, Date.now())).not.toMatchObject({ kind: 'lane-outside' })
    const heads = laneHeadHolds(LAUNCH_BUS.launches(lanes.db), () => false, Date.now, [], () => 0, IDLE_MACHINE)
    expect(heads.filter(head => head.hold.kind === 'lane-outside').map(head => head.cardId)).toEqual([1])
  })

  it('is leased before an older queued launch task', () => {
    const lanes = new Lanes().admit(1, 'scripts/a.ts').admit(2, 'scripts/b.ts', [], 'p0')
    queueTask(lanes.db, TS, { queue: 'launch', cardId: 1, generation: 'g1' })
    queueTask(lanes.db, TS, { queue: 'launch', cardId: 2, generation: 'g2' })
    reduce(lanes.db, 'pending', projectionsOnTheFake())
    expect(launchLeaseOrder(LAUNCH_BUS.launches(lanes.db)).firstCards).toEqual([2])
  })
})

class Lane {
  readonly db: DatabaseSync
  private seq = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'lane-head-release-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
    for (const release of [EARLIER, LATER, 'factory-0.48.9', 'factory-0.48.10'])
      this.owner(PLAN_OPENED, null, { id: release, title: release, goal: 'ship it', plan_file: `/plans/${release}.md` })
  }

  admit(id: number, touches: string, { depends = [], priority = null, release = null }: { depends?: number[], priority?: string | null, release?: string | null } = {}): this {
    const text = cardText(id, touches, depends, priority)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    if (release !== null)
      this.owner(CARD_PLANNED, id, { release })
    layLanes(LAUNCH_BUS.launches(this.db), ONE_LANE, TS, 'worker:launch:s1', id)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  drop(id: number): this {
    return this.owner(CARD_DROPPED, id, {})
  }

  head(): number[] {
    return laneHeadHolds(LAUNCH_BUS.launches(this.db), () => false, Date.now, [], () => ONE_LANE, { ...IDLE_MACHINE, free: () => ONE_LANE }).map(head => head.cardId)
  }

  private owner(type: string, cardId: number | null, payload: Record<string, unknown>): this {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${this.seq}`, payload, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}

describe('the head of a lane (F-lane-head-blocks-cards-of-an-earlier-release)', () => {
  it('a card of a later release never heads a lane while a card of an earlier release queues in it, whatever its priority', () => {
    const lane = new Lane().admit(3, 'src/c.ts', { priority: 'p0', release: LATER }).admit(4, 'src/d.ts', { release: EARLIER })
    expect(lane.head()).toEqual([4])
  })

  it('a card in no release ranks after every release', () => {
    const lane = new Lane().admit(5, 'src/e.ts', { priority: 'p0' }).admit(6, 'src/f.ts', { release: LATER })
    expect(lane.head()).toEqual([6])
  })

  it('releases are ordered by their version numbers, not as text', () => {
    const lane = new Lane().admit(7, 'src/g.ts', { priority: 'p0', release: 'factory-0.48.10' }).admit(8, 'src/h.ts', { release: 'factory-0.48.9' })
    expect(lane.head()).toEqual([8])
  })

  it('a held card does not head the lane in front of a card of its release that nothing holds', () => {
    const lane = new Lane().admit(1, 'src/a.ts', { release: EARLIER }).drop(1).admit(9, 'src/i.ts', { depends: [1], priority: 'p0', release: EARLIER }).admit(10, 'src/j.ts', { release: EARLIER })
    expect(lane.head()).toEqual([10])
  })
})
