import type { DatabaseSync } from 'node:sqlite'
import type { CardBus, CardBusEvent } from './card-reads.js'
import type { EventRow } from './events-query.js'
import { blocksOfCardLine, DECISIONS, OWNER_WAITS, readCurrent, staleLine, waitClosedBefore } from './bus-readings.js'
import { admittedBodyOf } from './card-readings.js'
import { EITHER_JOURNAL, events, latestOfCardWhere } from './events-query.js'
import { CARD_ADMITTED, CARD_STOPPED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_DENIED, QUESTION_OWNER, SHARD_DECIDED, WINDOW_REQUEST } from './events.js'

export { RESTART_MISSED } from './events.js'
export const OWNER = 'owner'
export const ANSWER_SOURCE = 'answer'
export const PREFIX = '[bus:inbox] '
export const CARD_BLOCKS = 'card_blocks'
export const OWNER_QUESTION_ANSWERED = 'owner_question_answered'

export interface InboxPrReadings {
  mergedAt: (db: DatabaseSync, cardId: number) => readonly number[]
}

interface Stop {
  id: number
  card_id: number | null
  pr: number | null
  data: Record<string, unknown> | null
}

const A_NUMBER_LITERAL = /^\s*[+-]?\d+(?:\.\d+)?\s*$/

function sameNumber(value: unknown, wanted: number): boolean {
  if (typeof value === 'number')
    return value === wanted
  return typeof value === 'string' && A_NUMBER_LITERAL.test(value) && Number(value) === wanted
}

function sameOrBothAbsent(value: unknown, wanted: number | null): boolean {
  return wanted === null ? value === undefined || value === null : sameNumber(value, wanted)
}

const A_DECISION_NAMING_THE_CARD_AFTER = `SELECT 1 FROM decisions AS answer, json_each(answer.scope) AS named WHERE answer.event_id > ? AND named.value = ? LIMIT 1`

export function decidedOnTheCardAfter(db: DatabaseSync, eventId: number, cardId: number): boolean {
  return db.prepare(A_DECISION_NAMING_THE_CARD_AFTER).get(eventId, cardId) !== undefined
}

export type InboxBus = Pick<CardBus, 'events' | 'admittedBodyOf' | 'waitClosedBefore' | 'decidedOnTheCardAfter' | 'blocksOfCardLine'>

export type OwnerInboxBus = InboxBus & Pick<CardBus, 'staleLineOf'>

export type MergedAt = (cardId: number) => readonly number[]

function inboxBusOf(db: DatabaseSync): InboxBus {
  return {
    events: query => events(db, query),
    admittedBodyOf: cardId => admittedBodyOf(db, cardId),
    waitClosedBefore: (id, eventId) => waitClosedBefore(db, id, eventId),
    decidedOnTheCardAfter: (eventId, cardId) => decidedOnTheCardAfter(db, eventId, cardId),
    blocksOfCardLine: line => blocksOfCardLine(db, CARD_BLOCKS, line),
  }
}

function blocksIn(bus: InboxBus, event: CardBusEvent): unknown[] | null {
  const card = event.data?.card
  const written = typeof card === 'object' && card !== null ? (card as Record<string, unknown>).blocks : undefined
  if (written !== undefined && written !== null)
    return Array.isArray(written) ? written : [written]
  return typeof card === 'string' ? bus.blocksOfCardLine(card) : null
}

function latestBlocksOf(bus: InboxBus, cardId: number): unknown[] {
  for (const line of bus.events({ card: cardId, legacy: EITHER_JOURNAL, newestFirst: true })) {
    const blocks = blocksIn(bus, line)
    if (blocks !== null)
      return blocks
  }
  return []
}

function blockersOf(bus: InboxBus, cardId: number): number[] {
  const named = new Set(bus.events({ mentions: `#${cardId}`, legacy: EITHER_JOURNAL }).flatMap(event => event.card_id === null ? [] : [event.card_id]))
  return [...named].filter(blocker => latestBlocksOf(bus, blocker).some(blocked => sameNumber(blocked, cardId)))
}

function everyBlockerMergedAfter(bus: InboxBus, stop: Stop, mergedAt: MergedAt): boolean {
  if (stop.card_id === null)
    return false
  const merged = blockersOf(bus, stop.card_id).map(mergedAt)
  return merged.some(at => at.some(eventId => eventId > stop.id)) && merged.every(at => at.length > 0)
}

function bodyAdmittedSince(bus: InboxBus, cardId: number, eventId: number): { touches: unknown[], creates: unknown[] } | null {
  const body = bus.admittedBodyOf(cardId)
  return body !== null && body.admission_event_id > eventId ? body : null
}

const TOUCHES_PREFIX_SUFFIX = '/**'
const PREFIX_KEPT = TOUCHES_PREFIX_SUFFIX.length - 1

function withinTouches(touched: unknown, wanted: string): boolean {
  if (touched === wanted)
    return true
  if (typeof touched !== 'string' || !touched.endsWith(TOUCHES_PREFIX_SUFFIX))
    return false
  const kept = touched.length - PREFIX_KEPT
  return wanted.slice(0, kept) === touched.slice(0, kept)
}

const SPACES_AROUND = /^ +| +$/g

function createdAs(created: unknown, wanted: string): boolean {
  const trimmed = String(created).replace(SPACES_AROUND, '')
  return trimmed === wanted || trimmed.slice(0, wanted.length + 2) === `${wanted} (`
}

function widenAsked(stop: Stop): unknown[] | null {
  const widen = stop.data?.widen
  return Array.isArray(widen) && widen.length > 0 ? widen : null
}

function widenedByAnAmend(bus: InboxBus, stop: Stop): boolean {
  const widen = widenAsked(stop)
  if (stop.card_id === null || widen === null)
    return false
  const amended = bodyAdmittedSince(bus, stop.card_id, stop.id)
  return amended !== null && widen.every(wanted => amended.touches.some(touched => withinTouches(touched, String(wanted))) || amended.creates.some(created => createdAs(created, String(wanted))))
}

function stopOf(event: CardBusEvent): Stop {
  return { id: event.id, card_id: event.card_id, pr: event.pr, data: event.data }
}

function latestOwnerStopBetween(bus: InboxBus, cardId: number, after: number, before: number): Stop | null {
  const stop = bus.events({ types: [CARD_STOPPED], card: cardId, since: after, before, newestFirst: true }).find(each => each.data?.reason === QUESTION_OWNER)
  return stop === undefined ? null : stopOf(stop)
}

export function amendLeavesTheWidenOfTheWaitUncoveredOn(bus: InboxBus, cardId: number, waitOpened: number, amend: number): boolean {
  const stop = latestOwnerStopBetween(bus, cardId, waitOpened, amend)
  return stop !== null && widenAsked(stop) !== null && !widenedByAnAmend(bus, stop)
}

export function amendLeavesTheWidenOfTheWaitUncovered(db: DatabaseSync, cardId: number, waitOpened: number, amend: number): boolean {
  return amendLeavesTheWidenOfTheWaitUncoveredOn(inboxBusOf(db), cardId, waitOpened, amend)
}

function waitClosedAt(bus: InboxBus, wait: string, eventId: number): boolean {
  return bus.waitClosedBefore(wait, eventId + 1) && !bus.waitClosedBefore(wait, eventId)
}

function waitClosedByAnAmend(bus: InboxBus, stop: Stop, wait: unknown): boolean {
  if (stop.card_id === null || wait === null || widenAsked(stop) !== null)
    return false
  return bus.events({ types: [CARD_ADMITTED], card: stop.card_id, since: stop.id }).some(amend => waitClosedAt(bus, String(wait), amend.id))
}

function liftedByTheWindow(bus: InboxBus, stop: Stop): boolean {
  return stop.card_id !== null && bus.events({ types: [SHARD_DECIDED], card: stop.card_id, since: stop.id }).some(lifted => sameNumber(lifted.data?.stop, stop.id))
}

function opensADecisionWaitFor(opened: CardBusEvent, stop: Stop): boolean {
  const wait = opened.data
  return wait !== null && wait.need === 'decision' && wait.command !== undefined && wait.command !== null
    && (wait.request === undefined || wait.request === null) && sameOrBothAbsent(wait.pr, stop.pr)
}

function waitOpenedForTheStop(bus: InboxBus, stop: Stop): unknown {
  if (stop.card_id === null)
    return null
  for (const opened of bus.events({ types: [OWNER_WAIT_OPENED], card: stop.card_id })) {
    if (!opensADecisionWaitFor(opened, stop))
      continue
    const id = opened.data!.id ?? null
    if (id === null || !bus.waitClosedBefore(String(id), stop.id))
      return id
  }
  return null
}

function eventById(bus: InboxBus, id: number): CardBusEvent | null {
  return bus.events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null
}

function requestFromTheAnswer(bus: InboxBus, request: unknown): boolean {
  const id = typeof request === 'number' ? request : typeof request === 'string' && A_NUMBER_LITERAL.test(request) ? Number(request) : null
  if (id === null)
    return false
  const asked = eventById(bus, id)
  return asked !== null && asked.type === WINDOW_REQUEST && asked.data?.from === ANSWER_SOURCE
}

function answeredThroughTheOwnerChannel(bus: InboxBus, stop: Stop, wait: unknown): boolean {
  if (wait === null)
    return false
  return bus.events({ types: [OWNER_WAIT_CLOSED], since: stop.id }).some(closed => closed.data !== null && closed.data.id === wait && requestFromTheAnswer(bus, closed.data.request))
}

const NOT_PART_OF_A_NAME = '[^0-9A-Za-z_]'
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/g

function textNames(text: string, name: string): boolean {
  return new RegExp(`${NOT_PART_OF_A_NAME}${name.replace(REGEXP_SPECIAL, '\\$&')}${NOT_PART_OF_A_NAME}`).test(` ${text} `)
}

function admissionTextBefore(bus: InboxBus, cardId: number, amend: number): string | null {
  const prior = bus.events({ types: [CARD_ADMITTED], card: cardId, before: amend, newestFirst: true }).find(admitted => typeof admitted.data?.text === 'string')
  return prior === undefined ? null : prior.data!.text as string
}

function namedAsTheAnswerByAnAmend(bus: InboxBus, stop: Stop, wait: unknown): boolean {
  if (stop.card_id === null)
    return false
  const names = [String(stop.id), ...(wait === null ? [] : [String(wait)])]
  return bus.events({ types: [CARD_ADMITTED], card: stop.card_id, since: stop.id }).some((amend) => {
    const before = admissionTextBefore(bus, stop.card_id!, amend.id)
    const text = String(amend.data?.text ?? '')
    return before !== null && names.some(name => textNames(text, name) && !textNames(before, name))
  })
}

export function ownerQuestionAnsweredOn(bus: InboxBus, stopId: number, mergedAt: MergedAt): boolean {
  const event = eventById(bus, stopId)
  if (event === null)
    return false
  const stop = stopOf(event)
  if ((stop.card_id !== null && bus.decidedOnTheCardAfter(stop.id, stop.card_id)) || liftedByTheWindow(bus, stop) || widenedByAnAmend(bus, stop))
    return true
  const wait = waitOpenedForTheStop(bus, stop)
  return answeredThroughTheOwnerChannel(bus, stop, wait) || waitClosedByAnAmend(bus, stop, wait) || namedAsTheAnswerByAnAmend(bus, stop, wait) || everyBlockerMergedAfter(bus, stop, mergedAt)
}

export function ownerQuestionAnsweredAt(db: DatabaseSync, stopId: number, prs: InboxPrReadings): boolean {
  return ownerQuestionAnsweredOn(inboxBusOf(db), stopId, cardId => prs.mergedAt(db, cardId))
}

export function ownerQuestionAnswered(stop: string): string {
  return `(${OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`
}

export const OPEN_OWNER_STOP_OF_CARD = latestOfCardWhere('stop', `stop.type = '${CARD_STOPPED}' AND json_extract(stop.payload, '$.reason') = '${QUESTION_OWNER}' AND NOT ${ownerQuestionAnswered('stop')}`)

export interface InboxLine {
  id: number
  type: string
  card_id: number | null
  pr: number | null
  head: string | null
  payload: string
}

const ANSWERED_STOP = `SELECT ${OWNER_QUESTION_ANSWERED}(?) AS answered`

function anOpenOwnerQuestion(db: DatabaseSync, item: EventRow): boolean {
  return item.data?.reason === QUESTION_OWNER && Number((db.prepare(ANSWERED_STOP).get(item.id) as { answered: number }).answered) !== 1
}

function inTheInbox(db: DatabaseSync, item: EventRow): boolean {
  return item.type === POLICY_DENIED ? item.data?.kind === 'authority' : anOpenOwnerQuestion(db, item)
}

function lineOf(item: CardBusEvent): InboxLine {
  return { id: item.id, type: item.type, card_id: item.card_id, pr: item.pr, head: item.head, payload: item.payload }
}

export function ownerInbox(db: DatabaseSync): InboxLine[] {
  return events(db, { types: [POLICY_DENIED, CARD_STOPPED] })
    .filter(item => inTheInbox(db, item))
    .map(lineOf)
}

function inTheInboxOn(bus: InboxBus, item: CardBusEvent, mergedAt: MergedAt): boolean {
  if (item.type === POLICY_DENIED)
    return item.data?.kind === 'authority'
  return item.data?.reason === QUESTION_OWNER && !ownerQuestionAnsweredOn(bus, item.id, mergedAt)
}

export function ownerInboxOn(bus: InboxBus, mergedAt: MergedAt): InboxLine[] {
  return bus.events({ types: [POLICY_DENIED, CARD_STOPPED] })
    .filter(item => inTheInboxOn(bus, item, mergedAt))
    .map(lineOf)
}

function field(payload: Record<string, unknown>, name: string): string | null {
  return typeof payload[name] === 'string' ? payload[name] : null
}

export function inboxText(line: InboxLine): string {
  const payload = JSON.parse(line.payload) as Record<string, unknown>
  const what = line.type === POLICY_DENIED ? `authority ${field(payload, 'rule') ?? '-'}` : QUESTION_OWNER
  const parts = [
    `${line.type} ${what}`,
    line.card_id === null ? null : `card #${line.card_id}`,
    line.pr === null ? null : `PR #${line.pr}`,
    field(payload, 'command'),
    field(payload, 'detail'),
  ]
  return `${PREFIX}${parts.filter(part => part !== null).join(' · ')}`
}

const STALE_EXIT = 1

function printedInbox(lines: readonly InboxLine[], out: (line: string) => void): number {
  for (const line of lines)
    out(inboxText(line))
  if (lines.length === 0)
    out(`${PREFIX}the owner inbox is empty`)
  return 0
}

export function runInboxOn(bus: OwnerInboxBus, mergedAt: MergedAt, out: (line: string) => void): number {
  const stale = bus.staleLineOf([DECISIONS, OWNER_WAITS])
  if (stale !== null) {
    out(`${PREFIX}${stale}`)
    return STALE_EXIT
  }
  return printedInbox(ownerInboxOn(bus, mergedAt), out)
}

export function runInbox(db: DatabaseSync, out: (line: string) => void): number {
  const reading = readCurrent(db, [DECISIONS, OWNER_WAITS], () => ownerInbox(db))
  if (reading.stale !== null) {
    out(`${PREFIX}${staleLine(reading.stale)}`)
    return STALE_EXIT
  }
  return printedInbox(reading.rows, out)
}
