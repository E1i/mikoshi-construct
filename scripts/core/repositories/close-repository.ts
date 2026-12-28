import type { DatabaseSync } from 'node:sqlite'
import type { CardEventReads } from '../card/card-reads.js'
import type { BusAfterFailure, BusCardTransitions, BusCloseContract, BusEventDraft, BusEventRow, BusFailure, BusLease, BusQueueName } from '../ports/bus-contract.js'
import { BACKFILL_SOURCE, isBackfill } from '../card/backfill-source.js'
import { endsSinceTheLastRevive, STOPPED_CARD } from '../card/card-automaton.js'
import { cardReadsOf } from '../card/card-reads.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_VERIFIED, REVIEW_RECORDED, SESSION_HEARTBEAT } from '../events/events.js'
import { EITHER_JOURNAL } from '../ports/bus-contract.js'
import { ofPr, ofCard as prsOfCard } from '../pr/pr-readings.js'

type CloseLease = BusLease<BusQueueName>

export type CloseBus = BusCloseContract & {
  cardJournal: (db: DatabaseSync) => CardEventReads
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: CloseLease, reason: string) => void
}

export interface ProbeClosing {
  verification: string | null
  report: string
}

export interface WorkOnTheCard {
  heartbeats: Record<string, unknown>[]
  reviews: number
  started: string | null
}

export interface CloseRepository extends Pick<CloseBus, 'treeLeft' | 'cardTreeRoots' | 'isStaleLease'> {
  probesToClose: () => number[]
  probeClosingOf: (cardId: number) => ProbeClosing
  closedProbeReports: () => Map<number, string>
  cardClosed: (cardId: number) => boolean
  closedSinceTheLastRevive: (cardId: number) => boolean
  cardStateOf: (cardId: number) => string | null
  treeMayBeReused: (cardId: number) => boolean
  treeLeasedAt: (cardId: number, now: string) => boolean
  sessionBeatSince: (session: string, since: string) => boolean
  mergeCommitOf: (pr: number) => string | null
  workOn: (cardId: number) => WorkOnTheCard
  verifiedRows: () => BusEventRow[]
  latestAdmittedWithACard: (cardId: number) => BusEventRow | undefined
  startedRows: () => BusEventRow[]
  legacyHistory: () => Record<string, unknown>[]
  pullRequestOfCard: (cardId: number) => number | null
  cardOfPullRequest: (pr: number) => number | null
  assertHeld: (lease: CloseLease) => void
  complete: (cards: BusCardTransitions, ts: string, lease: CloseLease, outcome: BusEventDraft[], stillDue: () => void) => void
  fail: (cards: BusCardTransitions, ts: string, lease: CloseLease, failure: BusFailure, silentMs: number, context: BusEventDraft[]) => BusAfterFailure
  release: (cards: BusCardTransitions, ts: string, lease: CloseLease, reason: string) => void
  append: (event: BusEventDraft) => void
}

export interface CloseBusFile {
  read: <T>(absent: T, read: (closes: CloseRepository) => T) => T
  append: (event: BusEventDraft) => void
  ghostLines: () => Record<string, unknown>[]
}

type EventsOnTheBus = (query: Parameters<CloseBus['eventsOf']>[1]) => BusEventRow[]

function idsPerCard(rows: readonly BusEventRow[]): Map<number | null, number[]> {
  const ids = new Map<number | null, number[]>()
  for (const row of rows)
    ids.set(row.card_id, [...ids.get(row.card_id) ?? [], row.id])
  return ids
}

function reportsAReport(row: BusEventRow): boolean {
  return row.data !== null && row.data.report !== undefined && row.data.report !== null
}

function probeClosings(events: EventsOnTheBus): BusEventRow[] {
  const closed = idsPerCard(events({ types: [CARD_CLOSED], withCard: true, legacy: EITHER_JOURNAL }))
  const admissions = events({ types: [CARD_ADMITTED], withCard: true })
  const admitted = idsPerCard(admissions.filter(row => row.data?.source !== BACKFILL_SOURCE))
  const reported = events({ types: [CARD_VERIFIED], pr: null, withCard: true }).filter(reportsAReport)
  return endsSinceTheLastRevive(reported, admissions).filter((verified) => {
    const readmitted = Math.max(0, ...(admitted.get(verified.card_id) ?? []).filter(id => id < verified.id))
    return !(closed.get(verified.card_id) ?? []).some(id => id > readmitted)
  })
}

function probeClosingOf(events: EventsOnTheBus, cardId: number): ProbeClosing {
  const payload = probeClosings(events).filter(each => each.card_id === cardId).at(-1)?.data ?? {}
  return { verification: typeof payload.verification === 'string' ? payload.verification : null, report: typeof payload.report === 'string' ? payload.report : '' }
}

function closedProbeReports(events: EventsOnTheBus): Map<number, string> {
  const reports = new Map<number, string>()
  const closes = events({ types: [CARD_CLOSED], withCard: true })
  for (const row of endsSinceTheLastRevive(closes, events({ types: [CARD_ADMITTED], withCard: true }))) {
    const report = row.data?.report
    if (typeof report === 'string' && report !== '' && row.card_id !== null)
      reports.set(row.card_id, report)
  }
  return reports
}

function closedSinceTheLastRevive(events: EventsOnTheBus, cardId: number): boolean {
  const closes = events({ types: [CARD_CLOSED], card: cardId, legacy: EITHER_JOURNAL })
  return endsSinceTheLastRevive(closes, events({ types: [CARD_ADMITTED], card: cardId })).length > 0
}

function workOn(events: EventsOnTheBus, cardId: number): WorkOnTheCard {
  return {
    heartbeats: events({ types: [SESSION_HEARTBEAT], card: cardId }).map(row => row.data ?? {}),
    reviews: events({ types: [REVIEW_RECORDED], card: cardId }).length,
    started: events({ types: [CARD_STARTED], card: cardId, limit: 1 })[0]?.ts ?? null,
  }
}

export function closeRepositoryOf(db: DatabaseSync, port: CloseBus): CloseRepository {
  const events: EventsOnTheBus = query => port.eventsOf(db, query)
  const cardStateOf = (cardId: number): string | null => cardReadsOf(db, port.cardJournal(db)).cardStatesAmong([cardId]).get(cardId) ?? null
  return {
    treeLeft: port.treeLeft,
    cardTreeRoots: port.cardTreeRoots,
    isStaleLease: port.isStaleLease,
    probesToClose: () => [...new Set(probeClosings(events).map(row => row.card_id!))],
    probeClosingOf: cardId => probeClosingOf(events, cardId),
    closedProbeReports: () => closedProbeReports(events),
    cardClosed: cardId => events({ types: [CARD_CLOSED], card: cardId, legacy: EITHER_JOURNAL, newestFirst: true, limit: 1 }).length > 0,
    closedSinceTheLastRevive: cardId => closedSinceTheLastRevive(events, cardId),
    cardStateOf,
    treeMayBeReused: cardId => cardStateOf(cardId) !== STOPPED_CARD,
    treeLeasedAt: (cardId, now) => port.leasedTasksOfCard(db, cardId).some(task => task.lease_until !== null && task.lease_until > now),
    sessionBeatSince: (session, since) => events({ types: [SESSION_HEARTBEAT], actorPrefix: `worker:session:${session}`, from: since, limit: 1 }).length > 0,
    mergeCommitOf: pr => port.mergeCommitOf(db, pr),
    workOn: cardId => workOn(events, cardId),
    verifiedRows: () => events({ types: [CARD_VERIFIED], withCard: true }),
    latestAdmittedWithACard: cardId => events({ types: [CARD_ADMITTED], card: cardId, valid: true, newestFirst: true })
      .find(row => row.data !== null && !isBackfill(row.data) && typeof row.data.card === 'string'),
    startedRows: () => events({ types: [CARD_STARTED] }),
    legacyHistory: () => port.legacyHistory(db),
    pullRequestOfCard: cardId => prsOfCard(db, cardId).at(-1)?.pr ?? null,
    cardOfPullRequest: pr => ofPr(db, pr)?.card_id ?? null,
    assertHeld: lease => port.assertHeld(db, lease),
    complete: (cards, ts, lease, outcome, stillDue) => port.completeTask(db, cards, ts, lease, outcome, () => stillDue()),
    fail: (cards, ts, lease, failure, silentMs, context) => port.failTask(db, cards, ts, lease, failure, silentMs, context),
    release: (cards, ts, lease, reason) => port.releaseTask(db, cards, ts, lease, reason),
    append: event => void port.appendEvent(db, event),
  }
}

export function closeBusFileOf(port: CloseBus, busPath: string): CloseBusFile {
  return {
    read: (absent, read) => port.readOnlyPortAt(busPath)(absent, db => read(closeRepositoryOf(db, port))),
    append: (event) => {
      const db = port.open(busPath)
      try {
        port.appendEvent(db, event)
      }
      finally {
        db.close()
      }
    },
    ghostLines: () => port.ghostLines(busPath),
  }
}
