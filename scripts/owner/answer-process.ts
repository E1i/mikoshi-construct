import type { OwnerWaitRow } from '../core/card/card-reads.js'
import type { CardAction } from '../core/command-registry/owner-commands.js'
import type { Invoker } from './channel.js'
import { isDowngradeWait } from '../core/card/downgrade-wait.js'
import { cardTargetOf, consumerDecisionCommand, GENERAL_DECISION_TARGET, OWNER_ANSWER_START, STANDING_FLAG } from '../core/command-registry/consumer-commands.js'
import { CARD_ACTIONS, cardActionOf, ownerMoveAnswerLine, ownerMoveCommand, ownerOptionForm } from '../core/command-registry/owner-commands.js'
import { ANSWER_SOURCE } from '../core/decisions/inbox.js'
import { hasNoEnd, noEndRefusal, OWNER_SOURCE } from '../policy/decisions/decisions.js'
import { asksForHelp, sayToOwnerChannel } from './channel.js'
import { REFUSED_EXIT, refusedOutsideTheOwner } from './say.js'

export const PREFIX = '[owner:answer] '
export const ANSWER_SESSION = 'owner-answer'
const A_WAIT = /^Q\d+$/
const A_CARD = /^#?(\d+)$/
const A_BOUND_CARD = /^#(\d+)$/
const AN_OPTION = /^\d+$/
const TYPOGRAPHIC_QUOTES_AT_ENDS = /^[«»“”‘’\s]+|[«»“”‘’\s]+$/g

export const USAGE = `usage: ${ownerOptionForm('Q<N>')} | ${OWNER_ANSWER_START} #<card> ${CARD_ACTIONS.join('|')} [comment] | ${OWNER_ANSWER_START} ${GENERAL_DECISION_TARGET} #<card>|${STANDING_FLAG} <the owner's words, quotes optional>`

const MOVE_EFFECTS: Readonly<Record<CardAction, string>> = {
  launch: 'bus:run queues the launch of the card on its next tick, or refuses with why',
  takeover: 'bus:run hands the card to the window on its next tick, or refuses with why',
  stop: 'bus:run ends the live session of the card and its process group on its next tick, keeps its tree with the uncommitted changes, and records the stop, or refuses with why',
  drop: 'bus:run drops the card on its next tick and its number stays taken, or refuses with why: a card that has ended is not dropped, and a card with a live session is stopped first',
}

export type WindowRequest = (ts: string, session: string, request: Record<string, unknown>) => number
type OptionSaid = { refused: readonly string[] } | { line: string, record: object }

export interface OwnerAnswerReads {
  openWaitOf: (id: string) => OwnerWaitRow | null
  openWaitsOfCard: (cardId: number) => readonly OwnerWaitRow[]
}

export interface OwnerAnswerBus {
  answers: OwnerAnswerReads
  toWindow: WindowRequest
  optionSaid: (id: string, option: string, comment: string) => OptionSaid
}

export interface OwnerAnswerParts {
  invoker: Invoker
  withBus: (run: (bus: OwnerAnswerBus, channel: string) => number) => number
  now: () => Date
  out: (line: string) => void
  err: (line: string) => void
}

interface DecisionTarget {
  general: true
  card: number | null
  standing: boolean
}

type Target = { id: string } | { card: number } | DecisionTarget

interface Asked {
  target: Target
  word: string
  comment: string
}

interface Said {
  written: (line: string, request: Record<string, unknown>) => number
  out: (line: string) => void
}

export function ownerWordsOf(said: readonly string[]): string {
  return said.join(' ').replace(TYPOGRAPHIC_QUOTES_AT_ENDS, '')
}

function decisionAsked(given: readonly string[]): Asked | null {
  const said = given.filter(word => word !== STANDING_FLAG)
  const bound = said.length > 1 ? A_BOUND_CARD.exec(said[0]!) : null
  const words = ownerWordsOf(bound === null ? said : said.slice(1))
  return words === '' ? null : { target: { general: true, card: bound === null ? null : Number(bound[1]), standing: said.length < given.length }, word: words, comment: '' }
}

function answerAsked([named = '', ...said]: readonly string[]): Asked | null {
  if (named === GENERAL_DECISION_TARGET)
    return decisionAsked(said)
  const card = A_CARD.exec(named)
  const target = A_WAIT.test(named) || isDowngradeWait(named) ? { id: named } : card === null ? null : { card: Number(card[1]) }
  const [word = '', ...comment] = said
  return target === null || ownerWordsOf([word]) === '' ? null : { target, word, comment: ownerWordsOf(comment) }
}

function decided(said: Said, { card, standing }: DecisionTarget, words: string): number {
  const { written, out } = said
  const text = `${OWNER_SOURCE} ${words}`
  if (hasNoEnd(text, { cards: card === null ? [] : [card], release: null, standing, until: null }))
    return refused(said, [noEndRefusal(consumerDecisionCommand(words))])
  const request = written(words, { kind: 'decisions:add', text, from: ANSWER_SOURCE, cards: card === null ? [] : [cardTargetOf(card)], supersedes: [], ...(standing ? { standing } : {}) })
  const bound = card === null ? 'a general decision bound to no card or wait' : `a decision bound to card ${cardTargetOf(card)}`
  out(`${PREFIX}window.request ${request} (decisions:add) written with the owner's word as ${bound}; bus:run records it on its next tick with window.request.done, or answers window.request.refused with the reason`)
  return 0
}

function refused({ out }: Said, lines: readonly string[]): number {
  lines.forEach(line => out(`${PREFIX}${line}`))
  return 2
}

function optionAnswered(said: Said, id: string, answer: OptionSaid): number {
  if ('refused' in answer)
    return refused(said, answer.refused)
  const request = said.written(answer.line, { kind: 'owner.answer', id, answer: answer.record, from: ANSWER_SOURCE })
  said.out(`${PREFIX}window.request ${request} (owner.answer ${id}) written with the owner's option; bus:run makes the move of the option on its next tick with window.request.done, or answers window.request.refused with the reason`)
  return 0
}

function moveRequested(written: Said['written'], action: CardAction, card: number, reason: string): number {
  return written(ownerMoveCommand(action, card), { kind: `owner.${action}`, card, ...(reason === '' ? {} : { reason }), from: ANSWER_SOURCE })
}

function writingTo(channel: string, toWindow: WindowRequest, now: Date): Said['written'] {
  return (line, request) => {
    sayToOwnerChannel(channel, line, now)
    return toWindow(now.toISOString(), ANSWER_SESSION, request)
  }
}

export function ownerDropAsked(toWindow: WindowRequest, channel: string, now: Date, card: number, reason: string): number {
  return moveRequested(writingTo(channel, toWindow, now), 'drop', card, reason)
}

function cardMoved(said: Said, action: CardAction, card: number, comment: string): number {
  if (action === 'drop' && comment === '')
    return refused(said, [`a drop needs its reason: ${ownerMoveAnswerLine(action, card)}; nothing written`])
  const request = moveRequested(said.written, action, card, comment)
  said.out(`${PREFIX}window.request ${request} (owner.${action} ${cardTargetOf(card)}) written with the owner's word${comment === '' ? '' : ` and the reason "${comment}"`}; ${MOVE_EFFECTS[action]}`)
  return 0
}

function noAction(said: Said, card: number, waits: readonly string[]): number {
  return refused(said, [
    `${cardTargetOf(card)} takes one action as a word of its own, one of ${CARD_ACTIONS.join(', ')}, and then a comment; words move nothing; nothing written`,
    ...waits.map(id => `${id} is open on the card; answer it with ${ownerOptionForm(id)}`),
    `a decision on the card is recorded with ${consumerDecisionCommand('<decision>', [card])}`,
  ])
}

function answerBeforeTheBus(args: readonly string[], invoker: Invoker, out: (line: string) => void, err: (line: string) => void): number | null {
  if (asksForHelp(args)) {
    out(`${PREFIX}${USAGE}`)
    return 0
  }
  if (answerAsked(args) === null) {
    out(`${PREFIX}${USAGE}`)
    return 2
  }
  return refusedOutsideTheOwner(`${PREFIX}owner:answer`, invoker, err) ? REFUSED_EXIT : null
}

export function runOwnerAnswer(args: readonly string[], { answers, toWindow, optionSaid }: OwnerAnswerBus, channel: string, now: Date, out: (line: string) => void): number {
  const asked = answerAsked(args)
  if (asked === null) {
    out(`${PREFIX}${USAGE}`)
    return 2
  }
  const said: Said = { out, written: writingTo(channel, toWindow, now) }
  const { target, word, comment } = asked
  if ('general' in target)
    return decided(said, target, word)
  if ('id' in target) {
    return answers.openWaitOf(target.id) !== null
      ? optionAnswered(said, target.id, optionSaid(target.id, word, comment))
      : refused(said, [`${target.id} is no open owner wait; nothing written`])
  }
  const action = cardActionOf(word)
  if (action !== null)
    return cardMoved(said, action, target.card, comment)
  const waits = answers.openWaitsOfCard(target.card).map(wait => wait.id)
  const [only] = waits
  if (only !== undefined && waits.length === 1 && isDowngradeWait(only) && AN_OPTION.test(word))
    return optionAnswered(said, only, optionSaid(only, word, comment))
  return noAction(said, target.card, waits)
}

export function ownerAnswerProcess(args: readonly string[], { invoker, withBus, now, out, err }: OwnerAnswerParts): number {
  return answerBeforeTheBus(args, invoker, out, err) ?? withBus((bus, channel) => runOwnerAnswer(args, bus, channel, now(), out))
}
