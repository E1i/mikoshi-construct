import type { WaitGround } from '../core/bus-contract.js'
import type { CardBus, CardBusEvent, CardBusEventsQuery, EitherJournal } from '../core/card-reads.js'
import type { FoldOver, WaitClosing, WaitRows } from '../core/card-wait-rows.js'
import type { StoredEvent } from '../core/stored-event.js'
import { riskOf } from '../../src/card/risk.js'
import { ownersAuthorityUnder, windowDecisionOf } from '../core/bus-contract.js'
import { AMENDING_SOURCES, CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../core/card-automaton.js'
import { DOWNGRADE_WAIT_PREFIX, downgradeWaitId, isDowngradeWait } from '../core/downgrade-wait.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DROPPED, CARD_MOVED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, DECISION_RECORDED, DECISIONS_CUT_OVER, DECISIONS_IMPORTED, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, REJECTED, WITNESS_DOWNGRADE } from '../core/events.js'
import { ADMIT_COMMAND } from '../core/owner-commands.js'
import { parseQuestion } from '../core/question.js'
import { isOwnerWaitNeed, OPEN_WAIT, OWNER_WAIT_NEEDS, payloadOf, reject, WAIT_ID } from '../core/stored-event.js'
import { cardIdOf, positiveInteger } from '../ports/identifier-shapes.js'

export const ownersAuthorityOver = ownersAuthorityUnder(file => riskOf(file).level)

export function windowDecisionOfTheCard(ground: WaitGround): string | null {
  return windowDecisionOf(ground, ownersAuthorityOver)
}

export interface CardWaitParts {
  waits: WaitRows
  archiveSpentDecisions: () => void
  prRow: (pr: number) => { card_id: number | null } | undefined
  prsOfCard: (cardId: number) => readonly number[]
  foldCard: (event: StoredEvent) => void
  foldCardBody: (event: StoredEvent) => void
  amendLeavesTheWidenOfTheWaitUncovered: (cardId: number, waitOpened: number, amend: number) => boolean
  closeWaitsOfAnEndedCard: (cardId: number | null, eventId: number) => void
}

export const CARD_TURNS = [CARD_STOPPED, CARD_ANSWERED, CARD_STARTED]

export interface StandingStop {
  id: number
  payload: Record<string, unknown>
}

export function standingStopOn(bus: Pick<CardBus, 'standingStopOf'>, cardId: number): StandingStop | null {
  return bus.standingStopOf(cardId)
}

export type EndedCardWaitsBus = Pick<CardBus, 'cardsWithAState' | 'openWaitsOfCard' | 'append'>

export interface OwnerWaitFacts {
  id: string
  need: string
  card: number | null
  pr: number | null
}

export interface DecisionAnswer {
  answer: string
  scope: string
  commands: readonly string[]
  named: readonly string[]
}

export interface OwnerWaitParts {
  waits: WaitRows
  commandOf: (wait: OwnerWaitFacts, asked: string | null) => string
  foldDecision: (event: StoredEvent) => void
  answersOfTheDecisions: (eventId: number) => readonly DecisionAnswer[]
  closeWaitsOfAnEndedCard: (cardId: number | null, eventId: number) => void
  eventsOf: (query: CardBusEventsQuery) => CardBusEvent[]
  latestIdOf: (type: string) => number | null
  endAfterTheWaitOpened: (wait: { card: number | null, pr: number | null, openedAt: string }) => string | null
  waitClosedBefore: (id: string, eventId: number) => boolean
}

const EITHER_JOURNAL: EitherJournal = 'either'

export function filled(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function optional<T>(payload: Record<string, unknown>, field: string, read: (value: unknown) => T | null): T | null {
  const value = payload[field]
  return value === undefined || value === null ? null : read(value) ?? reject(`${field} is not valid: ${JSON.stringify(value)}`)
}

function busNamesTheAction(need: string, command: string | null, pr: number | null): boolean {
  if (need === 'merge')
    return pr !== null
  return command !== null || (need === 'decision' && pr !== null)
}

type WaitReason = Parameters<WaitRows['standingBeside']>[0]

function refusedAsStanding(waits: WaitRows, reason: WaitReason, refuse: (why: string) => never): void {
  const standing = waits.standingBeside(reason)
  if (standing === null)
    return
  refuse(standing.sameId ? `${reason.id} is already opened` : `the same reason is already open on card #${reason.card} as ${standing.id}`)
}

function foldOwnerWaitOpened(parts: OwnerWaitParts, event: StoredEvent): void {
  const payload = payloadOf(event)
  const id = typeof payload.id === 'string' && WAIT_ID.test(payload.id) ? payload.id : reject('id is not Q<N>')
  const refuse = (why: string): never => reject(`${id} is refused: ${why}`)
  const need = isOwnerWaitNeed(payload.need) ? payload.need : refuse(`need is not one of ${OWNER_WAIT_NEEDS.join(' | ')}`)
  const text = filled(payload.text) ?? refuse('text is empty')
  const command = optional(payload, 'command', filled)
  const card = optional(payload, 'card', positiveInteger)
  const pr = optional(payload, 'pr', positiveInteger)
  if (need === 'command' && command === null)
    refuse('a command wait names no command')
  if (optional(payload, 'request', positiveInteger) === null && !busNamesTheAction(need, command, pr))
    refuse(`the bus names no owner action for this ${need}: a finding for the backlog, not an owner wait`)
  refusedAsStanding(parts.waits, { id, card, need, text, prefix: 'Q' }, refuse)
  parts.waits.open({ id, need, text, command: parts.commandOf({ id, need, card, pr }, command), card, pr }, event)
  const answer = parts.endAfterTheWaitOpened({ card, pr, openedAt: event.ts })
  if (answer !== null)
    parts.waits.close(id, { answer, event: event.id })
}

function closedAsItOpened(id: string, parts: OwnerWaitParts): boolean {
  const [opened] = parts.eventsOf({ types: [OWNER_WAIT_OPENED], keys: [`${OWNER_WAIT_OPENED}:${id}`], limit: 1 })
  return opened !== undefined && parts.waitClosedBefore(id, opened.id + 1)
}

function refusedOpening(id: string, parts: OwnerWaitParts): boolean {
  return parts.eventsOf({ types: [REJECTED], keys: [`${REJECTED}:${OWNER_WAIT_OPENED}:${id}`], limit: 1 }).length > 0
}

function foldOwnerWaitClosed(parts: OwnerWaitParts, event: StoredEvent): void {
  const payload = payloadOf(event)
  const id = typeof payload.id === 'string' && (WAIT_ID.test(payload.id) || isDowngradeWait(payload.id)) ? payload.id : reject(`id is not Q<N> or ${DOWNGRADE_WAIT_PREFIX}<N>`)
  const answer = filled(payload.answer) ?? reject('answer is empty')
  const state = parts.waits.stateOf(id)
  if (state === null && refusedOpening(id, parts))
    return
  if (state === null)
    reject(`${id} was never opened`)
  if (state !== OPEN_WAIT && !closedAsItOpened(id, parts))
    reject(`${id} is already closed`)
  parts.waits.close(id, { answer, event: event.id })
}

function downgradeTextsOf(questions: unknown, actions: readonly unknown[]): string[] {
  const parsed = Array.isArray(questions) ? questions.map(parseQuestion) : [{ record: { text: actions.join('; ') } }]
  return parsed.map(each => 'record' in each ? each.record.text : reject(`a witness downgrade asks a question the contract refuses: ${each.refused.join('; ')}`))
}

function foldWitnessDowngradeWait(parts: OwnerWaitParts, event: StoredEvent): void {
  const payload = payloadOf(event)
  if (payload.reason !== WITNESS_DOWNGRADE)
    return
  const card = event.card_id ?? reject('a witness downgrade names no card')
  const actions = Array.isArray(payload.actions) ? payload.actions.map(filled) : []
  if (actions.length === 0 || actions.includes(null) || (Array.isArray(payload.questions) && payload.questions.length !== actions.length))
    reject('a witness downgrade names no action for the owner')
  const asked = downgradeTextsOf(payload.questions, actions).map((text, at, { length }) => ({ id: downgradeWaitId(event.id, at + 1, length), card, need: 'decision', text, prefix: DOWNGRADE_WAIT_PREFIX }))
  const fresh = asked.filter(wait => parts.waits.standingBeside(wait) === null)
  if (fresh.length === 0)
    refusedAsStanding(parts.waits, asked[0]!, why => reject(`${asked[0]!.id} is refused: ${why}`))
  for (const { id, need, text } of fresh)
    parts.waits.open({ id, need, text, command: parts.commandOf({ id, need, card, pr: null }, null), card, pr: null }, event)
  parts.closeWaitsOfAnEndedCard(card, event.id)
}

function waitsOpenedForTheCommands(commands: readonly string[], parts: OwnerWaitParts): number[] {
  if (commands.length === 0)
    return []
  return parts.eventsOf({ types: [OWNER_WAIT_OPENED], legacy: EITHER_JOURNAL }).filter(opened => typeof opened.data?.command === 'string' && commands.includes(opened.data.command)).map(opened => opened.id)
}

function closeWaitsTheDecisionsAnswer(parts: OwnerWaitParts, event: StoredEvent): void {
  for (const { answer, scope, named, commands } of parts.answersOfTheDecisions(event.id))
    parts.waits.closeAnswered({ scope, named, openedBy: waitsOpenedForTheCommands(commands, parts) }, { answer, event: event.id })
}

function foldDecisionClosingWaits(parts: OwnerWaitParts, event: StoredEvent): void {
  parts.foldDecision(event)
  const cutOver = parts.latestIdOf(DECISIONS_CUT_OVER)
  if (cutOver !== null && event.id < cutOver)
    closeWaitsTheDecisionsAnswer(parts, event)
}

export const OWNER_WAIT_FOLDS: Readonly<Record<string, FoldOver<OwnerWaitParts>>> = {
  [OWNER_WAIT_OPENED]: foldOwnerWaitOpened,
  [OWNER_WAIT_CLOSED]: foldOwnerWaitClosed,
  [CARD_WAITING]: foldWitnessDowngradeWait,
  [DECISION_RECORDED]: foldDecisionClosingWaits,
  [DECISIONS_IMPORTED]: foldDecisionClosingWaits,
}

const ENDED_CARD_STATES: ReadonlySet<string | null> = new Set([MERGED_CARD, CLOSED_CARD, DROPPED_CARD])

function endedCardAnswer(cardId: number, state: string | null): string {
  return `card #${cardId} ${state}`
}

export interface EndedCardBus extends Pick<CardBus, 'cardStatesAmong'> {
  closeOpenWaitsOfCard: (cardId: number, answer: string, eventId: number) => void
}

export function closeWaitsOfAnEndedCardOn(bus: EndedCardBus, cardId: number | null, eventId: number): void {
  if (cardId === null)
    return
  const state = bus.cardStatesAmong([cardId]).get(cardId) ?? null
  if (ENDED_CARD_STATES.has(state))
    bus.closeOpenWaitsOfCard(cardId, endedCardAnswer(cardId, state), eventId)
}

export interface WaitsBeforeTheEnd extends Pick<OwnerWaitParts, 'endAfterTheWaitOpened'> {
  waits: Pick<WaitRows, 'openNow' | 'close'>
}

export function closeWaitsOpenedBeforeTheEndOn({ waits, endAfterTheWaitOpened }: WaitsBeforeTheEnd): void {
  for (const { id, card, pr, openedAt, event } of waits.openNow()) {
    const answer = endAfterTheWaitOpened({ card, pr, openedAt })
    if (answer !== null)
      waits.close(id, { answer, event })
  }
}

function openWaitsOfEndedCards(bus: EndedCardWaitsBus): { id: string, card_id: number, state: string }[] {
  return [...bus.cardsWithAState()]
    .filter(([, state]) => ENDED_CARD_STATES.has(state))
    .flatMap(([card, state]) => bus.openWaitsOfCard(card).map(wait => ({ id: wait.id, card_id: card, state })))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export function closeWaitsOfEndedCardsOn(bus: EndedCardWaitsBus, ts: string): string[] {
  const waits = openWaitsOfEndedCards(bus)
  for (const wait of waits)
    bus.append({ ts, type: OWNER_WAIT_CLOSED, actor: 'reducer', cardId: wait.card_id, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${wait.id}:card-${wait.state}`, payload: { id: wait.id, answer: endedCardAnswer(wait.card_id, wait.state) }, legacy: false })
  return waits.map(wait => wait.id)
}

function foldEndingTheWaitsOfAnEndedCard(parts: CardWaitParts, event: StoredEvent): void {
  parts.foldCard(event)
  parts.closeWaitsOfAnEndedCard(event.card_id, event.id)
  parts.archiveSpentDecisions()
}

function checkTheChildrenADropNames(event: StoredEvent): void {
  const { children, reason } = payloadOf(event)
  if (children === undefined)
    return
  if (!Array.isArray(children) || children.length === 0 || children.some(child => typeof child !== 'number' || cardIdOf(child) === null || child === event.card_id))
    reject('children is not a list of card numbers other than the dropped card')
  if (filled(reason) === null)
    reject('a drop naming children names no reason')
}

function closeWaitsOnThePrsOfADroppedCard(parts: CardWaitParts, event: StoredEvent): void {
  if (event.card_id !== null)
    parts.waits.closeOnPrsOfTheDroppedCard(event.card_id, parts.prsOfCard(event.card_id), { answer: endedCardAnswer(event.card_id, DROPPED_CARD), event: event.id })
}

function foldDropNamingItsChildren(parts: CardWaitParts, event: StoredEvent): void {
  checkTheChildrenADropNames(event)
  parts.foldCard(event)
  parts.closeWaitsOfAnEndedCard(event.card_id, event.id)
  closeWaitsOnThePrsOfADroppedCard(parts, event)
  parts.archiveSpentDecisions()
}

const AMEND_COMMAND = `${ADMIT_COMMAND} `
const SINCE_THE_FIRST_EVENT = 0

function closeDecisionWaitsTheAmendAnswers(parts: CardWaitParts, event: StoredEvent, amended: WaitClosing): void {
  const cardId = event.card_id
  if (!AMENDING_SOURCES.has(payloadOf(event).source) || cardId === null)
    return
  if (!parts.amendLeavesTheWidenOfTheWaitUncovered(cardId, SINCE_THE_FIRST_EVENT, event.id))
    parts.waits.closeDecisionsBefore(cardId, amended)
}

function foldAdmittedWithBody(parts: CardWaitParts, event: StoredEvent): void {
  const amended = { answer: `card #${event.card_id} amended`, event: event.id }
  parts.foldCard(event)
  parts.foldCardBody(event)
  parts.waits.closeNamedBefore(event.card_id, DOWNGRADE_WAIT_PREFIX, { answer: `card #${event.card_id} admitted`, event: event.id })
  parts.waits.closeCommandsBefore(event.card_id, AMEND_COMMAND, amended)
  closeDecisionWaitsTheAmendAnswers(parts, event, amended)
}

export function closeTheWaitsOfAClosedPr(parts: CardWaitParts, event: StoredEvent): void {
  const pr = event.pr ?? reject(`${event.type} needs a pr`)
  const merged = payloadOf(event).merged === true
  parts.waits.closeMergesOfPr(pr, { answer: `PR #${pr} ${merged ? 'merged' : 'closed'}`, event: event.id })
  parts.closeWaitsOfAnEndedCard(parts.prRow(pr)?.card_id ?? null, event.id)
  parts.archiveSpentDecisions()
}

export const CARD_WAIT_FOLDS: Readonly<Record<string, FoldOver<CardWaitParts>>> = {
  [MERGE_DONE]: foldEndingTheWaitsOfAnEndedCard,
  [CARD_CLOSED]: foldEndingTheWaitsOfAnEndedCard,
  [CARD_MOVED]: foldEndingTheWaitsOfAnEndedCard,
  [CARD_DROPPED]: foldDropNamingItsChildren,
  [CARD_ADMITTED]: foldAdmittedWithBody,
}
