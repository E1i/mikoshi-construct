import type { DatabaseSync } from 'node:sqlite'
import type { CardReads, EitherJournal } from '../card/card-reads.js'
import type { BusContract, BusEventRow, BusInTransaction, BusLease } from '../ports/bus-contract.js'
import type { ClosingRecords, DroppedCardPr, OpenCardPr, RecutRecords, ReopeningRecords, RerunRecords, RoundLimitAsk, VerdictRecords } from '../pr/pull-request-records.js'
import { DROPPED_CARD, QUEUED_CARD } from '../card/card-automaton.js'
import { appendCardEvent, cardBodyText, laid } from '../card/card-bodies.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, PR_CLOSED, PR_OBSERVED } from '../events/events.js'
import { plans } from '../plan/plan-readings.js'
import { openPrsWhere } from '../pr/pr-readings.js'

const MERGE_QUEUE = 'merge'
const AUTHOR_TURNS: readonly string[] = [CARD_STARTED, CARD_ANSWERED]
const OPEN_PRS_WITH_A_CARD = openPrsWhere('pr, card_id', 'card_id IS NOT NULL')

export interface PullRequestEventsQuery {
  card?: number
  head?: string
  keys?: readonly string[]
  legacy?: EitherJournal
  limit?: number
  pr?: number
  types?: readonly string[]
}

export interface PullRequestRecordsPort extends Pick<BusContract, 'appendEvent'> {
  EITHER_JOURNAL: EitherJournal
  cardsOf: (db: DatabaseSync) => Pick<CardReads, 'cardStatesAmong' | 'stateEventsAmong'>
  closedKey: (pr: number, reopening: number | null) => string
  events: (db: DatabaseSync, query?: PullRequestEventsQuery) => BusEventRow[]
  leasedOn: (db: DatabaseSync, queue: typeof MERGE_QUEUE, pr: number) => boolean
  reopeningOf: (db: DatabaseSync) => (pr: number) => number | null
}

export interface RecutPort extends BusContract, Omit<PullRequestRecordsPort, 'cardsOf' | 'events'> {
  cardsOf: (db: DatabaseSync) => Pick<CardReads, 'cardStatesAmong' | 'dependentsInStateOf' | 'stateEventsAmong'>
  events: BusContract['events'] & PullRequestRecordsPort['events']
  inTransaction: BusInTransaction
  latestPrInTheBus: (db: DatabaseSync) => number
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: RoundLimitAsk) => string
}

export interface VerdictPort<Q extends string> {
  EITHER_JOURNAL: EitherJournal
  assertHeld: (db: DatabaseSync, lease: BusLease<Q>) => void
  events: (db: DatabaseSync, query: { card: number, legacy: EitherJournal }) => BusEventRow[]
}

export type PullRequestPort<Q extends string> = RecutPort & VerdictPort<Q>

export interface PullRequestRecords extends ClosingRecords, ReopeningRecords, RerunRecords {
  openPrsWithACard: () => OpenCardPr[]
}

export interface PullRequestRepository<Q extends string = string> extends PullRequestRecords, RecutRecords, VerdictRecords<Q> {}

function openPrsWithACard(db: DatabaseSync): OpenCardPr[] {
  return (db.prepare(OPEN_PRS_WITH_A_CARD).all() as { pr: number, card_id: number }[]).map(row => ({ pr: Number(row.pr), cardId: Number(row.card_id) }))
}

function openPrsOfDroppedCards(db: DatabaseSync, port: PullRequestRecordsPort): DroppedCardPr[] {
  const open = openPrsWithACard(db)
  const drops = port.cardsOf(db).stateEventsAmong(DROPPED_CARD, [...new Set(open.map(row => row.cardId))])
  return open.flatMap((row) => {
    const dropped = drops.get(row.cardId)
    return dropped === undefined || port.events(db, { pr: row.pr, types: [PR_CLOSED], legacy: port.EITHER_JOURNAL, limit: 1 }).length > 0 ? [] : [{ ...row, dropped }]
  })
}

function sessionsIn(payload: Record<string, unknown>): string[] {
  const listed = Array.isArray(payload.sessions) ? payload.sessions.map(each => (each as { id?: unknown } | null)?.id) : []
  return [payload.session, ...listed].filter((each): each is string => typeof each === 'string' && each !== '')
}

function authorSessions<Q extends string>(db: DatabaseSync, port: VerdictPort<Q>, cardId: number): Set<string> {
  const rows = port.events(db, { card: cardId, legacy: port.EITHER_JOURNAL }).filter(row => row.legacy || AUTHOR_TURNS.includes(row.type))
  const sessions = new Set<string>()
  for (const row of rows) {
    try {
      const payload = JSON.parse(String(row.payload)) as unknown
      if (payload !== null && typeof payload === 'object')
        sessionsIn(payload as Record<string, unknown>).forEach(session => sessions.add(session))
    }
    catch {}
  }
  return sessions
}

export function pullRequestRecordsOf(db: DatabaseSync, port: PullRequestRecordsPort): PullRequestRecords {
  return {
    append: event => port.appendEvent(db, event),
    openPrsWithACard: () => openPrsWithACard(db),
    openPrsOfDroppedCards: () => openPrsOfDroppedCards(db, port),
    mergeLeased: pr => port.leasedOn(db, MERGE_QUEUE, pr),
    anyRecorded: keys => port.events(db, { keys, legacy: port.EITHER_JOURNAL, limit: 1 }).length > 0,
    closedKey: pr => port.closedKey(pr, port.reopeningOf(db)(pr)),
    cardStateOf: cardId => port.cardsOf(db).cardStatesAmong([cardId]).get(cardId) ?? null,
    headObservedAt: (pr, head) => port.events(db, { types: [PR_OBSERVED], pr, head, limit: 1 })[0]?.ts ?? null,
    recordedAt: key => port.events(db, { keys: [key], limit: 1 })[0]?.ts ?? null,
  }
}

export function recutRecordsOf(db: DatabaseSync, port: RecutPort): PullRequestRecords & RecutRecords {
  return {
    ...pullRequestRecordsOf(db, port),
    inTransaction: work => port.inTransaction(db, work),
    admittedText: cardId => cardBodyText(db, cardId),
    isAdmittedText: (cardId, textSha) => port.events(db, { card: cardId, types: [CARD_ADMITTED] }).some(admitted => admitted.data?.textSha === textSha),
    queuedDependentsOf: cardId => port.cardsOf(db).dependentsInStateOf(cardId, QUEUED_CARD),
    latestPrInTheBus: () => port.latestPrInTheBus(db),
    planOfCard: cardId => plans.ofCard(db, cardId),
    appendCardEvent: (actor, event) => appendCardEvent(port, db, actor, laid(db, event)),
    openOwnerWait: (closedWaits, ts, actor, ask) => port.openOwnerWait(db, closedWaits, ts, actor, { ...ask, lift: ask.lift }),
  }
}

export function verdictRecordsOf<Q extends string>(db: DatabaseSync, port: VerdictPort<Q>): VerdictRecords<Q> {
  return {
    assertHeld: lease => port.assertHeld(db, lease),
    authorSessions: cardId => authorSessions(db, port, cardId),
  }
}

export function pullRequestRepositoryOf<Q extends string>(db: DatabaseSync, port: PullRequestPort<Q>): PullRequestRepository<Q> {
  return { ...recutRecordsOf(db, port), ...verdictRecordsOf(db, port) }
}
