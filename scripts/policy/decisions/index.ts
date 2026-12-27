import type { CardStates, DecisionEnd, DecisionReads, DecisionRepository, InForceRow, OwnerDecision, ScopedDecision } from '../../core/decision-tables.js'
import type { StoredEvent } from '../../core/stored-event.js'
import type { DecisionRow, DecisionsPort, OwnerWords } from './decisions.js'
import { DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_IMPORTED } from '../../core/events.js'
import { OWNER } from '../../core/inbox.js'
import { payloadOf, reject, Rejection } from '../../core/stored-event.js'
import { DECISIONS_FILE, termOf, withoutSource } from './decisions.js'

export type InForceDecision = ScopedDecision

export const DROPPED_BY_THE_OWNER = 'dropped'

interface RecordedWords {
  decisionId: number
  text: string
  cards: number[]
  supersedes: number[]
  release: string | null
  standing: boolean
}

export interface RecordedDecision extends RecordedWords {
  eventId: number
  recordedAt: string
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function recordDecision(decisions: Pick<DecisionRepository, 'record'>, decision: OwnerDecision): void {
  if (!decisions.record(decision))
    throw new Error(`${DECISION_RECORDED}:${decision.decisionId} is already in the bus`)
}

const WAIT_ID_IN_TEXT = /\b(?:Q\d+|W\d+(?:\.\d+)?)\b/g

export function waitsTheDecisionNames(decisions: Pick<DecisionRepository, 'waitIdsAmong'>, text: string): string[] {
  return decisions.waitIdsAmong(text.match(WAIT_ID_IN_TEXT) ?? [])
}

function numbersOf(payload: Record<string, unknown>, field: string): number[] {
  const numbers = payload[field]
  return Array.isArray(numbers) && numbers.every(isPositiveInteger) ? numbers : reject(`${field} is not a list of numbers`)
}

function scopeOf(payload: Record<string, unknown>): number[] {
  return numbersOf(payload, 'scope')
}

const CARD_NUMBER_IN_TEXT = /#(\d+)\b/g

function cardsTheTextNames(text: string): number[] {
  return [...text.matchAll(CARD_NUMBER_IN_TEXT)].map(match => Number(match[1]))
}

type EndedCards = Pick<DecisionRepository, 'cardEnded'>

function aCardTheTextNamesHasNotEnded(states: CardStates, named: readonly number[], decisions: EndedCards): boolean {
  return named.some(cardId => states.has(cardId) && !decisions.cardEnded(states.get(cardId) ?? null))
}

function everyCardEnded(states: CardStates, cardIds: readonly number[], decisions: EndedCards): boolean {
  return cardIds.every(cardId => states.has(cardId) && decisions.cardEnded(states.get(cardId) ?? null))
}

type CardEndReads = Pick<DecisionRepository, 'cardStates' | 'cardEnded'>

function statesOf(decisions: CardEndReads, cardIds: readonly number[]): CardStates {
  return cardIds.length === 0 ? new Map() : decisions.cardStates([...new Set(cardIds)])
}

function spentByTheirCards(decisions: CardEndReads, rows: readonly InForceRow[]): ReadonlySet<number> {
  const scoped = rows.filter(row => row.cards.length > 0)
  const states = statesOf(decisions, scoped.flatMap(row => row.cards))
  const ended = scoped.filter(row => everyCardEnded(states, row.cards, decisions)).map(row => ({ decisionId: row.decisionId, named: cardsTheTextNames(row.text) }))
  const statesOfTheNamed = statesOf(decisions, ended.flatMap(row => row.named))
  return new Set(ended.filter(row => !aCardTheTextNamesHasNotEnded(statesOfTheNamed, row.named, decisions)).map(row => row.decisionId))
}

function recordedWordsOf(payload: Record<string, unknown>): RecordedWords {
  if (payload.source !== OWNER)
    reject(`source is not ${OWNER}`)
  return {
    decisionId: isPositiveInteger(payload.decision_id) ? payload.decision_id : reject('decision_id is not a positive integer'),
    text: typeof payload.text === 'string' && payload.text.trim() !== '' ? payload.text : reject('text is empty'),
    cards: scopeOf(payload),
    supersedes: payload.supersedes === undefined ? [] : numbersOf(payload, 'supersedes'),
    release: payload.release === undefined ? null : typeof payload.release === 'string' && payload.release !== '' ? payload.release : reject('release is not a plan id'),
    standing: payload.standing === true,
  }
}

function recordedBefore(decisions: Pick<DecisionRepository, 'recordedByTheOwner'>, decisionId: number, eventId: number): boolean {
  return decisions.recordedByTheOwner({ before: eventId, mentions: `"decision_id":${decisionId}` }).flatMap(recordedDecisionOf).some(decision => decision.decisionId === decisionId)
}

function foldDecisionRecorded(decisions: DecisionRepository, event: StoredEvent): void {
  const actor = decisions.actorOf(event.id)
  if (actor !== OWNER)
    reject(`${DECISION_RECORDED} is the owner's, not ${actor}'s`)
  const { decisionId, text, cards, supersedes, release, standing } = recordedWordsOf(payloadOf(event))
  if (decisions.holds(decisionId) || recordedBefore(decisions, decisionId, event.id))
    reject(`D-${decisionId} is already recorded`)
  decisions.insert({ decisionId, text, cards, source: OWNER, eventId: event.id, until: termOf(text).until, supersedes, release, standing })
  for (const target of supersedes)
    decisions.remove(target)
}

function supersededBefore(decisions: Pick<DecisionRepository, 'recordedByTheOwner'>, eventId: number): number[] {
  return firstEventOfEachDecision(decisions.recordedByTheOwner({ before: eventId }).flatMap(recordedDecisionOf)).flatMap(decision => decision.supersedes)
}

function importedOf(entry: unknown): InForceDecision {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
    reject('a decision is not an object')
  const fields = entry as Record<string, unknown>
  return {
    decisionId: isPositiveInteger(fields.decision_id) ? fields.decision_id : reject('decision_id is not a positive integer'),
    text: typeof fields.text === 'string' && fields.text.trim() !== '' ? fields.text : reject('text is empty'),
    cards: scopeOf(fields),
  }
}

function sameDecision(held: InForceDecision | undefined, imported: InForceDecision): boolean {
  return held !== undefined && held.text === imported.text && JSON.stringify(held.cards) === JSON.stringify(imported.cards)
}

function foldDecisionsImported(decisions: DecisionRepository, event: StoredEvent): void {
  const actor = decisions.actorOf(event.id)
  if (actor !== decisions.netwatch)
    reject(`${DECISIONS_IMPORTED} is ${decisions.netwatch}'s, not ${actor}'s`)
  if (decisions.projectedBefore(event.id))
    return
  const listed = payloadOf(event).decisions
  const imported = Array.isArray(listed) ? listed.map(importedOf) : reject('decisions is not a list')
  if (new Set(imported.map(decision => decision.decisionId)).size !== imported.length)
    reject('a decision_id is listed twice')
  const held = new Map(inForceDecisions(decisions).map(decision => [decision.decisionId, decision]))
  const kept = new Set(imported.filter(decision => sameDecision(held.get(decision.decisionId), decision)).map(decision => decision.decisionId))
  const retired = new Set([...supersededBefore(decisions, event.id), ...decisions.expiredNumbers(event.id)])
  for (const decisionId of held.keys()) {
    if (!kept.has(decisionId))
      decisions.remove(decisionId)
  }
  for (const { decisionId, text, cards } of imported.filter(entry => !kept.has(entry.decisionId) && !retired.has(entry.decisionId)))
    decisions.putInForce({ decisionId, text, cards, source: DECISIONS_FILE, eventId: event.id, until: termOf(text).until })
}

function foldDecisionExpired(decisions: DecisionRepository, event: StoredEvent): void {
  const actor = decisions.actorOf(event.id)
  const { decision_id: decisionId, reason } = payloadOf(event)
  const writer = reason === DROPPED_BY_THE_OWNER ? OWNER : decisions.netwatch
  if (actor !== writer)
    reject(`${DECISION_EXPIRED} is ${writer}'s, not ${actor}'s`)
  if (!isPositiveInteger(decisionId))
    reject('decision_id is not a positive integer')
  decisions.remove(decisionId)
}

export function inForceDecisions(decisions: Pick<DecisionReads, 'inForce'>): InForceDecision[] {
  return decisions.inForce().map(({ decisionId, text, cards }) => ({ decisionId, text, cards }))
}

function termHasPassed(row: InForceRow, now: Date): boolean {
  const until = row.until ?? termOf(row.text).until
  return until !== null && Date.parse(until) <= now.getTime()
}

export function expireDecisions(decisions: Pick<DecisionRepository, 'inForce' | 'expire' | 'closedReleases' | 'cardStates' | 'cardEnded'>, now: Date): void {
  const rows = decisions.inForce()
  const released = new Set(rows.some(row => row.release !== undefined) ? decisions.closedReleases() : [])
  const spent = spentByTheirCards(decisions, rows)
  const endOf = (row: InForceRow): DecisionEnd | null => {
    if (termHasPassed(row, now))
      return 'until'
    if (row.release !== undefined && released.has(row.release))
      return 'release'
    return spent.has(row.decisionId) ? 'cards' : null
  }
  for (const row of rows) {
    const end = endOf(row)
    if (end !== null)
      decisions.expire(now.toISOString(), row.decisionId, end)
  }
}

function recordedDecisionOf(event: StoredEvent): RecordedDecision[] {
  try {
    return [{ ...recordedWordsOf(payloadOf(event)), eventId: event.id, recordedAt: event.ts }]
  }
  catch (error) {
    if (error instanceof Rejection)
      return []
    throw error
  }
}

function firstEventOfEachDecision(decisions: RecordedDecision[]): RecordedDecision[] {
  const given = new Set<number>()
  return decisions.filter((decision) => {
    if (given.has(decision.decisionId))
      return false
    given.add(decision.decisionId)
    return true
  })
}

export function decisionHistory(decisions: Pick<DecisionRepository, 'recordedByTheOwner'>): RecordedDecision[] {
  return firstEventOfEachDecision(decisions.recordedByTheOwner().flatMap(recordedDecisionOf))
}

export function recordedNumbers(decisions: Pick<DecisionRepository, 'numbers' | 'recordedByTheOwner' | 'importedNumbers'>): number[] {
  return [...new Set([...decisions.numbers(), ...decisionHistory(decisions).map(decision => decision.decisionId), ...decisions.importedNumbers().filter(isPositiveInteger)])]
}

export function decisionRows(decisions: Pick<DecisionRepository, 'rows' | 'recordedByTheOwner'>): DecisionRow[] {
  const ownDate = new Map(decisionHistory(decisions).map(decision => [decision.decisionId, decision.recordedAt]))
  return decisions.rows().map(row => ({
    number: row.decisionId,
    text: row.text,
    cards: row.cards,
    release: row.release,
    standing: row.standing,
    until: row.until,
    written: row.source === OWNER,
    recordedAt: ownDate.get(row.decisionId) ?? row.ts,
  }))
}

export const DECISION_FOLDS: Readonly<Record<string, (decisions: DecisionRepository, event: StoredEvent) => void>> = {
  [DECISION_RECORDED]: foldDecisionRecorded,
  [DECISIONS_IMPORTED]: foldDecisionsImported,
  [DECISION_EXPIRED]: foldDecisionExpired,
}

export class BusDecisions implements DecisionsPort {
  constructor(private readonly decisions: Pick<DecisionReads, 'inForce'>) {}

  inForce(): readonly OwnerWords[] {
    return this.decisions.inForce().map(row => ({ decisionId: row.decisionId, words: withoutSource(row.text), cards: row.cards, written: row.source === OWNER }))
  }
}
