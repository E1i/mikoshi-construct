import type { DatabaseSync } from 'node:sqlite'
import type { HoldReads } from '../card/card-hold.js'
import type { CardEventReads } from '../card/card-reads.js'
import type { BusEventRow, BusEventsWhere } from '../ports/bus-contract.js'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { RUNNING_CARD } from '../card/card-automaton.js'
import { pathsOutsideTheBody } from '../card/card-bodies.js'
import { cardBodyLanes, cardReadsOf, cardsWithTheirLines } from '../card/card-reads.js'
import { CARD_STARTED, WINDOW_HEARTBEAT } from '../events/events.js'
import { EITHER_JOURNAL } from '../ports/bus-contract.js'
import { open, ofCard as prsOfCard } from '../pr/pr-readings.js'

export interface RecordedStart {
  actor: string | null
  data: Readonly<Record<string, unknown>> | null
}

export interface OpenPullRequest {
  pr: number
  cardId: number
  head: string | null
  ci: string | null
  cardState: string | null
  priority: string | null
  started: RecordedStart | null
}

export interface WindowPullRequests {
  openPullRequests: () => OpenPullRequest[]
}

export interface WindowTurn {
  ownCardWithoutPr: () => number | null
  lastBeat: (session: string) => string | null
}

export interface WindowWatchRepository extends WindowPullRequests, HoldReads, WindowTurn {
  startOf: (cardId: number) => RecordedStart | null
  lastActivityOfCardsIn: (states: readonly string[]) => BusEventRow[]
  pullRequestStatesOf: (cardId: number) => (string | null)[]
}

export type LatestStart = (db: DatabaseSync, query: { card: number, types: readonly string[] }) => RecordedStart | null

export type HeldCardReads = (db: DatabaseSync) => CardEventReads & Pick<HoldReads, 'events' | 'tasksOfCard' | 'tasksOfQueue'>

export interface WindowTurnPort<Projection extends string> {
  OWNER_WAITS: Projection
  CARDS: Projection
  busCardReads: (db: DatabaseSync) => CardEventReads
  readCurrent: <T>(db: DatabaseSync, projections: readonly Projection[], read: () => T) => { stale: null, rows: T } | { stale: object }
  events: (db: DatabaseSync, query: { types: readonly string[], mentions: string, valid: boolean, newestFirst: boolean }) => readonly Pick<BusEventRow, 'ts' | 'data'>[]
}

export interface WindowTurnBus<Projection extends string> extends WindowTurnPort<Projection> {
  openBus: (busPath: string) => DatabaseSync
}

export interface WindowWatchPort<Projection extends string> extends WindowTurnPort<Projection> {
  BY_CARD: 'card_id'
  busCardReads: HeldCardReads
  latest: LatestStart
  lastPer: (db: DatabaseSync, key: 'card_id', query: BusEventsWhere) => BusEventRow[]
}

export type OpenWindowTurn = (busPath: string) => WindowTurn & { close: () => void }

function startOf(db: DatabaseSync, latest: LatestStart, cardId: number): RecordedStart | null {
  return latest(db, { card: cardId, types: [CARD_STARTED] })
}

function openPullRequests(db: DatabaseSync, latest: LatestStart): OpenPullRequest[] {
  const states = new Map(cardsWithTheirLines(db).map(card => [card.id, card.state] as const))
  const priorities = new Map(cardBodyLanes(db).map(body => [body.card_id, body.priority] as const))
  return open(db).flatMap(({ pr, card_id: cardId, head, ci }) => cardId === null
    ? []
    : [{ pr, cardId, head, ci, cardState: states.get(cardId) ?? null, priority: priorities.get(cardId) ?? null, started: startOf(db, latest, cardId) }])
}

function ownCardWithoutPr<Projection extends string>(db: DatabaseSync, port: WindowTurnPort<Projection>): number | null {
  const reads = cardReadsOf(db, port.busCardReads(db))
  const reading = port.readCurrent(db, [port.OWNER_WAITS, port.CARDS], () => ({
    waits: reads.openOwnerWaits(),
    cards: reads.cardsOfWho(WINDOW_WHO).filter(card => card.state === RUNNING_CARD && card.pr === null),
  }))
  if (reading.stale !== null)
    return null
  const waiting = new Set(reading.rows.waits.map(wait => wait.card))
  return reading.rows.cards.find(card => !waiting.has(card.id))?.id ?? null
}

function lastBeatOf<Projection extends string>(db: DatabaseSync, port: WindowTurnPort<Projection>, session: string): string | null {
  const beats = port.events(db, { types: [WINDOW_HEARTBEAT], mentions: session, valid: true, newestFirst: true })
  return beats.find(beat => beat.data?.session === session)?.ts ?? null
}

function lastActivityOfCardsIn<Projection extends string>(db: DatabaseSync, port: WindowWatchPort<Projection>, states: readonly string[]): BusEventRow[] {
  const inStates = cardReadsOf(db, port.busCardReads(db)).stateEventsOfCardsIn(states)
  if (inStates.size === 0)
    return []
  return port.lastPer(db, port.BY_CARD, { since: Math.min(...inStates.values()) - 1, withCard: true, legacy: EITHER_JOURNAL }).filter(row => inStates.has(row.card_id!))
}

export function windowPullRequestsOf(db: DatabaseSync, latest: LatestStart): WindowPullRequests {
  return { openPullRequests: () => openPullRequests(db, latest) }
}

export function cardHoldsOf(db: DatabaseSync, busCardReads: HeldCardReads): HoldReads {
  const reads = busCardReads(db)
  const { events, tasksOfCard, tasksOfQueue } = reads
  return { events, tasksOfCard, tasksOfQueue, closedWaitsOfCard: cardReadsOf(db, reads).closedWaitsOfCard, pathsOutsideTheBody: (cardId, named) => pathsOutsideTheBody(db, cardId, named) }
}

export function windowTurnOf<Projection extends string>(db: DatabaseSync, port: WindowTurnPort<Projection>): WindowTurn {
  return {
    ownCardWithoutPr: () => ownCardWithoutPr(db, port),
    lastBeat: session => lastBeatOf(db, port, session),
  }
}

export function windowTurnAt<Projection extends string>(bus: WindowTurnBus<Projection>): OpenWindowTurn {
  return (busPath) => {
    const db = bus.openBus(busPath)
    return { ...windowTurnOf(db, bus), close: () => db.close() }
  }
}

export function windowWatchRepositoryOf<Projection extends string>(db: DatabaseSync, port: WindowWatchPort<Projection>): WindowWatchRepository {
  return {
    ...windowPullRequestsOf(db, port.latest),
    ...cardHoldsOf(db, port.busCardReads),
    ...windowTurnOf(db, port),
    startOf: cardId => startOf(db, port.latest, cardId),
    lastActivityOfCardsIn: states => lastActivityOfCardsIn(db, port, states),
    pullRequestStatesOf: cardId => prsOfCard(db, cardId).map(row => row.state),
  }
}
