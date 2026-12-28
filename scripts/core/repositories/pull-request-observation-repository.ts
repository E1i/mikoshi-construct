import type { DatabaseSync } from 'node:sqlite'
import type { BusContract, BusEventDraft, BusEventRow, BusInTransaction, BusStoredEvent } from '../ports/bus-contract.js'
import { admittedCardRow } from '../card/card-bodies.js'
import { CARD_VERIFIED, PR_CLOSED, REVIEW_RECORDED } from '../events/events.js'

const MERGED_FLAGS: readonly unknown[] = [true, 1]

export interface PreviousObservation {
  id: number
  dedupeKey: string
  payload: string
  event?: BusStoredEvent
}

export interface AdmittedText {
  admission: number
  text: string
}

export interface CardChainReads {
  admittedText: (card: number) => AdmittedText | null
  versionsFrom: (admission: number) => number[]
  mergesOf: (card: number, prs: readonly number[]) => number[]
  lastVerdict: (card: number) => { event: number, verdict: unknown } | null
  lastVerification: (card: number) => number | null
}

export interface PullRequestWatch {
  knownOpenPrs: () => number[]
  lastObservation: (pr: number) => PreviousObservation | null
  lastMainSha: () => string | null
  unreleasedMainShas: () => string[]
  reopeningOf: (pr: number) => number | null
  append: (event: BusEventDraft) => boolean
  appendSnapshot: (observed: () => readonly BusEventDraft[], pulseOf: (written: number) => BusEventDraft) => number
}

export interface PullRequestObservationRepository extends PullRequestWatch, CardChainReads {}

export interface CardChainPort extends Pick<BusContract, 'byId' | 'latest' | 'ofCard'> {
  ofPr: (db: DatabaseSync, pr: number, query: { types: readonly string[] }) => BusEventRow[]
}

export interface PullRequestObservationPort extends CardChainPort {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  inTransaction: BusInTransaction
  knownOpenPrs: (db: DatabaseSync) => number[]
  lastObservation: (db: DatabaseSync, pr: number) => PreviousObservation | null
  lastMainSha: (db: DatabaseSync) => string | null
  unreleasedMainShas: (db: DatabaseSync) => string[]
  reopeningOf: (db: DatabaseSync) => (pr: number) => number | null
}

function admittedText(db: DatabaseSync, card: number): AdmittedText | null {
  const body = admittedCardRow(db, card)
  return body === null ? null : { admission: body.admission_event_id, text: body.text }
}

function versionsFrom(db: DatabaseSync, port: CardChainPort, latestAdmission: number): number[] {
  const versions: number[] = []
  let current: number | null = latestAdmission
  while (current !== null && !versions.includes(current)) {
    versions.push(current)
    const previous: unknown = port.byId(db, current)?.data?.prevAdmissionId
    current = typeof previous === 'number' ? previous : null
  }
  return versions
}

function mergesOf(db: DatabaseSync, port: CardChainPort, card: number, prs: readonly number[]): number[] {
  const closings = [...port.ofCard(db, card, { types: [PR_CLOSED] }), ...prs.flatMap(pr => port.ofPr(db, pr, { types: [PR_CLOSED] }))]
  return closings.filter(event => MERGED_FLAGS.includes(event.data?.merged)).map(event => event.id)
}

function lastVerdict(db: DatabaseSync, port: CardChainPort, card: number): { event: number, verdict: unknown } | null {
  const review = port.latest(db, { types: [REVIEW_RECORDED], card })
  return review === null ? null : { event: review.id, verdict: review.data?.verdict }
}

function appendSnapshot(db: DatabaseSync, port: PullRequestObservationPort, observed: () => readonly BusEventDraft[], pulseOf: (written: number) => BusEventDraft): number {
  return port.inTransaction(db, () => {
    const written = observed().filter(event => port.appendEvent(db, event)).length
    port.appendEvent(db, pulseOf(written))
    return written
  })
}

export function cardChainReadsOf(db: DatabaseSync, port: CardChainPort): CardChainReads {
  return {
    admittedText: card => admittedText(db, card),
    versionsFrom: admission => versionsFrom(db, port, admission),
    mergesOf: (card, prs) => mergesOf(db, port, card, prs),
    lastVerdict: card => lastVerdict(db, port, card),
    lastVerification: card => port.latest(db, { types: [CARD_VERIFIED], card })?.id ?? null,
  }
}

export function pullRequestObservationRepositoryOf(db: DatabaseSync, port: PullRequestObservationPort): PullRequestObservationRepository {
  return {
    ...cardChainReadsOf(db, port),
    knownOpenPrs: () => port.knownOpenPrs(db),
    lastObservation: pr => port.lastObservation(db, pr),
    lastMainSha: () => port.lastMainSha(db),
    unreleasedMainShas: () => port.unreleasedMainShas(db),
    reopeningOf: pr => port.reopeningOf(db)(pr),
    append: event => port.appendEvent(db, event),
    appendSnapshot: (observed, pulseOf) => appendSnapshot(db, port, observed, pulseOf),
  }
}
