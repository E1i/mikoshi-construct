import type { ByCard, CardBus, CardBusEvent } from '../../core/card/card-reads.js'
import { CARD_TURNS } from '../../core/card/card-reads.js'
import { CARD_ADMITTED, CARD_STOPPED, QUESTION_AGENT, UPDATE_DONE } from '../../core/events/events.js'

export interface QuestionPr {
  pr: number
  card_id: number | null
  head: string | null
  state: string | null
}

export interface QuestionReads extends Pick<CardBus, 'events' | 'lastPer' | 'linkedPrs' | 'cardBodyLanes' | 'downgradeWaitOpenOn'> {
  prOf: (pr: number) => QuestionPr | null
  heldByADependency: (pr: QuestionPr) => boolean
  cardBodyOf: (cardId: number) => string | null
}

export interface QuestionExclusions {
  windowWho: string
  launchStopKey: string
}

export interface QuestionCandidate {
  card_id: number
  pr: number | null
  head: string | null
  stop: number
  card_body: string | null
}

const BY_CARD: ByCard = 'card_id'
const OPEN_PR = 'open'
const TURNS_WITH_UPDATES = [...CARD_TURNS, UPDATE_DONE]

function isATurn(event: CardBusEvent): boolean {
  return event.type !== UPDATE_DONE || ((event.data?.clean === true || event.data?.clean === 1) && (event.data.to ?? null) !== null)
}

function standsLast(reads: QuestionReads, card: number, stop: CardBusEvent): boolean {
  return !reads.events({ card, types: TURNS_WITH_UPDATES, since: stop.id }).some(isATurn)
}

function widenValues(widen: unknown): unknown[] {
  return typeof widen === 'object' && widen !== null ? Object.values(widen) : [widen]
}

function asksToWidenTheTouches(stop: CardBusEvent): boolean {
  return widenValues(stop.data?.widen).some(path => typeof path === 'string' && path !== '')
}

function askedTheSameQuestionJustBefore(reads: QuestionReads, card: number, stop: CardBusEvent): boolean {
  const before = reads.events({ card, types: TURNS_WITH_UPDATES, before: stop.id, newestFirst: true }).find(isATurn)
  return before?.type === CARD_STOPPED && before.data?.reason === QUESTION_AGENT
    && JSON.stringify(before.data.detail ?? null) === JSON.stringify(stop.data?.detail ?? null)
}

function theWindowAmendsTheCardFirst(reads: QuestionReads, card: number, stop: CardBusEvent): boolean {
  return (asksToWidenTheTouches(stop) || askedTheSameQuestionJustBefore(reads, card, stop))
    && reads.events({ card, types: [CARD_ADMITTED], since: stop.id, limit: 1 }).length === 0
}

export function questionCandidatesOn(reads: QuestionReads, { windowWho, launchStopKey }: QuestionExclusions): QuestionCandidate[] {
  const prOfCard = reads.linkedPrs()
  const windowCards = new Set(reads.cardBodyLanes().flatMap(body => body.who === windowWho ? [body.card_id] : []))
  return reads.lastPer(BY_CARD, { types: [CARD_STOPPED], withCard: true }).flatMap((stop): QuestionCandidate[] => {
    const card = stop.card_id
    if (card === null || stop.data?.reason !== QUESTION_AGENT || windowCards.has(card) || (stop.pr === null && stop.dedupe_key.startsWith(launchStopKey)))
      return []
    const number = stop.pr ?? prOfCard.get(card) ?? null
    const pr = number === null ? null : reads.prOf(number)
    if ((pr !== null && pr.state !== OPEN_PR) || !standsLast(reads, card, stop) || theWindowAmendsTheCardFirst(reads, card, stop) || reads.downgradeWaitOpenOn(card) || (pr !== null && reads.heldByADependency(pr)))
      return []
    return [{ card_id: card, pr: number, head: pr?.head ?? stop.head, stop: stop.id, card_body: reads.cardBodyOf(card) }]
  }).sort((a, b) => a.card_id - b.card_id)
}
