import type { ShiftTask } from '../../../src/card/task-file.js'
import type { LaneCard, LiveLane } from '../../nodes/launch/lane-assign.js'
import type { MachineReader } from '../../nodes/launch/launch-candidates.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_MOVED, CARD_PLANNED, CARD_STARTED, LANE_ASSIGNED, PLAN_OPENED } from '../../core/events.js'
import { OWNER } from '../../core/inbox.js'
import { Rejection } from '../../core/stored-event.js'
import { busCardEvents } from '../../intake/intake-ports.js'
import { assignMovedLane, chooseLane, IDLE_SLOT, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { busOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const FIRST_TICK = '2026-12-02T19:05:00.000Z'
const NEXT_TICK = '2026-12-02T19:06:00.000Z'
const THIRD_TICK = '2026-12-02T19:07:00.000Z'
const LAUNCH_ACTOR = 'worker:launch:s1'
const LANES = 3
const RELEASE = 'factory-0.48.2'
const FREE_SLOTS = 4
const RUNNING = 2675
const CHAIN = [2701, 2702, 2703]
const UNPLANNED = 1612
const PLANNED = 2653
const RUNNING_TOUCH = 'scripts/a.ts'
const SHARED_TOUCH = 'scripts/shared.ts'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string): string {
  return `card: #${id} card-${id} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
}

function machine(free: number): MachineReader {
  return { free: () => free, held: () => null, waiting: () => [] }
}

class Factory {
  readonly db: DatabaseSync
  readonly root = mkdtempSync(path.join(tmpdir(), 'lane-real-overlap-'))

  constructor() {
    roots.push(this.root)
    this.db = openBus(path.join(this.root, 'bus.db'))
  }

  openRelease(): this {
    return this.owner(PLAN_OPENED, null, { id: RELEASE, title: 'Factory 0.48.2', goal: 'the factory runs its plan in parallel', plan_file: '/plans/0.48.2.md' })
  }

  plan(id: number): this {
    return this.owner(CARD_PLANNED, id, { release: RELEASE })
  }

  admit(id: number, touches: string, ts = FIRST_TICK): this {
    const text = cardText(id, touches)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this.lay(ts, 0, id)
  }

  move(id: number, lane: string): this {
    busCardEvents(this.db, 's1')({ type: CARD_MOVED, cardId: id, ts: FIRST_TICK, dedupeKey: `${CARD_MOVED}:${id}:${lane}`, payload: { lane } })
    assignMovedLane(LAUNCH_BUS, this.db, id, lane, LANES, FIRST_TICK, LAUNCH_ACTOR)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  start(id: number): this {
    appendEvent(this.db, { ts: FIRST_TICK, type: CARD_STARTED, actor: LAUNCH_ACTOR, cardId: id, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${id}`, payload: {}, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  lay(ts: string, free: number, amended: number | null = null): this {
    layLanes(LAUNCH_BUS, this.db, LANES, ts, LAUNCH_ACTOR, amended, [], () => free)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  lane(id: number): string | null {
    return LAUNCH_BUS.currentLane(this.db, id)
  }

  after(id: number): unknown {
    return BUS_CONTRACT.latest(this.db, { card: id, types: [LANE_ASSIGNED] })?.data?.after
  }

  cardsIn(lane: string, ids: readonly number[]): number[] {
    return ids.filter(id => this.lane(id) === lane)
  }

  launchable(): number[] {
    return launchCandidates(LAUNCH_BUS, this.db, () => false, () => Date.parse(NEXT_TICK), undefined, [], () => LANES, machine(FREE_SLOTS)).map(candidate => candidate.cardId)
  }

  idleAlarms(): (number | null)[] {
    return BUS_CONTRACT.events(this.db, { types: [BOARD_ALARM] }).filter(alarm => alarm.data?.reason === IDLE_SLOT).map(alarm => alarm.card_id)
  }

  private owner(type: string, cardId: number | null, payload: Record<string, unknown>): this {
    appendEvent(this.db, { ts: FIRST_TICK, type, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${JSON.stringify(payload)}`, payload, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}

function todaysLayout(): Factory {
  const factory = new Factory().openRelease().admit(RUNNING, RUNNING_TOUCH).start(RUNNING)
  for (const id of CHAIN)
    factory.admit(id, RUNNING_TOUCH)
  return factory.admit(UNPLANNED, SHARED_TOUCH).move(UNPLANNED, 'lane-1').lay(FIRST_TICK, 0)
}

const ids = [RUNNING, ...CHAIN, UNPLANNED, PLANNED]

describe('the lane chain holds a planned card only behind cards it really overlaps', () => {
  it('a planned card with no overlap with any live or planned card gets a lane of its own and an empty after list', () => {
    const factory = todaysLayout().plan(PLANNED).admit(PLANNED, SHARED_TOUCH)
    expect(factory.cardsIn('lane-1', ids)).toEqual([RUNNING, ...CHAIN, UNPLANNED])
    const lane = factory.lane(PLANNED)
    expect(lane).not.toBe('lane-1')
    expect(factory.cardsIn(lane!, ids)).toEqual([PLANNED])
    expect(factory.after(PLANNED)).toEqual([])
  })

  it('the launch candidates start it on the next tick while lane-1 waits behind its running card', () => {
    const factory = todaysLayout().plan(PLANNED).admit(PLANNED, SHARED_TOUCH)
    expect(factory.launchable()).toEqual([PLANNED])
  })

  it('a planned card already chained behind a card in no release is freed once that card no longer binds it', () => {
    const factory = todaysLayout().admit(PLANNED, SHARED_TOUCH)
    expect(factory.after(PLANNED)).toEqual([UNPLANNED])
    factory.plan(PLANNED).lay(NEXT_TICK, 0)
    expect(factory.lane(PLANNED)).not.toBe('lane-1')
    expect(factory.after(PLANNED)).toEqual([])
    expect(factory.launchable()).toEqual([PLANNED])
  })

  it('a free slot while that card is left unstarted raises one idle_slot alarm naming it', () => {
    const factory = todaysLayout().plan(PLANNED).admit(PLANNED, SHARED_TOUCH)
    expect(factory.idleAlarms()).toEqual([])
    factory.lay(NEXT_TICK, 1).lay(THIRD_TICK, 1)
    expect(factory.idleAlarms()).toEqual([PLANNED])
  })

  it('no idle_slot alarm while every slot is taken', () => {
    const factory = todaysLayout().plan(PLANNED).admit(PLANNED, SHARED_TOUCH).lay(NEXT_TICK, 0)
    expect(factory.idleAlarms()).toEqual([])
  })

  it('a planned card overlapping the running card waits in its chain without an alarm', () => {
    const factory = todaysLayout().plan(PLANNED).admit(PLANNED, RUNNING_TOUCH).lay(NEXT_TICK, 1)
    expect(factory.lane(PLANNED)).toBe('lane-1')
    expect(factory.idleAlarms()).toEqual([])
  })
})

function parkedTask(id: number, touches: string): ShiftTask {
  const parsed = parseParkingFile(`${id}.md`, cardText(id, touches))
  if (parsed.kind !== 'parked')
    throw new Error(parsed.reason)
  return parsed.parked.task
}

function laneCard(id: number, touches: string, depends: number[] = []): LaneCard {
  return { cardId: id, depends, task: parkedTask(id, touches) }
}

function laid(cards: readonly LaneCard[], count: number): LiveLane[] {
  return cards.reduce<LiveLane[]>((live, card) => [...live, { ...card, lane: chooseLane(card, live, count).lane }], [])
}

describe('independent cards spread over all lanes', () => {
  it('two cards that depend on one foundation and not on each other take different lanes', () => {
    const lanes = laid([laneCard(1, 'package.json'), laneCard(2, 'eslint.config.mjs', [1]), laneCard(3, 'AGENTS.md', [1])], 3)
    expect(lanes[1]!.lane).toBe(lanes[0]!.lane)
    expect(lanes[2]!.lane).not.toBe(lanes[1]!.lane)
  })

  it('a card that overlaps a live card still joins its lane', () => {
    const lanes = laid([laneCard(1, 'src/cli.ts'), laneCard(2, 'eslint.config.mjs', [1]), laneCard(3, 'src/cli.ts', [1])], 3)
    expect(lanes[2]!.lane).toBe(lanes[0]!.lane)
  })

  it('cards that share only package.json and pnpm-lock.yaml go to different lanes', () => {
    const lanes = laid([laneCard(1, 'package.json, pnpm-lock.yaml, src/cli.ts'), laneCard(2, 'package.json, pnpm-lock.yaml, AGENTS.md'), laneCard(3, 'packages/app/package.json, README.md')], 3)
    expect(new Set(lanes.map(card => card.lane)).size).toBe(3)
  })

  it('with no free lane a dependent card falls back to its foundation lane', () => {
    const lanes = laid([laneCard(1, 'a.md'), laneCard(2, 'b.md', [1]), laneCard(3, 'c.md', [1])], 1)
    expect(lanes.every(card => card.lane === 'lane-1')).toBe(true)
    const two = laid([laneCard(1, 'a.md'), laneCard(2, 'b.md', [1]), laneCard(4, 'd.md'), laneCard(3, 'c.md', [1])], 2)
    expect(two[3]).toMatchObject({ lane: 'lane-1' })
  })
})
