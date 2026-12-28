import type { DatabaseSync } from 'node:sqlite'
import type { CardBodyReads } from '../card/card-body-reads.js'
import type { HoldReads } from '../card/card-hold.js'
import type { ByCard, CardReads } from '../card/card-reads.js'
import type { EventType } from '../events/events.js'
import type { PlanCardReads } from '../plan/plan-readings.js'
import type { BusEventRow, BusEventsWhere, BusSlice } from '../ports/bus-contract.js'
import type { CheckCatalogReads } from '../quality/check-catalog-tables.js'
import type { CardWitnessPort, CardWitnessReads } from './card-body-repository.js'
import type { CardChainPort, CardChainReads } from './pull-request-observation-repository.js'
import type { RoundReadPort, RoundReads } from './round-repository.js'
import type { OverheadReads } from './window-board-repository.js'
import type { HeldCardReads, LatestStart, WindowPullRequests } from './window-watch-repository.js'
import { cardBodyReadsOf } from '../card/card-body-reads.js'
import { EITHER_JOURNAL } from '../ports/bus-contract.js'
import { headOf, open, ofCard as prsOfCard } from '../pr/pr-readings.js'
import { checkCatalogReadsOf } from '../quality/check-catalog-tables.js'
import { cardWitnessReadsOf } from './card-body-repository.js'
import { cardChainReadsOf } from './pull-request-observation-repository.js'
import { roundReadsOf } from './round-repository.js'
import { overheadReadsOf, planCardReadsOf } from './window-board-repository.js'
import { cardHoldsOf, windowPullRequestsOf } from './window-watch-repository.js'

const BY_CARD: ByCard = 'card_id'
const PASS = 'pass'

export type BoardSlice = Pick<BusSlice, 'id' | 'ts' | 'card' | 'fields'>

export interface BoardSliceWhere {
  card?: number
  from?: number
}

export type BoardEvents = (query: BusEventsWhere) => BusEventRow[]

export interface BoardCursor {
  lastEventId: () => number
  eventsSince: (since: number, limit: number) => readonly Pick<BusEventRow, 'type' | 'card_id' | 'pr'>[]
  serviceEvents: ReadonlySet<string>
}

export interface OpenPass {
  pr: number
  head: string
}

export interface LastCardEvent {
  id: number
  cardId: number
  type: string
  ts: string
}

export interface BoardRepository extends WindowPullRequests {
  cards: () => CardReads
  bodies: () => CardBodyReads
  witnesses: () => CardWitnessReads
  chains: () => CardChainReads
  catalog: () => CheckCatalogReads
  rounds: () => RoundReads
  planCards: () => PlanCardReads
  overhead: () => OverheadReads<BoardEvents>
  holds: () => HoldReads
  cursor: () => BoardCursor
  events: BoardEvents
  slices: (where: BoardSliceWhere, type: EventType, fields: readonly string[], take: 'all' | 'last') => BoardSlice[]
  headOf: (pr: number) => string | null
  pullRequestsOfCard: (card: number) => number[]
  openPasses: () => OpenPass[]
  lastEventsOfCardsIn: (states: readonly string[]) => LastCardEvent[]
}

export interface BoardReadPort {
  busReads: (db: DatabaseSync) => { events: BoardEvents, lastPer: (key: ByCard, query: BusEventsWhere) => BusEventRow[] }
  cardReads: (db: DatabaseSync) => CardReads
  latest: LatestStart
}

export interface BoardRepositoryPort<Views extends object> {
  board: BoardReadPort
  heldCardReads: HeldCardReads
  chain: CardChainPort & CardWitnessPort
  rounds: RoundReadPort
  slices: (db: DatabaseSync, where: BoardSliceWhere, type: EventType, fields: readonly string[], take: 'all' | 'last') => BoardSlice[]
  cursorReads: (db: DatabaseSync) => BoardCursor
  views: (db: DatabaseSync) => Views
}

export interface BoardRepositoryBus<Views extends object> extends BoardRepositoryPort<Views> {
  openReadOnly: (busPath: string) => DatabaseSync
}

function openPasses(db: DatabaseSync): OpenPass[] {
  return open(db).flatMap(({ pr, head, verdict_on_head: verdict }) => verdict === PASS && head !== null ? [{ pr, head }] : [])
}

function lastEventsOfCardsIn(db: DatabaseSync, port: BoardReadPort, states: readonly string[]): LastCardEvent[] {
  const inStates = port.cardReads(db).stateEventsOfCardsIn(states)
  if (inStates.size === 0)
    return []
  return port.busReads(db).lastPer(BY_CARD, { since: Math.min(...inStates.values()) - 1, withCard: true, legacy: EITHER_JOURNAL }).flatMap(({ id, card_id: cardId, type, ts }) => cardId !== null && inStates.has(cardId) ? [{ id, cardId, type, ts }] : []).sort((a, b) => a.id - b.id)
}

export function boardRepositoryOf<Views extends object>(db: DatabaseSync, port: BoardRepositoryPort<Views>): BoardRepository & Views {
  const { board } = port
  return {
    ...windowPullRequestsOf(db, board.latest),
    cards: () => board.cardReads(db),
    bodies: () => cardBodyReadsOf(db),
    witnesses: () => cardWitnessReadsOf(db, port.chain),
    chains: () => cardChainReadsOf(db, port.chain),
    catalog: () => checkCatalogReadsOf(db),
    rounds: () => roundReadsOf(db, port.rounds),
    planCards: () => planCardReadsOf(db, board),
    overhead: () => overheadReadsOf(db, board),
    holds: () => cardHoldsOf(db, port.heldCardReads),
    cursor: () => port.cursorReads(db),
    events: query => board.busReads(db).events(query),
    slices: (where, type, fields, take) => port.slices(db, where, type, fields, take),
    headOf: pr => headOf(db, pr),
    pullRequestsOfCard: card => prsOfCard(db, card).map(row => row.pr),
    openPasses: () => openPasses(db),
    lastEventsOfCardsIn: states => lastEventsOfCardsIn(db, board, states),
    ...port.views(db),
  }
}

export function openBoardRepository<Views extends object>(bus: BoardRepositoryBus<Views>, busPath: string): BoardRepository & Views & { close: () => void } {
  const db = bus.openReadOnly(busPath)
  return { ...boardRepositoryOf(db, bus), close: () => db.close() }
}
