import type { ShiftTask } from '../../../src/card/task-file.js'
import type { LaneCard, LiveLane } from '../../nodes/launch/lane-assign.js'
import type { MachineReader } from '../../nodes/launch/launch-holds.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { OWNER } from '../../core/decisions/inbox.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_DROPPED, CARD_FELL, CARD_HELD, CARD_MOVED, CARD_PLANNED, CARD_STARTED, CARD_STOPPED, LANE_ASSIGNED, PLAN_CLOSED, PLAN_OPENED, PR_CLOSED, PR_OBSERVED, SESSION_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { assignMovedLane, chooseLane, IDLE_SLOT, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { busOnFakeStore } from './bus-fake.js'
import { busCardEvents } from './intake-on-fake.js'
import { BUS_CONTRACT, LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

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
const [FIRST, SECOND, THIRD, FOURTH, FIFTH] = [2801, 2802, 2803, 2804, 2805] as const
const HEAD = 'c'.repeat(40)
const PR_OFFSET = 1000
const roots: string[] = []

interface Shape { depends?: number[], priority?: string, who?: string }

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string, shape: Shape = {}): string {
  const depends = (shape.depends ?? []).map(parent => `#${parent}`).join(', ') || '—'
  const priority = shape.priority === undefined ? '' : `priority: ${shape.priority}\n`
  return `card: #${id} card-${id} [implement/construct/S/cheap/auto] · depends ${depends} · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: ${shape.who ?? 'shift'}\n${priority}\nDo the thing.\n`
}

function machine(free: number): MachineReader {
  return { free: () => free, held: () => null, waiting: () => [] }
}

class Factory {
  readonly db: DatabaseSync
  readonly root = mkdtempSync(path.join(tmpdir(), 'lane-real-overlap-'))
  private appended = 0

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

  admit(id: number, touches: string, ts = FIRST_TICK, shape: Shape = {}): this {
    return this.admitUnlaid(id, touches, shape, ts).lay(ts, 0, id)
  }

  admitUnlaid(id: number, touches: string, shape: Shape = {}, ts = FIRST_TICK): this {
    const text = cardText(id, touches, shape)
    this.appended += 1
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts, dedupeKey: `admit-${id}-${this.appended}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: shape.depends ?? [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  move(id: number, lane: string): this {
    busCardEvents(this.db, 's1')({ type: CARD_MOVED, cardId: id, ts: FIRST_TICK, dedupeKey: `${CARD_MOVED}:${id}:${lane}`, payload: { lane } })
    assignMovedLane(LAUNCH_BUS.launches(this.db), id, lane, LANES, FIRST_TICK, LAUNCH_ACTOR)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  start(id: number, worktree?: string): this {
    return this.record(CARD_STARTED, id, worktree === undefined ? {} : { worktree })
  }

  record(type: string, id: number, payload: Record<string, unknown> = {}, ts = FIRST_TICK, pr: number | null = null): this {
    this.appended += 1
    appendEvent(this.db, { ts, type, actor: LAUNCH_ACTOR, cardId: id, pr, head: pr === null ? null : HEAD, dedupeKey: `${type}:${id}:${this.appended}`, payload, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  openPullRequest(id: number): this {
    return this.record(PR_OBSERVED, id, { card_id: id, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, FIRST_TICK, id + PR_OFFSET)
  }

  merge(id: number): this {
    return this.openPullRequest(id).record(PR_CLOSED, id, { merged: true }, FIRST_TICK, id + PR_OFFSET)
  }

  queueLaunch(id: number): this {
    queueTask(this.db, FIRST_TICK, { queue: 'launch', cardId: id, generation: `admit-${id}` })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  closeRelease(): this {
    return this.owner(PLAN_CLOSED, null, { plan: RELEASE })
  }

  lay(ts: string, free: number, amended: number | null = null, shared: readonly string[] = []): this {
    layLanes(LAUNCH_BUS.launches(this.db), LANES, ts, LAUNCH_ACTOR, amended, shared, () => free)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  lane(id: number): string | null {
    return LAUNCH_BUS.currentLane(this.db, id)
  }

  after(id: number): unknown {
    return BUS_CONTRACT.latest(this.db, { card: id, types: [LANE_ASSIGNED] })?.data?.after
  }

  assignedAfters(id: number): unknown[] {
    return BUS_CONTRACT.events(this.db, { card: id, types: [LANE_ASSIGNED] }).map(assigned => assigned.data?.after)
  }

  cardsIn(lane: string, ids: readonly number[]): number[] {
    return ids.filter(id => this.lane(id) === lane)
  }

  launchable(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => false, () => Date.parse(NEXT_TICK), undefined, [], () => LANES, machine(FREE_SLOTS)).map(candidate => candidate.cardId)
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

function plannedFactory(...cards: number[]): Factory {
  return cards.reduce((factory, id) => factory.plan(id), new Factory().openRelease())
}

describe('the after list names only what still orders the card', () => {
  it('the first lane.assigned of an admission carries only intersecting or depends cards in after', () => {
    const factory = plannedFactory(FIRST, SECOND, THIRD, FOURTH, FIFTH)
      .admit(FIRST, 'scripts/a.ts, scripts/b.ts')
      .start(FIRST)
      .admit(SECOND, 'scripts/b.ts, scripts/c.ts', FIRST_TICK, { priority: 'p1' })
      .admit(FIFTH, 'scripts/e.ts')
      .move(FIFTH, 'lane-1')
      .admitUnlaid(THIRD, 'scripts/a.ts, scripts/c.ts')
      .admitUnlaid(FOURTH, 'scripts/d.ts', { depends: [THIRD], priority: 'p0' })
      .lay(NEXT_TICK, 0)
    expect(factory.cardsIn('lane-1', [FIRST, SECOND, THIRD, FIFTH])).toEqual([FIRST, SECOND, THIRD, FIFTH])
    expect(factory.assignedAfters(THIRD)).toEqual([[FIRST]])
  })

  it('a card released from a merged chain names its waiting parent in the first event, whatever its own priority', () => {
    const factory = plannedFactory(FIRST, SECOND, THIRD)
      .admit(SECOND, 'scripts/a.ts')
      .start(SECOND)
      .admit(THIRD, 'scripts/a.ts', FIRST_TICK, { depends: [FIRST], priority: 'p0' })
      .merge(SECOND)
      .admitUnlaid(FIRST, 'scripts/d.ts')
      .lay(NEXT_TICK, 0)
    expect(factory.assignedAfters(THIRD)).toEqual([[SECOND], [FIRST]])
  })

  it('a card that can never launch lends its priority to no parent in the after list', () => {
    const factory = plannedFactory(FIRST, SECOND, THIRD, FOURTH)
      .admit(FIRST, 'scripts/a.ts', FIRST_TICK, { priority: 'p1' })
      .admit(FOURTH, 'scripts/e.ts')
      .record(CARD_DROPPED, FOURTH)
      .admitUnlaid(SECOND, 'scripts/a.ts')
      .admitUnlaid(THIRD, 'scripts/d.ts', { depends: [SECOND, FOURTH], priority: 'p0' })
      .lay(NEXT_TICK, 0)
    expect(factory.assignedAfters(SECOND)).toEqual([[FIRST]])
  })

  it('a card that no longer overlaps one of its predecessors drops it from after', () => {
    const factory = plannedFactory(FIRST, SECOND, THIRD)
      .admit(FIRST, 'scripts/a.ts, scripts/b.ts')
      .start(FIRST)
      .admit(SECOND, 'scripts/a.ts, scripts/c.ts')
      .admit(THIRD, 'scripts/b.ts, scripts/c.ts')
    expect(factory.after(THIRD)).toEqual([FIRST, SECOND])
    expect(factory.admit(THIRD, 'scripts/b.ts', NEXT_TICK).after(THIRD)).toEqual([FIRST])
  })

  it('a depends parent that ended stays in after while another predecessor is live', () => {
    const factory = plannedFactory(FIRST, SECOND, THIRD)
      .admit(FIRST, 'scripts/a.ts, scripts/b.ts')
      .start(FIRST)
      .admit(SECOND, 'scripts/a.ts, scripts/c.ts')
      .admit(THIRD, 'scripts/b.ts, scripts/c.ts', FIRST_TICK, { depends: [SECOND] })
    expect(factory.after(THIRD)).toEqual([FIRST, SECOND])
    expect(factory.start(SECOND).merge(SECOND).lay(NEXT_TICK, 0).after(THIRD)).toEqual([FIRST, SECOND])
  })

  it('a card whose after empties behind a held card leaves for a free lane', () => {
    const factory = plannedFactory(FIRST, SECOND).admit(FIRST, SHARED_TOUCH).admit(SECOND, SHARED_TOUCH)
    expect([factory.lane(SECOND), factory.after(SECOND)]).toEqual(['lane-1', [FIRST]])
    factory.record(CARD_HELD, FIRST, { request: 1, reason: 'held' }).lay(NEXT_TICK, 0)
    expect([factory.lane(SECOND), factory.after(SECOND)]).toEqual(['lane-2', []])
  })

  it('a card of a closed release is not planned, so a card in no release still binds it', () => {
    const factory = plannedFactory(PLANNED).closeRelease().admit(UNPLANNED, SHARED_TOUCH).admit(PLANNED, SHARED_TOUCH)
    expect(factory.after(PLANNED)).toEqual([UNPLANNED])
  })
})

function idleCard(shape: Shape = {}): Factory {
  return plannedFactory(FIRST, SECOND).admit(FIRST, SHARED_TOUCH, FIRST_TICK, shape)
}

function readmittedWithTree(): Factory {
  const factory = idleCard()
  return factory.start(FIRST, factory.root).record(CARD_STOPPED, FIRST, { reason: 'fault' }).admit(FIRST, SHARED_TOUCH)
}

const HELD_FROM_LAUNCH: Record<string, () => Factory> = {
  'a beating session in its standing tree': () => readmittedWithTree().record(SESSION_HEARTBEAT, FIRST, { session: 'card-session' }, NEXT_TICK),
  'an owner hold': () => idleCard().record(CARD_HELD, FIRST, { request: 1, reason: 'held' }),
  'the fall limit': () => idleCard().record(CARD_FELL, FIRST, { kind: 'fall' }).record(CARD_FELL, FIRST, { kind: 'fall' }),
}

describe('idle_slot and launch read one predicate', () => {
  it('a planned card launch holds for a beating session, a hold or a standing tree raises no idle_slot alarm', () => {
    expect(readmittedWithTree().lay(NEXT_TICK, 1).idleAlarms()).toEqual([FIRST])
    expect(Object.entries(HELD_FROM_LAUNCH).map(([held, factory]) => [held, factory().lay(NEXT_TICK, 1).idleAlarms()])).toEqual(Object.keys(HELD_FROM_LAUNCH).map(held => [held, []]))
  })

  it('a readmitted card with an open pull request raises no idle_slot alarm', () => {
    const factory = idleCard().start(FIRST).openPullRequest(FIRST).admit(FIRST, SHARED_TOUCH)
    expect(factory.lay(NEXT_TICK, 1).idleAlarms()).toEqual([])
  })

  it('a card with an unmerged dependency raises no idle_slot alarm', () => {
    const factory = plannedFactory(FIRST, SECOND).admit(FIRST, RUNNING_TOUCH).start(FIRST).admit(SECOND, SHARED_TOUCH, FIRST_TICK, { depends: [FIRST] })
    expect(factory.lay(NEXT_TICK, 1).idleAlarms()).toEqual([])
  })

  it('a card whose launch is queued raises no idle_slot alarm', () => {
    expect(idleCard().queueLaunch(FIRST).lay(NEXT_TICK, 1).idleAlarms()).toEqual([])
  })

  it('an unplanned parent of a planned card may launch and raises no idle_slot alarm', () => {
    const factory = plannedFactory(SECOND).admit(FIRST, RUNNING_TOUCH).admit(SECOND, SHARED_TOUCH, FIRST_TICK, { depends: [FIRST] })
    expect(factory.launchable()).toEqual([FIRST])
    expect(factory.lay(NEXT_TICK, 1).idleAlarms()).toEqual([])
  })

  it('a card that shares only a shared-append file with a running card still alarms', () => {
    const laidWith = (shared: readonly string[]): Factory => plannedFactory(FIRST, SECOND)
      .admitUnlaid(FIRST, `${RUNNING_TOUCH}, ${SHARED_TOUCH}`)
      .start(FIRST)
      .admitUnlaid(SECOND, `scripts/b.ts, ${SHARED_TOUCH}`)
      .lay(FIRST_TICK, 0, null, shared)
      .lay(NEXT_TICK, 1, null, shared)
    expect(laidWith([]).idleAlarms()).toEqual([])
    expect(laidWith([SHARED_TOUCH]).idleAlarms()).toEqual([SECOND])
  })

  it('a card moved to a lane outside the count raises no idle_slot alarm', () => {
    const movedTo = (lane: number): Factory => idleCard().move(FIRST, `lane-${lane}`).lay(NEXT_TICK, 1)
    expect(movedTo(LANES).idleAlarms()).toEqual([FIRST])
    expect(movedTo(LANES + 1).idleAlarms()).toEqual([])
  })

  it('a card laid on this very tick raises no idle_slot alarm until the next one', () => {
    const factory = plannedFactory(FIRST).admitUnlaid(FIRST, SHARED_TOUCH).lay(FIRST_TICK, 1)
    expect(factory.idleAlarms()).toEqual([])
    expect(factory.lay(NEXT_TICK, 1).idleAlarms()).toEqual([FIRST])
  })

  it('a card admitted again and still idle alarms again', () => {
    const factory = idleCard().lay(NEXT_TICK, 1).admit(FIRST, SHARED_TOUCH, NEXT_TICK)
    expect(factory.lay(THIRD_TICK, 1).idleAlarms()).toEqual([FIRST, FIRST])
  })

  it('a card the window works raises no idle_slot alarm', () => {
    expect(idleCard({ who: 'window' }).lay(NEXT_TICK, 1).idleAlarms()).toEqual([])
  })

  it('a window card admitted again without its text raises no idle_slot alarm', () => {
    const readmitted = { card: `#${FIRST} card-${FIRST}`, depends: [], decision: 'auto', contour: 'cheap' }
    expect(idleCard().record(CARD_ADMITTED, FIRST, readmitted).lay(NEXT_TICK, 1).idleAlarms()).toEqual([FIRST])
    expect(idleCard({ who: 'window' }).record(CARD_ADMITTED, FIRST, readmitted).lay(NEXT_TICK, 1).idleAlarms()).toEqual([])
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
