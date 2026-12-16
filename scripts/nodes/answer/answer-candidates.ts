import type { DatabaseSync } from 'node:sqlite'
import type { CardBus, CardBusTask, EventsWhere } from '../../core/card-reads.js'
import type { NobodyHoldsBus } from '../../core/cards-nobody-holds.js'
import type { PrRow } from '../../core/pr-readings.js'
import type { AnswerBus } from './answer-source.js'
import type { QuestionPr } from './question-candidates.js'
import { aDowngradeWaitOpenOn, notACardOf } from '../../core/card-reads.js'
import { CARD_HELD, CARD_RELEASED, CARD_STOPPED, POLICY_DENIED, REVIEW_RECORDED, WITNESS_RECORDED } from '../../core/events.js'
import { LEASED_TASK as LEASED } from '../../core/order/turn.js'
import { ofPr, openPrsWhere } from '../../core/pr-readings.js'
import { MAIN_BRANCH } from '../../ports/identifier-shapes.js'
import { answerActionOf } from './answer-action.js'
import { strandedAnswers } from './duties/index.js'
import { questionCandidatesOn } from './question-candidates.js'

export interface BoundDecision {
  decisionId: number
  cards: readonly number[]
}

export interface AnswerCandidate {
  pr: number | null
  card_id: number
  head: string | null
  action?: string
  stop?: number | null
  card_body?: unknown
}

export interface AnswerTask {
  queue: 'answer'
  cardId: number
  pr?: number
  head?: string
  stop?: number
  cardBody?: string
  action?: string
  decision?: number
}

export interface AnswerRules {
  prs: (db: DatabaseSync) => readonly Omit<PrRow, 'auto_merge' | 'event_id'>[]
  mayRequeue: (db: DatabaseSync, ts: string, task: { queue: 'answer', pr: number | null, head: string | null }) => boolean
  decisionsAt: (db: DatabaseSync, ts: string) => readonly BoundDecision[]
  mergeDecided: (db: DatabaseSync, ts: string, pr: number | null, head: string | null) => number | null
  outOfRounds: (db: DatabaseSync, queue: 'answer', pr: number | null) => boolean
  reviewedUnderTheCardDecision: (db: DatabaseSync, ts: string) => (row: { card_id: number, pr: number | null }) => boolean
  mergedCards: (db: DatabaseSync) => readonly number[]
}

export type QuestionAnswered = (stop: string) => string

export interface AnswerCandidateBus extends Pick<AnswerBus, 'cardsOf' | 'slicesOf' | 'unmergedDependenciesOf'> {
  cardJournal: (db: DatabaseSync) => Pick<CardBus, 'events' | 'lastPer'>
  eventsWhere: EventsWhere
  latestEventIdWhere: (alias: string, condition: string) => string
  anOpenQuestion: (answered: QuestionAnswered) => string
  cardBodyShaOf: (card: string) => string
  cardBodyShaOfCard: (db: DatabaseSync, cardId: number) => string | null
  answerCardBodyOf: (row: { card_body?: unknown }) => string | undefined
  latestTurnOf: (card: string) => string
  dependencyUpdateDueOn: (db: DatabaseSync, mergedCards: readonly number[], head: { card: number, pr: number, head: string }) => boolean
  rowsOf: (db: DatabaseSync, query: string, mergedCards: readonly number[]) => AnswerCandidate[]
  openAnswers: (db: DatabaseSync, ts: string, rows: AnswerCandidate[], rules: AnswerRules) => AnswerTask[]
  tasksOfQueue: (db: DatabaseSync, queue: string) => CardBusTask[]
  keyOf: (task: AnswerTask) => string
  aRerunDue: string
  heldByADependency: string
  launchStopKey: string
  mergeRefused: string
}

export interface CardSqlParts {
  cardBody: (card: string) => string
  latestTurn: (card: string) => string
  notAWindowCard: (card: string) => string
  downgradeWaitOpenOn: (card: string) => string
}

export interface Continuing {
  decisions: readonly BoundDecision[]
  sql: CardSqlParts
  pastTheLimit: (pr: number, head: string | null) => boolean
  cardBodyOf: (turn: { card_body: unknown }) => string | undefined
}

export type DecidedContinuer = (db: DatabaseSync, planned: readonly AnswerTask[], how: Continuing) => AnswerTask[]

export interface AnswerParts {
  bus: AnswerCandidateBus
  rules: AnswerRules
  answered: QuestionAnswered
  continuations: DecidedContinuer
  windowWho: string
  nobodyHolds: (db: DatabaseSync) => NobodyHoldsBus
}

type SqlBus = Pick<AnswerCandidateBus, 'eventsWhere'>

function downgradeWaitOpenOn(bus: SqlBus, card: string): string {
  return aDowngradeWaitOpenOn(card, bus.eventsWhere)
}

function anEvent(bus: SqlBus, alias: string, condition: string): string {
  return `EXISTS (${bus.eventsWhere(alias, '1', condition)})`
}

function takenOverAndReleasedSinceTheStop(bus: SqlBus): string {
  const releasedAfterTheTakeover = anEvent(bus, 'released', `released.type = '${CARD_RELEASED}' AND released.legacy = 0 AND released.card_id = stop.card_id AND released.id > taken.id`)
  return anEvent(bus, 'taken', `taken.type = '${CARD_HELD}' AND taken.legacy = 0 AND taken.card_id = stop.card_id AND taken.id > stop.id AND json_extract(taken.payload, '$.takeover') = 1
  AND ${releasedAfterTheTakeover}`)
}

function anOpenQuestionStandsLast({ bus, answered }: AnswerParts): string {
  return anEvent(bus, 'stop', `stop.id = ${bus.latestTurnOf('prs.card_id')}
    AND stop.type = '${CARD_STOPPED}' AND ${bus.anOpenQuestion(answered)} AND NOT ${takenOverAndReleasedSinceTheStop(bus)}`)
}

function heldByADependency(bus: AnswerCandidateBus, db: DatabaseSync, merged: readonly number[], { pr, card_id: card, head }: QuestionPr): boolean {
  return card !== null && (bus.unmergedDependenciesOf(db, merged, card).length > 0 || (head !== null && bus.dependencyUpdateDueOn(db, merged, { card, pr, head })))
}

function questionCandidates(bus: AnswerCandidateBus, db: DatabaseSync, windowWho: string, merged: readonly number[]): AnswerCandidate[] {
  const journal = bus.cardJournal(db)
  return questionCandidatesOn({
    ...bus.cardsOf(db),
    events: journal.events,
    lastPer: journal.lastPer,
    prOf: pr => ofPr(db, pr),
    heldByADependency: pr => heldByADependency(bus, db, merged, pr),
    cardBodyOf: card => bus.cardBodyShaOfCard(db, card),
  }, { windowWho, launchStopKey: bus.launchStopKey })
}

function theChangesVerdictAnswered(bus: AnswerCandidateBus): string {
  return `CASE WHEN verdict_on_head = 'changes' THEN ${bus.latestEventIdWhere('verdict', `verdict.type = '${REVIEW_RECORDED}' AND verdict.legacy = 0 AND verdict.pr = prs.pr AND verdict.head = prs.head
  AND json_extract(verdict.payload, '$.verdict') = 'changes'`)} END`
}

function answerCandidatesWhere(condition: string, parts: AnswerParts, { answeredPastAnUnmergedDependency = false } = {}): string {
  const { bus } = parts
  return openPrsWhere(`pr, card_id, head, ${bus.cardBodyShaOf('prs.card_id')} AS card_body, ${theChangesVerdictAnswered(bus)} AS verdict`, `${condition} AND card_id IS NOT NULL AND head IS NOT NULL
    AND ${notACardOf(parts.windowWho)('prs.card_id')}
    AND NOT ${downgradeWaitOpenOn(bus, 'prs.card_id')}
    ${answeredPastAnUnmergedDependency ? '' : `AND NOT ${bus.heldByADependency}`}
    AND NOT ${anOpenQuestionStandsLast(parts)}`)
}

function answerQueries(parts: AnswerParts): readonly string[] {
  const { bus } = parts
  return [
    answerCandidatesWhere(`verdict_on_head = 'changes'`, parts),
    answerCandidatesWhere(`ci = 'red' AND NOT ${bus.aRerunDue}`, parts, { answeredPastAnUnmergedDependency: true }),
    answerCandidatesWhere(`base = '${MAIN_BRANCH}' AND mergeable = 'dirty' AND draft = 0 AND ${anEvent(bus, 'refused', `refused.type = '${POLICY_DENIED}' AND refused.legacy = 0 AND refused.pr = prs.pr AND refused.head = prs.head
      AND json_extract(refused.payload, '$.reason') = '${bus.mergeRefused}'`)}`, parts),
    answerCandidatesWhere(anEvent(bus, 'red', `red.id = ${bus.latestEventIdWhere('latest', `latest.type = '${WITNESS_RECORDED}' AND latest.legacy = 0 AND latest.pr = prs.pr AND latest.head = prs.head`)}
      AND json_extract(red.payload, '$.verdict') = 'red'`), parts),
  ]
}

function shiftCardBodyOf({ bus, windowWho }: AnswerParts): string {
  return `SELECT ${notACardOf(windowWho)(':card')} AS shift, ${bus.cardBodyShaOf(':card')} AS card_body`
}

function strandedAnswerCandidates(db: DatabaseSync, parts: AnswerParts): AnswerCandidate[] {
  const shiftCardBody = db.prepare(shiftCardBodyOf(parts))
  return strandedAnswers(parts.bus, db, parts.nobodyHolds(db)).flatMap(({ card, answer }) => {
    const row = shiftCardBody.get({ card }) as { shift: number, card_body: unknown }
    return row.shift === 1 ? [{ pr: null, card_id: card, head: answer.to, card_body: row.card_body }] : []
  })
}

export function answerCandidates(db: DatabaseSync, ts: string, parts: AnswerParts): AnswerTask[] {
  const { bus, rules } = parts
  const leased = bus.tasksOfQueue(db, 'answer').filter(task => task.state === LEASED)
  const answering = new Set(leased.map(row => row.card_id))
  const leasedKeys = new Set(leased.map(row => row.task_key))
  const merged = rules.mergedCards(db)
  const acted = [questionCandidates(bus, db, parts.windowWho, merged), ...answerQueries(parts).map(query => bus.rowsOf(db, query, merged))]
  const rows = [...acted.map(found => found.map(row => ({ ...row, action: answerActionOf((row as { verdict?: unknown }).verdict) }))), strandedAnswerCandidates(db, parts)]
  const planned = rows.flatMap(found => bus.openAnswers(db, ts, found, rules)).filter(task => !answering.has(task.cardId) || leasedKeys.has(bus.keyOf(task)))
  return parts.continuations(db, planned, { decisions: rules.decisionsAt(db, ts), sql: { cardBody: bus.cardBodyShaOf, latestTurn: bus.latestTurnOf, notAWindowCard: notACardOf(parts.windowWho), downgradeWaitOpenOn: card => downgradeWaitOpenOn(bus, card) }, pastTheLimit: (pr, head) => rules.outOfRounds(db, 'answer', pr) && rules.mergeDecided(db, ts, pr, head) === null, cardBodyOf: bus.answerCardBodyOf })
}

export interface AnswerQueueSource {
  queue: 'answer'
  enqueue: (db: DatabaseSync, ts: string) => AnswerTask[]
}

export function answerSource(parts: AnswerParts): AnswerQueueSource {
  return { queue: 'answer', enqueue: (db, ts) => answerCandidates(db, ts, parts) }
}
