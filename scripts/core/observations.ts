import type { DatabaseSync } from 'node:sqlite'
import type { ClosedPr } from '../ports/snapshot.js'
import type { BusEvent } from './db.js'
import type { StoredEvent } from './stored.js'
import { CI_RERUN_REQUESTED, declaredPart, PR_CLOSED, PR_OBSERVED } from './events.js'
import { payloadOf } from './stored.js'

export const NETWATCH = 'netwatch'

export const MACHINE_OVERLOADED = 'machine-overloaded'
export const MACHINE_OVERLOADED_MARK = 'машина перегружена'

const RED_OUTSIDE_THE_CHANGE = /^[\s>*`-]*(outside the change: (\S+) > .+ — .+; CI judges)/gm
const RED_OF_THE_CARD = /^[\s>*`-]*failed: /m
const LINE_BESIDE_THE_QUESTION = /^[\s>*`-]*(?:(?:outside the change|contract|expect|action|result|verification): |no PR\b|PR #\d).*$/gm
const SENTENCE_END = /[.?!;](?=\s|$)|\n/
const NAMED_FILE = /[\w@./-]+\.(?:[cm]?[jt]s|jsonl?|ya?ml|md)\b/g
const TEST_SUFFIX = /(?:\.(?:test|spec))?\.\w+$/
const ABOUT_THE_GATE = /\b(?:push(?:ed|es)?|publish(?:ed)?|pre-?push|gate|CI|red|green|witness(?:es)?|sandbox|time[ds]?[ -]?out|(?:over)?load(?:ed)?|outside)\b|пуш|гейт|красн|зел[её]н|свидетел|песочниц|таймаут|нагрузк/i

interface RedOutside { file: string, line: string }

function redsOutsideTheChange(gate: string): RedOutside[] {
  return [...gate.matchAll(RED_OUTSIDE_THE_CHANGE)].map(([, line, file]) => ({ file, line }))
}

function stemOf(file: string): string {
  return file.slice(file.lastIndexOf('/') + 1).replace(TEST_SUFFIX, '')
}

function namesTheTest(sentence: string, file: string): boolean {
  return sentence.split(/[^\w.-]+/).some(word => stemOf(word) === stemOf(file))
}

function asksOnlyAboutTheReds(question: string, files: readonly string[]): boolean {
  const sentences = question.replace(LINE_BESIDE_THE_QUESTION, '').split(SENTENCE_END).map(part => part.trim()).filter(part => part !== '')
  const namesOne = (sentence: string): boolean => files.some(file => namesTheTest(sentence, file))
  const namesAnother = (sentence: string): boolean => (sentence.match(NAMED_FILE) ?? []).some(named => !files.some(file => file === named || file.endsWith(`/${named}`)))
  return sentences.length === 0 || (sentences.some(namesOne) && sentences.every(sentence => !namesAnother(sentence) && (namesOne(sentence) || ABOUT_THE_GATE.test(sentence))))
}

export function timeoutUnderLoadOutside(question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string): boolean {
  const files = [...new Set(redsOutsideTheChange(gate).map(red => red.file))]
  return files.length > 0 && !RED_OF_THE_CARD.test(gate) && outsideTouches(files).length === files.length && asksOnlyAboutTheReds(question, files)
}

export function machineOverloadedLine(cardId: number, question: string, gate: string): string {
  const said = [question, ...redsOutsideTheChange(gate).map(red => red.line)].filter(part => part !== '')
  return `${MACHINE_OVERLOADED_MARK}: the gate of card #${cardId} named every red as outside the change, a sandbox refusal or a timeout under load; that is not a card failure and not a question for the owner — the bus pushes the tree and CI judges: ${said.join('; ')}`
}

const OBSERVATION_AFTER_THE_LATEST_CLOSE = `
  SELECT min(id) AS id FROM events
  WHERE type = '${PR_OBSERVED}' AND pr = ?1 AND id > (SELECT max(id) FROM events WHERE type = '${PR_CLOSED}' AND pr = ?1)
`

export type ReopeningOf = (pr: number) => number | null

export function reopeningOf(db: DatabaseSync): ReopeningOf {
  return (pr) => {
    const row = db.prepare(OBSERVATION_AFTER_THE_LATEST_CLOSE).get(pr) as { id: number | null } | undefined
    return row?.id == null ? null : Number(row.id)
  }
}

export function closedKey(pr: number, reopening: number | null): string {
  return reopening === null ? `pr:${pr}:closed` : `pr:${pr}:closed:after-${reopening}`
}

export function prClosed(ts: string, closed: ClosedPr, reopening: number | null = null): BusEvent {
  const payload = {
    merged: closed.merged,
    ...(closed.branch == null ? {} : { branch: closed.branch }),
    ...(closed.commit === null ? {} : { commit: closed.commit }),
    ...(closed.mergedBy === null ? {} : { merged_by: closed.mergedBy }),
    ...(closed.mergedAt === null ? {} : { merged_at: closed.mergedAt }),
  }
  return { ts, type: PR_CLOSED, actor: NETWATCH, legacy: false, cardId: closed.cardId, pr: closed.pr, head: null, dedupeKey: closedKey(closed.pr, reopening), payload }
}

export interface PreviousObservation {
  id: number
  dedupeKey: string
  payload: string
  event?: StoredEvent
}

const nullableNumber = (value: unknown): number | null => value == null ? null : Number(value)
const nullableText = (value: unknown): string | null => value == null ? null : String(value)

export function previousObservationOf(row: Readonly<Record<string, unknown>>): PreviousObservation {
  const event: StoredEvent = { id: Number(row.id), ts: String(row.ts), type: String(row.type), card_id: nullableNumber(row.card_id), pr: nullableNumber(row.pr), head: nullableText(row.head), dedupe_key: String(row.dedupe_key), payload: String(row.payload) }
  return { id: event.id, dedupeKey: event.dedupe_key, payload: event.payload, event }
}

export interface ObservedPaths {
  paths: string[]
  pathsTruncated: boolean
}

export function pathsOfTheLastObservation(previous: PreviousObservation | null, head: string): ObservedPaths | null {
  const event = previous?.event
  if (event === undefined || event.type !== PR_OBSERVED || event.head !== head)
    return null
  const payload = declaredPart(PR_OBSERVED, payloadOf(event))
  const paths = payload.paths
  if (!Array.isArray(paths) || !paths.every(path => typeof path === 'string'))
    return null
  return { paths, pathsTruncated: payload.pathsTruncated === true }
}

export type PreviousObservationOf = (pr: number) => PreviousObservation | null

function latestObservationOfTheHead(row: string): string {
  return `(SELECT max(seen.id) FROM events AS seen WHERE seen.type = '${PR_OBSERVED}' AND seen.pr = ${row}.pr AND seen.head = ${row}.head)`
}

function redOnlyFromCancelledChecks(row: string): string {
  return `EXISTS (
    SELECT 1 FROM events AS observed WHERE observed.id = ${latestObservationOfTheHead(row)}
      AND json_extract(observed.payload, '$.ci') = 'red'
      AND json_array_length(observed.payload, '$.failed_checks') > 0
      AND json_array_length(observed.payload, '$.cancelled_checks') = json_array_length(observed.payload, '$.failed_checks')
  )`
}

function itsRerunSpent(row: string): string {
  return `EXISTS (
    SELECT 1 FROM events AS rerun WHERE rerun.type = '${CI_RERUN_REQUESTED}' AND rerun.legacy = 0 AND rerun.pr = ${row}.pr AND rerun.head = ${row}.head
  )`
}

function aRerunDueOnTheRow(row: string): string {
  return `(${redOnlyFromCancelledChecks(row)} AND NOT ${itsRerunSpent(row)})`
}

export const A_RERUN_DUE = aRerunDueOnTheRow('prs')

const A_RERUN_DUE_ON_THE_HEAD = `SELECT 1 FROM (SELECT ? AS pr, ? AS head) AS pull WHERE ${aRerunDueOnTheRow('pull')}`

export interface HeadARerunIsDueOn {
  pr: number
  card_id: number
  head: string
}

export interface PullOnCi {
  pr: number
  card_id: number | null
  head: string | null
  state: string | null
  ci: string | null
}

interface HeadOfAPr {
  pr: number | null
  head: string | null
}

function dueOnTheHead(db: DatabaseSync, pr: number, head: string): boolean {
  return db.prepare(A_RERUN_DUE_ON_THE_HEAD).get(pr, head) !== undefined
}

export function rerunDueOn(db: DatabaseSync, pull: PullOnCi | null, head: string): boolean {
  return pull !== null && pull.head === head && pull.ci === 'red' && dueOnTheHead(db, pull.pr, head)
}

function redOpenHeadOfACard(pull: PullOnCi): HeadARerunIsDueOn[] {
  return pull.state === 'open' && pull.ci === 'red' && pull.card_id !== null && pull.head !== null ? [{ pr: pull.pr, card_id: pull.card_id, head: pull.head }] : []
}

export function withTheHeadsARerunIsDueOn<Row extends HeadOfAPr>(db: DatabaseSync, pulls: readonly PullOnCi[], taken: Row[]): (Row | HeadARerunIsDueOn)[] {
  const due = pulls.flatMap(redOpenHeadOfACard).filter(row => dueOnTheHead(db, row.pr, row.head)).sort((a, b) => a.pr - b.pr)
  return [...taken, ...due.filter(row => !taken.some(each => each.pr === row.pr && each.head === row.head))]
}
