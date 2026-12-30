/* eslint-disable test/prefer-lowercase-title -- card #3585 asks each title to be the id of its mutation */
import type { BoardBus, BoardEvents, BusCard, BusService, BusWindow, EventRow } from '../../../src/commands/board/bus.js'
import type { BusDb } from '../../../src/commands/board/index.js'
import { expect, it } from 'vitest'
import { activeWindowShard, lastWindowBeat, sessionServices, windowTiles } from '../../../src/commands/board/bus-sessions.js'
import { CARD_STARTED, SESSION_HEARTBEAT, SHARD_ISSUED, WINDOW_HEARTBEAT, WINDOW_SUBAGENT_EVENT } from '../../core/events/events.js'

const NOW = new Date('2026-12-30T12:00:00.000Z')
const SECOND_MS = 1000
const TEN_MINUTES_MS = 600_000
const CARD = 7
const ROLE = 'scan'
const SCOPE = 'merge'
const SESSION = 's-7'
const TREE = '/trees/7'
const LEGACY_TREE = '/trees/legacy'
const DB = {} as BusDb
const OPEN_CARD: BusCard = { id: CARD, state: 'running', stage: 'in work', lane: null, line: null, since: null, body: true, closed: false, closedAt: null }

function fromNow(milliseconds: number): string {
  return new Date(NOW.getTime() + milliseconds).toISOString()
}

function eventOf(type: string, payload: Record<string, unknown>, over: Partial<EventRow> = {}): EventRow {
  return { id: 1, ts: fromNow(-SECOND_MS), type, card_id: CARD, pr: null, dedupe_key: null, legacy: 0, payload: JSON.stringify(payload), ...over }
}

function eventsOf(...rows: EventRow[]): BoardEvents {
  return { of: type => rows.filter(row => row.type === type) }
}

function shardShown(scope: string | null, until: string | null): BusWindow['shard'] {
  const issued = { data: { id: 'shard-1', window: true, scope, until } }
  const bus = { events: (_db: BusDb, { types }: { types: string[] }) => types.includes(SHARD_ISSUED) ? [issued] : [] } as unknown as BoardBus
  return activeWindowShard(bus, DB, NOW)
}

function tilesWithAnAgent(...roles: string[]): BusService[] {
  const bus = { windowRoles: () => roles.map(role => ({ role, state: 'idle', status: 'ok' })), latest: () => null } as unknown as BoardBus
  return windowTiles(bus, DB, eventsOf(eventOf(WINDOW_SUBAGENT_EVENT, { role: ROLE, phase: 'started' })), NOW)
}

function beatAt(milliseconds: number): EventRow {
  return eventOf(SESSION_HEARTBEAT, { session: SESSION, step: 'session' }, { id: 9, ts: fromNow(-milliseconds) })
}

function sessionsOf(card: BusCard): BusService[] {
  return sessionServices(eventsOf(beatAt(SECOND_MS)), [card], NOW, () => null)
}

function treesRead(...started: EventRow[]): string[] {
  const read: string[] = []
  sessionServices(eventsOf(...started, beatAt(SECOND_MS)), [], NOW, (tree) => {
    read.push(tree)
    return null
  })
  return [...new Set(read)]
}

function startedIn(worktree: string | null, over: Partial<EventRow> = {}): EventRow {
  return eventOf(CARD_STARTED, { session: SESSION, worktree }, over)
}

it('M1d1aaefbfea3afdb842da61772c74d93033fd5a1229d95dc477a64d7c886e0f0', () => {
  const bus = { latest: () => eventOf(WINDOW_HEARTBEAT, { subagents: [{ context: 1 }, { name: ROLE }] }) } as unknown as BoardBus
  expect(lastWindowBeat(bus, DB, NOW).subagents.map(each => each.name)).toEqual([ROLE])
})

it('M01e47e427ac3c75da8eb53bc8d1f669154f425a4cf8230ed598e42b9ab2d9139', () => {
  expect(shardShown(SCOPE, fromNow(-SECOND_MS))).toBeNull()
})

it('M0c6475a3a8fc08f7603e1133563fe469a1761ec9814d82adc02fd4a03fdaa71f', () => {
  expect(shardShown(SCOPE, null)).toBeNull()
})

it('M7eb4b441f859274f83bda2c21c6671cd7ec8ac7db16adec4a77c9fbe6603bb84', () => {
  expect(shardShown(null, fromNow(SECOND_MS))).toBeNull()
})

it('M91a9e48aa960c4de609a7bfd9436ca58c7803505b2bca51bcb73b5f4676d07a7', () => {
  expect(shardShown(SCOPE, fromNow(0))).toBeNull()
  expect(shardShown(SCOPE, fromNow(1))).toEqual({ scope: SCOPE, until: fromNow(1) })
})

it('M1d0f2ed1824ef74dc180af2d6928ebc557527350cdd2e188f3142e3ccda0db98', () => {
  const tiles = tilesWithAnAgent('first', 'second')
  expect(tiles.map(tile => [tile.task, tile.subagents?.length ?? 0])).toEqual([['first', 1], ['second', 0]])
})

it('M50177ea4cc8516f2fabc800006ff14fbc7f2ce2cc80366066bc9fbb9353fe3a8', () => {
  const [tile] = tilesWithAnAgent('miko')
  expect(tile?.subagents).toHaveLength(1)
  expect(tile).not.toHaveProperty('session')
})

it('M70c8c7da8a2b6987a04a8c689128e70decad9b7706212f00fd0eb39f1c8d0a83', () => {
  expect(sessionsOf(OPEN_CARD)[0]?.step).toContain('pulse 0 min ago')
})

it('M279a0ecca405106c30df35713abc03ba68ca9b1ab12b2d3f4ce1ef2d34d6b802', () => {
  expect(sessionsOf(OPEN_CARD)).toHaveLength(1)
  expect(sessionsOf({ ...OPEN_CARD, closed: true })).toEqual([])
})

it('Mbb8642e5f637a8fb7cb6ed2703da7633582ad94eb301de183b0b9d9216c0a156', () => {
  expect(sessionsOf(OPEN_CARD)).toHaveLength(1)
  expect(sessionsOf({ ...OPEN_CARD, state: 'merged' })).toEqual([])
})

it('M033fc777f2ea4a4c5ca6759f82eb999df42b28d3a63d3b9d95b893d41400759a', () => {
  expect(sessionServices(eventsOf(beatAt(TEN_MINUTES_MS)), [], NOW, () => null)).toHaveLength(1)
})

it('M0c372b40b3a16d66bddd329a3293a69646698d08396073851b5ebe118be56f6a', () => {
  expect(treesRead(startedIn(TREE))).toEqual([TREE])
})

it('M21463f7123227e432e5b4cf6b384128c726d0cf851b92f02deb37215b9669cfc', () => {
  expect(treesRead(startedIn(LEGACY_TREE, { legacy: 1 }))).toEqual([])
})

it('M65f6212d0b3377bf08c982aaa3f9f6db67500b798f4e4a82d16ed6d00075ba4c', () => {
  expect(treesRead(startedIn(TREE), startedIn(null, { id: 2 }))).toEqual([TREE])
})

it('M6a3abbcbc63495589927b41393ec884529a185ac5b3994d0cbb920d4e4d7786c', () => {
  expect(treesRead(startedIn(TREE), startedIn(LEGACY_TREE, { id: 2, legacy: 1 }))).toEqual([TREE])
})
