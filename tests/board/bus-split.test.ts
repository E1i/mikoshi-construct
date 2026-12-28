import type { BoardBus, BoardEvents, EventRow as BoardRow, BusCard } from '../../src/commands/board/bus.js'
import type { Goal } from '../../src/commands/board/goal.js'
import type { BusDb, EventRow, EventsQuery, TaskRow } from '../../src/commands/board/index.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_CONTINUED, CARD_PULSE, CARD_SESSION_ENDED, CARD_STARTED, CARD_VERIFIED, CARD_WAITING, LANE_ASSIGNED, LANE_HELD, SESSION_HEARTBEAT, SHARD_EXPIRED, SHARD_ISSUED, SHARD_REVOKED, SLICE_PARENTS_BACKFILLED, WINDOW_HEARTBEAT, WINDOW_SUBAGENT_EVENT } from '../../scripts/core/events/events.js'
import { cardsOf, laneAfterFacts, laneHeadFacts, latestCardEvents, openLineCards, sliceParentOf, slotsOf } from '../../src/commands/board/bus-lanes.js'
import { activeWindowShard, lastWindowBeat, SESSION_SHOWN_MINUTES, sessionServices, SUBAGENT_SHOWN_HOURS, windowTiles } from '../../src/commands/board/bus-sessions.js'
import { SLOT_WAIT } from '../../src/ui/limit-lore.js'

const BOARD_DIR = path.resolve(import.meta.dirname, '../../src/commands/board')
const READER = 'bus.ts'
const LANES = 'bus-lanes.ts'
const SESSIONS = 'bus-sessions.ts'
const LINE_LIMIT = 700
const NOW = new Date('2026-12-25T12:00:00.000Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DB = {} as BusDb

const sourceOf = (part: string): string => readFileSync(path.join(BOARD_DIR, part), 'utf8')
const ago = (milliseconds: number): string => new Date(NOW.getTime() - milliseconds).toISOString()

function rowOf(id: number, type: string, card: number | null, payload: Record<string, unknown> = {}, over: Partial<BoardRow> = {}): BoardRow {
  return { id, ts: ago(MINUTE), type, card_id: card, pr: null, dedupe_key: null, legacy: 0, payload: JSON.stringify(payload), ...over }
}

function eventsOf(...rows: BoardRow[]): BoardEvents {
  return { of: type => rows.filter(row => row.type === type) }
}

function storedOf(id: number, type: string, data: Record<string, unknown>, ts = ago(MINUTE)): EventRow {
  return { id, ts, type, card_id: null, pr: null, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(data), actor: null, legacy: false, data }
}

function taskOf(queue: string, card: number, state: string): TaskRow {
  return { id: card, task_key: `${queue}:${card}`, queue, card_id: card, pr: null, head: null, state, lease_gen: 0, lease_until: null, failures: 0, event_id: card }
}

interface BusInMemory {
  stored?: EventRow[]
  tasks?: TaskRow[]
  over?: Partial<BoardBus>
}

function busOf({ stored = [], tasks = [], over = {} }: BusInMemory): BoardBus {
  const found = (query: EventsQuery): EventRow[] => stored.filter(row => query.types?.includes(row.type) ?? query.ids?.includes(row.id) ?? false)
  return {
    events: (_db: BusDb, query: EventsQuery) => found(query),
    latest: (_db: BusDb, query: EventsQuery) => found(query).at(-1) ?? null,
    tasksInStates: (_db: BusDb, states: readonly string[]) => tasks.filter(task => states.includes(task.state)),
    lastObjectFieldPerCard: () => new Map(),
    lastSlotsPerQueue: () => [],
    windowRoles: () => [],
    currentLane: () => null,
    ...over,
  } as unknown as BoardBus
}

function cardOf(id: number, over: Partial<BusCard> = {}): BusCard {
  return { id, state: 'running', stage: 'in work', lane: null, line: null, since: null, body: true, closed: false, closedAt: null, ...over }
}

describe('the bus reader of the board is split by duty', () => {
  it('the bus reader of the board and the parts split from it have at most 700 lines each', () => {
    for (const part of [READER, LANES, SESSIONS])
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the reader passes no name of another file through, and no part takes a value from the reader', () => {
    expect(sourceOf(READER)).not.toMatch(/^export (?:type )?(?:\{|\*)/m)
    for (const part of [LANES, SESSIONS])
      expect(sourceOf(part), part).not.toMatch(/^import (?!type ).*'\.\/bus\.js'/m)
  })
})

describe('the lanes stand alone', () => {
  it('the facts of a lane are read without the sessions of the board', () => {
    expect(sourceOf(LANES)).not.toMatch(/sessions\.js/)
    const events = eventsOf(
      rowOf(1, LANE_ASSIGNED, 11, { lane: 'b', after: [10] }),
      rowOf(2, LANE_ASSIGNED, 12, { lane: 'b', after: [] }),
      rowOf(3, LANE_ASSIGNED, 14, { lane: 'b', after: [11] }, { legacy: 1 }),
      rowOf(4, LANE_HELD, 11, { lane: 'b10', reason: 'an old reason' }),
      rowOf(5, LANE_HELD, 11, { lane: 'b10', reason: 'overlap' }),
      rowOf(6, LANE_HELD, 12, { lane: 'b2', reason: 'no slot' }),
      rowOf(7, LANE_HELD, 13, { lane: 'c', reason: 'it runs already' }),
      rowOf(8, LANE_HELD, 12, { lane: 'd', reason: 'freed' }),
      rowOf(9, LANE_HELD, null, { lane: 'd' }),
    )
    const cards = [cardOf(11, { stage: 'planned', state: 'queued', lane: 'b' }), cardOf(12, { stage: 'queue', state: 'queued', lane: 'b' }), cardOf(13, { lane: 'c' }), cardOf(14, { lane: 'b' })]
    expect(laneHeadFacts(events, cards)).toEqual({ laneHeads: [{ lane: 'b2', card: 12, reason: 'no slot' }, { lane: 'b10', card: 11, reason: 'overlap' }] })
    expect(laneAfterFacts(events, cards)).toEqual({ laneAfter: [{ card: 11, after: [10] }] })
    expect(laneHeadFacts(eventsOf(), cards)).toEqual({})
    expect(laneAfterFacts(eventsOf(), cards)).toEqual({})
  })

  it('a running card that waits for a slot heads its lane until it goes on', () => {
    const wait = rowOf(2, CARD_WAITING, 11, { reason: SLOT_WAIT, detail: 'three sessions run' })
    const waiting = [cardOf(11, { stage: 'planned', lane: 'a' })]
    expect(laneHeadFacts(eventsOf(rowOf(1, CARD_STARTED, 11), wait), waiting)).toEqual({ laneHeads: [{ lane: 'a', card: 11, reason: 'three sessions run' }] })
    expect(laneHeadFacts(eventsOf(wait, rowOf(3, CARD_CONTINUED, 11)), waiting)).toEqual({})
  })

  it('a card is read with its stage, its lane, its parent and its time', () => {
    const lines = [
      { id: 1, state: 'queued', line: 'card: #1', body: true, event_id: 101 },
      { id: 2, state: 'queued', line: null, body: true, event_id: 102 },
      { id: 3, state: 'in_review', line: null, body: false, event_id: 103 },
      { id: 4, state: 'stopped', line: null, body: true, event_id: 104 },
      { id: 5, state: 'merged', line: null, body: true, event_id: 105 },
      { id: 6, state: 'running', line: null, body: true, event_id: 106 },
      { id: 7, state: 'running', line: null, body: true, event_id: 107 },
    ]
    const bus = busOf({
      stored: [storedOf(101, 'card.state', {}, ago(HOUR)), storedOf(200, SLICE_PARENTS_BACKFILLED, { cards: { 1: { card: 90, part: 1, of: 2 }, 2: { card: 91, part: 1, of: 2 } } })],
      tasks: [taskOf('answer', 3, 'queued'), taskOf('answer', 4, 'leased'), taskOf('launch', 1, 'queued')],
      over: {
        cardsWithTheirLines: () => lines.map(line => ({ ...line, pr: null })),
        currentLane: (_db, card) => `lane-${card}`,
        lastObjectFieldPerCard: () => new Map([[2, JSON.stringify({ card: 80, part: 2, of: 3 })]]),
      },
    })
    const cards = cardsOf(bus, DB, eventsOf(rowOf(300, CARD_VERIFIED, 7), rowOf(301, CARD_WAITING, 6, { reason: SLOT_WAIT })), new Set([1]))
    expect(cards.map(card => [card.id, card.stage, card.lane])).toEqual([
      [1, 'planned', 'lane-1'],
      [2, 'queue', 'lane-2'],
      [3, 'answer/changes', 'lane-3'],
      [4, 'answer/changes', 'lane-4'],
      [5, 'merged', null],
      [6, 'planned', 'lane-6'],
      [7, 'merged', 'lane-7'],
    ])
    expect(cards[0]).toEqual({ id: 1, state: 'queued', stage: 'planned', lane: 'lane-1', line: 'card: #1', since: ago(HOUR), body: true, closed: false, closedAt: null, parent: { card: 90, part: 1, of: 2 } })
    expect(cards[1]!.parent).toEqual({ card: 80, part: 2, of: 3 })
    expect(cards[6]).toMatchObject({ closed: true, closedAt: ago(MINUTE) })
  })

  it('a queue shows the larger of its leases and its sessions against its slots', () => {
    const bus = busOf({
      tasks: [taskOf('review', 1, 'leased'), taskOf('review', 2, 'leased'), taskOf('answer', 3, 'queued')],
      over: { lastSlotsPerQueue: () => [{ queue: 'review', slots: 3 }, { queue: 'launch', slots: 2 }, { queue: 'merge', slots: 0 }] },
    })
    const session = { role: 'launch', task: '#4', tree: null, step: 'launch' }
    expect(slotsOf(bus, DB, [session])).toEqual([{ queue: 'launch', used: 1, total: 2 }, { queue: 'review', used: 2, total: 3 }])
  })

  it('the events are kept by card, the open line by its plans, and a slice names a whole parent', () => {
    const stamp = (id: number, card: number) => ({ id, ts: null, type: 'card.state', card, pr: null })
    const asked: number[] = []
    const bus = busOf({ over: { newestEventsOfEachCard: (_db, perCard) => {
      asked.push(perCard)
      return [stamp(1, 7), stamp(2, 8), stamp(3, 7)]
    } } })
    expect([...latestCardEvents(bus, DB, 2)].map(([card, events]) => [card, events.map(event => event.id)])).toEqual([[7, [1, 3]], [8, [2]]])
    expect(asked).toEqual([2])
    expect([...openLineCards({ plans: [{ cards: [{ card: 5 }] }, { cards: [{ card: 6 }] }], backlog: 0 } as unknown as Goal)]).toEqual([5, 6])
    expect(openLineCards(null).size).toBe(0)
    expect(sliceParentOf({ card: 9, part: 2, of: 2 })).toEqual({ card: 9, part: 2, of: 2 })
    for (const broken of [null, [], 'text', { card: 9, part: 3, of: 2 }, { card: 0, part: 1, of: 2 }, { card: 9, part: 1 }])
      expect(sliceParentOf(broken)).toBeNull()
  })
})

describe('the windows and sessions stand alone', () => {
  const shard = (id: string, until: string, window: unknown = true) => ({ id, scope: `scope-${id}`, until, window })
  const later = new Date(NOW.getTime() + HOUR).toISOString()

  it('the window shard shown is the last one that has not ended, expired or gone to another session', () => {
    const issued = [shard('first', later), shard('second', later, 1), shard('past', NOW.toISOString()), shard('revoked', later), shard('expired', later), shard('not-the-window', later, false)]
    const stored = [...issued.map((data, index) => storedOf(index + 1, SHARD_ISSUED, data)), storedOf(20, SHARD_REVOKED, { id: 'revoked' }), storedOf(21, SHARD_EXPIRED, { id: 'expired' })]
    expect(activeWindowShard(busOf({ stored }), DB, NOW)).toEqual({ scope: 'scope-second', until: later })
    expect(activeWindowShard(busOf({}), DB, NOW)).toBeNull()
  })

  it('of several active window shards the one that ends last is shown, whichever was issued first', () => {
    const latest = new Date(NOW.getTime() + 2 * HOUR).toISOString()
    const [short, long] = [shard('short', later), shard('long', latest)]
    for (const issued of [[short, long], [long, short]]) {
      const stored = issued.map((data, index) => storedOf(index + 1, SHARD_ISSUED, data))
      expect(activeWindowShard(busOf({ stored }), DB, NOW)).toEqual({ scope: 'scope-long', until: latest })
    }
  })

  it('a beat of the window is read until it falls silent', () => {
    const beat = { session: 'w-1', core: 42, skills: ['plan', 7], crawlers: [{ id: 'c1', state: 'running', ctx: 10 }, { id: 'c2' }], subagents: [{ name: 'scan', context: 5, spent: 0 }] }
    const at = (ts: string) => lastWindowBeat(busOf({ stored: [storedOf(1, WINDOW_HEARTBEAT, beat, ts)] }), DB, NOW)
    expect(at(ago(SUBAGENT_SHOWN_HOURS * HOUR))).toEqual({
      session: 'w-1',
      subagents: [{ name: 'scan', context: 5, spent: null, at: null }],
      window: { core: 42, skills: ['plan'], crawlers: [{ id: 'c1', kind: 'c1', description: null, startedAt: null, state: 'running', context: 10, spent: null }] },
    })
    expect(at(ago(SUBAGENT_SHOWN_HOURS * HOUR + 1))).toEqual({ session: null, subagents: [], window: { core: null, skills: [], crawlers: [] } })
  })

  it('the agents of the window sit on its tile: the measured ones first, a running one once, an ended one never', () => {
    const roles = [{ role: 'other', status: 'on', state: 'idle' }, { role: 'miko', status: 'on', state: 'busy' }]
    const bus = busOf({ stored: [storedOf(1, WINDOW_HEARTBEAT, { subagents: [{ name: 'scan', context: 5 }] })], over: { windowRoles: () => roles } })
    const agent = (id: number, role: string, phase: string) => rowOf(id, WINDOW_SUBAGENT_EVENT, null, { role, phase, session: 'w-2' }, { dedupe_key: `${role}:${phase}` })
    const events = eventsOf(agent(1, 'scan', 'started'), agent(2, 'brief', 'started'), agent(3, 'review', 'started'), agent(4, 'review', 'ended'))
    const tiles = windowTiles(bus, DB, events, NOW)
    expect(tiles.map(tile => [tile.task, tile.step, tile.session, tile.subagents?.map(each => each.name)])).toEqual([['other', 'idle · on', undefined, undefined], ['miko', 'busy · on', 'w-2', ['scan', 'brief']]])
    expect(windowTiles(busOf({}), DB, eventsOf(), NOW)).toEqual([])
    expect(windowTiles(busOf({}), DB, eventsOf(agent(1, 'scan', 'started')), NOW)).toMatchObject([{ role: 'window', task: 'miko', session: 'w-2' }])
  })

  it('a session is shown from its start to its end, with its last beat, and one of a finished card is not', () => {
    const start = (id: number, card: number) => rowOf(id, CARD_STARTED, card, { session: `s-${card}`, worktree: `/trees/${card}` }, { ts: ago(HOUR) })
    const silent = ago(SESSION_SHOWN_MINUTES * MINUTE + MINUTE)
    const events = eventsOf(
      start(1, 1),
      start(2, 2),
      start(3, 3),
      start(4, 4),
      rowOf(5, CARD_SESSION_ENDED, 2),
      rowOf(6, SESSION_HEARTBEAT, 1, { session: 's-1', step: 'launch', context: 900, spent: 30, model: 'm' }, { ts: ago(3 * MINUTE) }),
      rowOf(7, CARD_PULSE, 1, { session: 's-1' }, { ts: ago(2 * MINUTE) }),
      rowOf(8, SESSION_HEARTBEAT, 4, { session: 's-4', step: 'launch' }, { ts: silent }),
      rowOf(9, SESSION_HEARTBEAT, 5, { session: 's-5', step: 'review abc' }, { ts: silent }),
      rowOf(10, SESSION_HEARTBEAT, 6, { session: 's-6', step: 'review abc' }),
    )
    const cards = [cardOf(1), cardOf(2), cardOf(3, { state: 'merged', stage: 'merged' }), cardOf(4), cardOf(5, { stage: 'review' }), cardOf(6)]
    const sessions = sessionServices(events, cards, NOW, () => null)
    expect(sessions.map(session => [session.role, session.task, session.session])).toEqual([['launch', '#1', 's-1'], ['launch', '#4', undefined]])
    expect(sessions[0]).toMatchObject({ step: expect.stringContaining('launch · pulse 2 min ago · '), gauges: { context: 900, spent: 30, model: 'm' } })
  })
})
