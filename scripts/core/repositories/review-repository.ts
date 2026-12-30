import type { DatabaseSync } from 'node:sqlite'
import type { CardEvent } from '../../../src/card/grammar.js'
import type { EitherJournal } from '../card/card-reads.js'
import type { EventType, PayloadKey } from '../events/events.js'
import type { BusAfterFailure, BusCardTransitions, BusContract, BusDelay, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusIdentityReader, BusInTransaction, BusLease, BusQueueName, BusTaskContract } from '../ports/bus-contract.js'
import type { RoundLimitAsk } from '../pr/pull-request-records.js'
import { existsSync } from 'node:fs'
import { textSha } from '../../../src/card/text-sha.js'
import { appendCardEvent, cardBodyText, laid } from '../card/card-bodies.js'
import { closedWaitIds } from '../card/card-reads.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_FELL, CARD_STARTED, CARD_STOPPED, MERGE_DONE, PR_OPENED, REVIEW_RECORDED, ROUND_EXTENDED, SCOPE_WIDENED, SESSION_HEARTBEAT, WITNESS_RECORDED } from '../events/events.js'

const REVIEW_QUEUE = 'review'
const ANY_CARD = 'any'
const WITNESS_GREEN = 'green'
const EITHER_JOURNAL: EitherJournal = 'either'
const LEFT_THE_QUEUE = [CARD_STARTED, CARD_CONTINUED, CARD_ANSWERED, PR_OPENED, CARD_STOPPED, CARD_FELL, CARD_DROPPED, CARD_CLOSED, MERGE_DONE] as const

export type ReviewLease = BusLease<BusQueueName>

export interface ReviewEventsQuery extends Omit<BusEventsQuery, 'legacy'> {
  head?: string
  keyPrefix?: string
  task?: string
  valid?: boolean
  legacy?: boolean | EitherJournal
}

export interface ReviewSliceRow<K extends string> {
  id: number
  card: number | null
  head: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface ReviewSlices {
  where: (filter: { card?: number | typeof ANY_CARD, actor?: string }) => ReviewSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'last') => ReviewSliceRow<K>[]
}

export interface ReviewSliceBus {
  slicesOf: (db: DatabaseSync) => ReviewSlices
}

export interface ReviewKeyInput {
  prBody: string
  cardBody: string | null
}

export interface ReviewRound {
  head: string | null
  verdict: unknown
  card_body: unknown
}

export interface ReviewDecision {
  decisionId: number
  text: string
  cards: readonly number[]
}

export interface UnstartedCard {
  card: number
  bodySha: string | null
}

export interface FiledBy {
  actor: string
  source: string
  parent: number
}

interface ReviewQueueRow {
  task_key: string
  card_id: number
  state: string
  lease_gen: number
}

export interface ReviewRules {
  changesRoundsOf: (db: DatabaseSync, pr: number, next?: ReviewRound) => number
  bodiesOwnerAmendedFor: (db: DatabaseSync, pr: number) => ReadonlySet<string>
  decisionsShardActive: (db: DatabaseSync, now: Date) => boolean
  decisionsInForceAt: (db: DatabaseSync, now: Date) => readonly ReviewDecision[]
}

export interface ReviewSourceBus extends BusContract, ReviewSliceBus {
  LEASED: string
  TREE_LEFT: string
  events: (db: DatabaseSync, query?: ReviewEventsQuery) => BusEventRow[]
  inTransaction: BusInTransaction
  reviewInputOfKey: (key: string) => ReviewKeyInput | undefined
  reviewsOfPr: (db: DatabaseSync, pr: number) => readonly ReviewRound[]
  reviewRounds: number
  tasksOfQueue: (db: DatabaseSync, queue: typeof REVIEW_QUEUE) => readonly ReviewQueueRow[]
}

export interface ReviewReadPort extends ReviewSourceBus {
  rules: ReviewRules
}

export interface ReviewTaskBus extends Pick<BusTaskContract<BusQueueName, never>, 'completeTask' | 'delayTask' | 'failTask' | 'releaseTask' | 'isStaleLease'> {
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: RoundLimitAsk) => string
  supersedeLease: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: ReviewLease, context: BusEventDraft[]) => 'superseded'
}

export interface ReviewPort extends ReviewReadPort, ReviewTaskBus {
  cards: BusCardTransitions
}

export interface ReviewSourceReadings {
  treeLeft: string
  reviewRounds: number
  append: (event: BusEventDraft) => boolean
  appendCardEvent: (actor: string, event: CardEvent) => boolean
  inTransaction: <T>(work: () => T) => T
  inputOfKey: (key: string) => ReviewKeyInput | undefined
  verdictsOn: (pr: number, query?: { head?: string, newestFirst?: boolean }) => BusEventRow[]
  roundsOf: (pr: number) => readonly ReviewRound[]
  roundExtendedOn: (cardId: number) => boolean
  bodyOf: (cardId: number) => string | null
  bodyOfKey: (lease: Pick<BusLease, 'taskKey' | 'cardId'>, held: string | null) => string | null
  latestAdmissionWithBody: (cardId: number) => number | null
  widenedOnTheLatestAdmission: (cardId: number) => string[]
  witnessGreenOnHead: (lease: Pick<BusLease, 'taskKey' | 'cardId' | 'head'>) => boolean
  unstartedCardsFiledBy: (filed: FiledBy) => UnstartedCard[]
  alarmsKeyed: (keyPrefix: string) => BusEventRow[]
  alarmsCleared: () => BusEventRow[]
  sessionsUnderLiveLeases: () => Set<string>
}

export interface ReviewReadings extends ReviewSourceReadings {
  changesRoundsOf: (pr: number, next?: ReviewRound) => number
  bodiesOwnerAmendedFor: (pr: number) => ReadonlySet<string>
  decisionsShardActive: (now: Date) => boolean
  decisionsInForceAt: (now: Date) => readonly ReviewDecision[]
}

export interface ReviewRepository extends ReviewReadings {
  completeTask: (ts: string, lease: ReviewLease, outcome: BusEventDraft[]) => void
  delayTask: (ts: string, lease: ReviewLease, wait: BusDelay) => void
  failTask: (ts: string, lease: ReviewLease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (ts: string, lease: ReviewLease, reason: string, context?: BusEventDraft[]) => void
  supersedeLease: (ts: string, lease: ReviewLease, context: BusEventDraft[]) => 'superseded'
  isStaleLease: (error: unknown) => boolean
  openOwnerWait: (ts: string, actor: string, ask: RoundLimitAsk) => string
}

export type ReviewReader = <T>(absent: T, read: (reviews: ReviewSourceReadings) => T) => T

type BusWrite = <T>(write: (db: DatabaseSync) => T) => T

interface ReviewChildRun {
  actor: string
  taskKey: string
  kind: string
  tree: string | null
}

export interface ReviewChildLog {
  around: (run: ReviewChildRun, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>) => Promise<number>
}

export interface ReviewStartPort extends Pick<BusContract, 'appendEvent'> {
  RENEW_MS: number
  ChildLog: new (write: BusWrite, identity: BusIdentityReader, clock: () => Date, env: NodeJS.ProcessEnv) => ReviewChildLog
  busWriteAt: (busPath: string) => BusWrite
  isStaleLease: (error: unknown) => boolean
  open: (busPath: string) => DatabaseSync
  renewLease: (db: DatabaseSync, ts: string, lease: ReviewLease) => void
}

export interface ReviewStartRecords {
  busPath: string
  renewMs: number
  append: (event: BusEventDraft) => boolean
  renewLease: (ts: string, lease: ReviewLease) => void
  isStaleLease: (error: unknown) => boolean
  children: (identity: BusIdentityReader, clock: () => Date, env: NodeJS.ProcessEnv) => ReviewChildLog
}

function pathsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((file): file is string => typeof file === 'string') : []
}

function latestAdmissionWithBody(card: ReviewSlices): number | null {
  const admissions = card.slice(CARD_ADMITTED, ['text', 'textSha'])
  return admissions.filter(({ fields }) => typeof fields.text === 'string' && typeof fields.textSha === 'string').at(-1)?.id ?? null
}

function widenedOnTheLatestAdmission(card: ReviewSlices): string[] {
  const admission = latestAdmissionWithBody(card)
  if (admission === null)
    return []
  return card.slice(SCOPE_WIDENED, ['paths', 'admission']).filter(event => event.fields.admission === admission).flatMap(event => pathsOf(event.fields.paths))
}

function witnessGreenOnHead(port: ReviewSourceBus, card: ReviewSlices, { taskKey, head }: Pick<BusLease, 'taskKey' | 'head'>): boolean {
  if (head === null)
    return false
  const latest = card.slice(WITNESS_RECORDED, ['verdict', 'cardBody']).filter(event => event.head === head).at(-1)
  if (latest?.fields.verdict !== WITNESS_GREEN)
    return false
  const cardBody = port.reviewInputOfKey(taskKey)?.cardBody ?? null
  return cardBody === null || latest.fields.cardBody === cardBody
}

function bodyOfKey(db: DatabaseSync, port: ReviewSourceBus, { taskKey, cardId }: Pick<BusLease, 'taskKey' | 'cardId'>, held: string | null): string | null {
  const named = port.reviewInputOfKey(taskKey)?.cardBody ?? null
  if (named === null)
    return held
  const admitted = port.events(db, { types: [CARD_ADMITTED], card: cardId, valid: true, newestFirst: true })
    .map(row => row.data ?? {})
    .find(payload => payload.bodySha === named && typeof payload.text === 'string')
  return admitted !== undefined && admitted.textSha === textSha(admitted.text as string) ? admitted.text as string : null
}

export function hasLeftTheQueue(card: ReviewSlices): boolean {
  return LEFT_THE_QUEUE.some(type => card.slice(type, [], 'last').length > 0)
}

function unstartedCardsFiledBy(slices: ReviewSlices, { actor, source, parent }: FiledBy): UnstartedCard[] {
  const filed = new Map<number, UnstartedCard>()
  for (const { card, fields } of slices.where({ card: ANY_CARD, actor }).slice(CARD_ADMITTED, ['source', 'depends', 'bodySha'])) {
    const depends = Array.isArray(fields.depends) ? fields.depends : []
    if (card === null || fields.source !== source || depends[0] !== parent)
      continue
    filed.set(card, { card, bodySha: typeof fields.bodySha === 'string' ? fields.bodySha : null })
  }
  return [...filed.values()].filter(({ card }) => !hasLeftTheQueue(slices.where({ card }))).sort((a, b) => a.card - b.card)
}

function sessionsUnderLiveLeases(db: DatabaseSync, port: ReviewSourceBus): Set<string> {
  const leases = port.tasksOfQueue(db, REVIEW_QUEUE).filter(task => task.state === port.LEASED)
  const sessions = leases.flatMap(lease => port.events(db, { keyPrefix: `${SESSION_HEARTBEAT}:${lease.card_id}:`, task: lease.task_key })
    .filter(beat => beat.data?.lease_gen === lease.lease_gen)
    .map(beat => beat.data?.session))
  return new Set(sessions.flatMap(session => typeof session === 'string' ? [session] : []))
}

function sourceReadingsOf(db: DatabaseSync, port: ReviewSourceBus): ReviewSourceReadings {
  const ofCard = (card: number): ReviewSlices => port.slicesOf(db).where({ card })
  return {
    treeLeft: port.TREE_LEFT,
    reviewRounds: port.reviewRounds,
    append: event => port.appendEvent(db, event),
    appendCardEvent: (actor, event) => appendCardEvent(port, db, actor, laid(db, event)),
    inTransaction: work => port.inTransaction(db, work),
    inputOfKey: key => port.reviewInputOfKey(key),
    verdictsOn: (pr, query = {}) => port.events(db, { ...query, types: [REVIEW_RECORDED], pr }),
    roundsOf: pr => port.reviewsOfPr(db, pr),
    roundExtendedOn: cardId => port.latest(db, { types: [ROUND_EXTENDED], card: cardId }) !== null,
    bodyOf: cardId => cardBodyText(db, cardId),
    bodyOfKey: (lease, held) => bodyOfKey(db, port, lease, held),
    latestAdmissionWithBody: cardId => latestAdmissionWithBody(ofCard(cardId)),
    widenedOnTheLatestAdmission: cardId => widenedOnTheLatestAdmission(ofCard(cardId)),
    witnessGreenOnHead: lease => witnessGreenOnHead(port, ofCard(lease.cardId), lease),
    unstartedCardsFiledBy: filed => unstartedCardsFiledBy(port.slicesOf(db), filed),
    alarmsKeyed: keyPrefix => port.events(db, { types: [BOARD_ALARM], keyPrefix, legacy: EITHER_JOURNAL }),
    alarmsCleared: () => port.events(db, { types: [BOARD_ALARM_CLEARED], legacy: EITHER_JOURNAL }),
    sessionsUnderLiveLeases: () => sessionsUnderLiveLeases(db, port),
  }
}

export function reviewReadingsOf(db: DatabaseSync, port: ReviewReadPort): ReviewReadings {
  const { rules } = port
  return {
    ...sourceReadingsOf(db, port),
    changesRoundsOf: (pr, next) => rules.changesRoundsOf(db, pr, next),
    bodiesOwnerAmendedFor: pr => rules.bodiesOwnerAmendedFor(db, pr),
    decisionsShardActive: now => rules.decisionsShardActive(db, now),
    decisionsInForceAt: now => rules.decisionsInForceAt(db, now),
  }
}

export function reviewRepositoryOf(db: DatabaseSync, port: ReviewPort): ReviewRepository {
  const { cards } = port
  return {
    ...reviewReadingsOf(db, port),
    completeTask: (ts, lease, outcome) => port.completeTask(db, cards, ts, lease, outcome),
    delayTask: (ts, lease, wait) => void port.delayTask(db, cards, ts, lease, wait),
    failTask: (ts, lease, failure, silentMs, context) => port.failTask(db, cards, ts, lease, failure, silentMs, context),
    releaseTask: (ts, lease, reason, context) => port.releaseTask(db, cards, ts, lease, reason, context),
    supersedeLease: (ts, lease, context) => port.supersedeLease(db, cards, ts, lease, context),
    isStaleLease: error => port.isStaleLease(error),
    openOwnerWait: (ts, actor, ask) => port.openOwnerWait(db, closedWaitIds(db), ts, actor, { ...ask, lift: ask.lift }),
  }
}

export function reviewReaderAt(port: ReviewSourceBus, busPath: string): ReviewReader {
  return (absent, read) => {
    if (!existsSync(busPath))
      return absent
    const db = port.openReadOnly(busPath)
    try {
      return read(sourceReadingsOf(db, port))
    }
    finally {
      db.close()
    }
  }
}

export function reviewStartRecordsAt(port: ReviewStartPort, busPath: string): ReviewStartRecords {
  const write = port.busWriteAt(busPath)
  return {
    busPath,
    renewMs: port.RENEW_MS,
    append: event => write(db => port.appendEvent(db, event)),
    renewLease: (ts, lease) => {
      const db = port.open(busPath)
      try {
        port.renewLease(db, ts, lease)
      }
      finally {
        db.close()
      }
    },
    isStaleLease: error => port.isStaleLease(error),
    children: (identity, clock, env) => new port.ChildLog(write, identity, clock, env),
  }
}
