import type { BoardBus, BoardEvents, BusCard, BusCardEvent, BusFacts, BusService, BusSlot, EventRow, LaneHead, SliceParent } from './bus.js'
import type { Goal } from './goal.js'
import type { BusDb } from './index.js'
import type { CardStage } from './live-view.js'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_START_HELD, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, LANE_ASSIGNED, LANE_HELD, PROCESS_HEARTBEAT, SLICE_PARENTS_BACKFILLED, TERMINAL_LANES } from '../../../scripts/core/events/events.js'
import { SLOT_WAIT } from '../../ui/limit-lore.js'
import { payloadOf, text } from './bus-panel.js'
import { isUnsettled } from './live-view.js'

const STAGE_OF_STATE: Readonly<Record<string, CardStage>> = {
  queued: 'planned',
  running: 'in work',
  in_review: 'review',
  changes: 'answer/changes',
  ready: 'ready',
  merged: 'merged',
  stopped: 'stopped',
  dropped: 'dropped',
  closed: 'dropped',
}
export const STAGE_OF_QUEUE: Readonly<Record<string, CardStage>> = { review: 'review', answer: 'answer/changes', merge: 'ready' }
const SETTLED_STATES = new Set(['merged', 'stopped', 'dropped', 'closed'])
const LANELESS_STATES = new Set(['merged', 'dropped', 'closed'])
export const LEASED = 'leased'
export const OPEN_TASK_STATES = ['queued', LEASED]
export const SESSION_STARTS = [CARD_STARTED, CARD_CONTINUED]
const SESSION_ENDS = [CARD_STOPPED, CARD_SESSION_ENDED]

export function share(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function numbers(value: unknown): number[] | null {
  return Array.isArray(value) && value.every(entry => Number.isSafeInteger(entry)) ? value as number[] : null
}

function slotWaitOf(row: EventRow): string | null {
  const payload = payloadOf(row.payload)
  return row.type === CARD_WAITING && payload.reason === SLOT_WAIT ? text(payload.detail) ?? SLOT_WAIT : null
}

export function sessionMoves(events: BoardEvents): EventRow[] {
  const waits = events.of(CARD_WAITING).filter(row => slotWaitOf(row) !== null)
  return [...[...SESSION_STARTS, ...SESSION_ENDS].flatMap(type => events.of(type)), ...waits].filter(row => row.legacy === 0 && row.card_id !== null).sort((a, b) => a.id - b.id)
}

function slotWaits(events: BoardEvents): Map<number, string> {
  const last = new Map(sessionMoves(events).map(row => [row.card_id!, slotWaitOf(row)] as const))
  return new Map([...last].flatMap(([card, wait]) => wait === null ? [] : [[card, wait] as const]))
}

function queuesIn(bus: BoardBus, db: BusDb, states: readonly string[]): Map<number, string> {
  return new Map(bus.tasksInStates(db, states).filter(row => STAGE_OF_QUEUE[row.queue] !== undefined).map(row => [row.card_id, row.queue] as const))
}

function stageOf(state: string | null, closed: boolean, queue: string | undefined, leased: string | undefined): CardStage {
  if (state === 'stopped' && leased !== undefined)
    return STAGE_OF_QUEUE[leased]!
  if (state !== null && SETTLED_STATES.has(state))
    return STAGE_OF_STATE[state]!
  if (closed)
    return 'merged'
  return (queue === undefined ? undefined : STAGE_OF_QUEUE[queue]) ?? STAGE_OF_STATE[state ?? ''] ?? 'planned'
}

function laneOf(bus: BoardBus, db: BusDb, row: { id: number, state: string | null }): string | null {
  return row.state !== null && LANELESS_STATES.has(row.state) ? null : bus.currentLane(db, row.id)
}

export function sliceParentOf(value: unknown): SliceParent | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return null
  const fields = value as Record<string, unknown>
  const [card, part, of] = [share(fields.card), share(fields.part), share(fields.of)]
  return card === null || part === null || of === null || part > of ? null : { card, part, of }
}

interface SliceParents {
  admitted: ReadonlyMap<number, string>
  backfilled: Record<string, unknown>
}

function sliceParents(bus: BoardBus, db: BusDb): SliceParents {
  const backfill = bus.events(db, { types: [SLICE_PARENTS_BACKFILLED], valid: true, limit: 1 })[0]
  const cards = backfill === undefined ? undefined : payloadOf(backfill.payload).cards
  return {
    admitted: bus.lastObjectFieldPerCard(db, CARD_ADMITTED, 'parent'),
    backfilled: cards !== null && typeof cards === 'object' && !Array.isArray(cards) ? cards as Record<string, unknown> : {},
  }
}

function sliceParentIn(parents: SliceParents, card: number): SliceParent | null {
  return sliceParentOf(payloadOf(parents.admitted.get(card) ?? '')) ?? sliceParentOf(parents.backfilled[String(card)])
}

export function stampsOf(bus: BoardBus, db: BusDb, ids: readonly number[]): Map<number, string> {
  return new Map(bus.events(db, { ids: [...new Set(ids)], legacy: bus.eitherJournal }).map(row => [row.id, row.ts] as const))
}

export function openLineCards(goal: Goal | null): ReadonlySet<number> {
  return new Set(goal?.plans.flatMap(plan => plan.cards.map(card => card.card)) ?? [])
}

function queueOutsideOpenLine(stage: CardStage, card: number, openLine: ReadonlySet<number>): CardStage {
  return stage === 'planned' && !openLine.has(card) ? 'queue' : stage
}

export function cardsOf(bus: BoardBus, db: BusDb, events: BoardEvents, openLine: ReadonlySet<number>): BusCard[] {
  const rows = bus.cardsWithTheirLines(db)
  const since = stampsOf(bus, db, rows.map(row => row.event_id))
  const parents = sliceParents(bus, db)
  const closed = new Map(events.of(CARD_VERIFIED).filter(row => row.legacy === 0).map(row => [row.card_id, row.ts] as const))
  const queues = queuesIn(bus, db, OPEN_TASK_STATES)
  const leased = queuesIn(bus, db, [LEASED])
  const waits = slotWaits(events)
  const standing = (row: { id: number, state: string | null }): CardStage => row.state === 'running' && waits.has(row.id) ? 'planned' : queueOutsideOpenLine(stageOf(row.state, closed.has(row.id), queues.get(row.id), leased.get(row.id)), row.id, openLine)
  return rows.map((row) => {
    const lane = laneOf(bus, db, row)
    const parent = sliceParentIn(parents, row.id) ?? undefined
    return { id: row.id, state: row.state, stage: TERMINAL_LANES.has(lane ?? '') ? 'dropped' : standing(row), lane, line: row.line, since: since.get(row.event_id) ?? null, body: row.body, closed: closed.has(row.id), closedAt: closed.get(row.id) ?? null, ...(parent === undefined ? {} : { parent }) }
  })
}

function nodeCapacity(bus: BoardBus, db: BusDb): Map<string, number> {
  return new Map(bus.lastSlotsPerQueue(db, PROCESS_HEARTBEAT).flatMap(row => typeof row.slots === 'number' && Number.isSafeInteger(row.slots) && row.slots > 0 ? [[row.queue, row.slots] as const] : []))
}

function tilesByRole(tiles: readonly BusService[]): Map<string, number> {
  const counted = new Map<string, number>()
  for (const tile of tiles)
    counted.set(tile.role, (counted.get(tile.role) ?? 0) + 1)
  return counted
}

export function slotsOf(bus: BoardBus, db: BusDb, sessions: readonly BusService[]): BusSlot[] {
  const leased = new Map<string, number>()
  for (const task of bus.tasksInStates(db, [LEASED]))
    leased.set(task.queue, (leased.get(task.queue) ?? 0) + 1)
  const capacity = nodeCapacity(bus, db)
  const tiles = tilesByRole(sessions)
  const used = (queue: string): number => Math.max(leased.get(queue) ?? 0, tiles.get(queue) ?? 0)
  return [...new Set([...leased.keys(), ...capacity.keys()])].sort().map(queue => ({ queue, used: used(queue), total: capacity.get(queue) ?? null }))
}

export function latestCardEvents(bus: BoardBus, db: BusDb, perCard: number): Map<number, BusCardEvent[]> {
  const events = new Map<number, BusCardEvent[]>()
  for (const { card, ...event } of bus.newestEventsOfEachCard(db, perCard))
    events.set(card, [...events.get(card) ?? [], event])
  return events
}

function notStarted(cards: readonly BusCard[]): Set<number> {
  return new Set(cards.filter(card => card.stage === 'planned' || card.stage === 'queue').map(card => card.id))
}

export function startHoldFacts(events: BoardEvents, cards: readonly BusCard[]): Pick<BusFacts, 'startHolds'> {
  const planned = notStarted(cards)
  const latest = new Map(events.of(CARD_START_HELD).filter(row => row.legacy === 0).map(row => [row.card_id, text(payloadOf(row.payload).reason)] as const))
  const startHolds = [...latest].flatMap(([card, reason]) => card === null || reason === null || !planned.has(card) ? [] : [{ card, reason }])
  return startHolds.length === 0 ? {} : { startHolds }
}

function laneHeads(events: BoardEvents, cards: readonly BusCard[]): LaneHead[] {
  const planned = notStarted(cards)
  const latest = new Map<string, LaneHead | null>()
  for (const row of events.of(LANE_HELD).filter(each => each.legacy === 0)) {
    const payload = payloadOf(row.payload)
    const [lane, reason] = [text(payload.lane), text(payload.reason)]
    if (lane !== null)
      latest.set(lane, row.card_id === null || reason === null ? null : { lane, card: row.card_id, reason })
  }
  const waits = slotWaits(events)
  const continuing = cards.flatMap(card => card.state === 'running' && waits.has(card.id) ? [{ lane: card.lane ?? '', card: card.id, reason: waits.get(card.id)! }] : [])
  return [...continuing, ...latest.values()].filter((head): head is LaneHead => head !== null && planned.has(head.card)).sort((a, b) => a.lane.localeCompare(b.lane, undefined, { numeric: true }))
}

export function laneHeadFacts(events: BoardEvents, cards: readonly BusCard[]): Pick<BusFacts, 'laneHeads'> {
  const heads = laneHeads(events, cards)
  return heads.length === 0 ? {} : { laneHeads: heads }
}

export function laneAfterFacts(events: BoardEvents, cards: readonly BusCard[]): Pick<BusFacts, 'laneAfter'> {
  const latest = new Map(events.of(LANE_ASSIGNED).filter(row => row.legacy === 0).map(row => [row.card_id, row.payload] as const))
  const laned = cards.filter(card => card.lane !== null && isUnsettled(card))
  const turns = laned.map(card => ({ card: card.id, after: numbers(payloadOf(latest.get(card.id) ?? '').after) ?? [] })).filter(turn => turn.after.length > 0)
  return turns.length === 0 ? {} : { laneAfter: turns }
}
