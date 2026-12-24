import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft, BusEventRow, BusEventsOf, BusEventsWhere, BusInTransaction, BusOpenOwnerWait, BusQueuedTask, BusWaitAsk } from '../bus-contract.js'
import type { CardReads } from '../card-reads.js'
import type { WaitRows } from '../card-wait-rows.js'
import { waitRowsOf } from '../card-wait-rows.js'

type WaitCardReads = Pick<CardReads, 'openWaitsOfCard' | 'closedWaitIds' | 'cardsWithAState' | 'openDecisionWaitsOfCard'>

export interface WaitPort {
  events: BusEventsOf
  cards: (db: DatabaseSync) => WaitCardReads
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  openOwnerWait: BusOpenOwnerWait
  closeOwnerWait: (db: DatabaseSync, ts: string, actor: string, id: string, answer: string, request: number) => boolean
  currentHeadOf: (db: DatabaseSync, pr: number) => string | null
  headPassed: (db: DatabaseSync, pr: number) => string | null
  mergeOfPr: (db: DatabaseSync, pr: number) => number | null
  inTransaction: BusInTransaction
  queueTask: (db: DatabaseSync, ts: string, task: BusQueuedTask) => boolean
}

export interface WaitRepository extends WaitRows, WaitCardReads {
  events: (query?: BusEventsWhere) => BusEventRow[]
  openOwnerWait: (ts: string, actor: string, ask: BusWaitAsk) => string
  closeOwnerWait: (ts: string, actor: string, id: string, answer: string, request: number) => boolean
  clearAlarm: (clearing: BusEventDraft) => boolean
  currentHeadOf: (pr: number) => string | null
  headPassed: (pr: number) => string | null
  mergeOfPr: (pr: number) => number | null
  inTransaction: <T>(work: () => T) => T
  queueTask: (ts: string, task: BusQueuedTask) => boolean
}

export function waitRepositoryOf(db: DatabaseSync, port: WaitPort): WaitRepository {
  return {
    ...waitRowsOf(db),
    openWaitsOfCard: cardId => port.cards(db).openWaitsOfCard(cardId),
    closedWaitIds: () => port.cards(db).closedWaitIds(),
    cardsWithAState: () => port.cards(db).cardsWithAState(),
    openDecisionWaitsOfCard: cardId => port.cards(db).openDecisionWaitsOfCard(cardId),
    events: query => port.events(db, query),
    openOwnerWait: (ts, actor, ask) => port.openOwnerWait(db, ts, actor, ask),
    closeOwnerWait: (ts, actor, id, answer, request) => port.closeOwnerWait(db, ts, actor, id, answer, request),
    clearAlarm: clearing => port.appendEvent(db, clearing),
    currentHeadOf: pr => port.currentHeadOf(db, pr),
    headPassed: pr => port.headPassed(db, pr),
    mergeOfPr: pr => port.mergeOfPr(db, pr),
    inTransaction: work => port.inTransaction(db, work),
    queueTask: (ts, task) => port.queueTask(db, ts, task),
  }
}
