import type { OwnerWaitRow } from '../core/card-reads.js'
import type { AskedOwnerMove } from '../core/owner-commands.js'
import type { Invoker } from './channel.js'
import { GENERAL_DECISION_TARGET } from '../core/consumer-commands.js'
import { isDowngradeWait } from '../core/downgrade-wait.js'
import { ANSWER_SOURCE } from '../core/inbox.js'
import { mergeWaitRefusal, ownerMoveCommand, ownerMoveReasonOf, ownerOptionForm } from '../core/owner-commands.js'
import { OWNER_SOURCE } from '../policy/decisions/decisions.js'
import { asksForHelp, sayToOwnerChannel } from './channel.js'
import { REFUSED_EXIT, refusedOutsideTheOwner } from './say.js'

export const PREFIX = '[owner:answer] '
export const ANSWER_SESSION = 'owner-answer'
export const ANSWER_WORD = 'answer'
const A_WAIT = /^Q\d+$/
const A_CARD = /^#?(\d+)$/
const STOP_WORD = /^stop:\s*(\S[\s\S]*)$/i
const DROP_WORD = /^drop:\s*(\S[\s\S]*)$/i
const TYPOGRAPHIC_QUOTES_AT_ENDS = /^[«»“”‘’\s]+|[«»“”‘’\s]+$/g

export const USAGE = `usage: construct-answer <Q<N>|#<card>|${GENERAL_DECISION_TARGET}> <the owner's words, quotes optional>; a wait that asks a question takes only the number of its option: ${ownerOptionForm('Q<N>')}`

export type WindowRequest = (ts: string, session: string, request: Record<string, unknown>) => number
type OptionSaid = { refused: readonly string[] } | { line: string, record: object }

export interface OwnerAnswerReads {
  openWaitOf: (id: string) => OwnerWaitRow | null
  openWaitsOfCard: (cardId: number) => readonly OwnerWaitRow[]
  askedMoveOf: (waitId: string) => AskedOwnerMove | null
}

export interface OwnerAnswerBus {
  answers: OwnerAnswerReads
  toWindow: WindowRequest
  optionSaid: (id: string, option: string, comment: string) => OptionSaid | null
}

export interface OwnerAnswerParts {
  invoker: Invoker
  withBus: (run: (bus: OwnerAnswerBus, channel: string) => number) => number
  now: () => Date
  out: (line: string) => void
  err: (line: string) => void
}

export function answerWord(target: string, words: string): string {
  return `${ANSWER_WORD} ${target}: ${words}`
}

type Target = { id: string } | { card: number } | { general: true }

function targetOf(named: string): Target | null {
  if (named === GENERAL_DECISION_TARGET)
    return { general: true }
  if (A_WAIT.test(named) || isDowngradeWait(named))
    return { id: named }
  const card = A_CARD.exec(named)
  return card === null ? null : { card: Number(card[1]) }
}

export function stopReasonOf(words: string): string | null {
  const said = STOP_WORD.exec(words)
  return said === null ? null : said[1]!.trim()
}

export function dropReasonOf(words: string): string | null {
  const said = DROP_WORD.exec(words)
  return said === null ? null : said[1]!.trim()
}

function cardMoveAsked(channel: string, now: Date, move: 'stop' | 'drop', card: number, reason: string, toWindow: WindowRequest): number {
  sayToOwnerChannel(channel, ownerMoveCommand(move, card), now)
  return toWindow(now.toISOString(), ANSWER_SESSION, { kind: `owner.${move}`, card, reason, from: ANSWER_SOURCE })
}

function ownerDrop(channel: string, now: Date, out: (line: string) => void, card: number, reason: string, toWindow: WindowRequest): number {
  const request = cardMoveAsked(channel, now, 'drop', card, reason, toWindow)
  out(`${PREFIX}window.request ${request} (owner.drop #${card}) written with the owner's word and the reason "${reason}"; bus:run drops the card on its next tick and its number stays taken, or refuses with why: a card that has ended is not dropped, and a card with a live session is stopped first`)
  return 0
}

function ownerStop(channel: string, now: Date, out: (line: string) => void, card: number, reason: string, toWindow: WindowRequest): number {
  const request = cardMoveAsked(channel, now, 'stop', card, reason, toWindow)
  out(`${PREFIX}window.request ${request} (owner.stop #${card}) written with the owner's word and the reason "${reason}"; bus:run ends the live session of the card and its process group on its next tick, keeps its tree with the uncommitted changes, and records the stop with this reason, or refuses with why`)
  return 0
}

type WaitTarget = Exclude<Target, { general: true }>

function generalDecision(channel: string, now: Date, out: (line: string) => void, words: string, toWindow: WindowRequest): number {
  sayToOwnerChannel(channel, words, now)
  const request = toWindow(now.toISOString(), ANSWER_SESSION, { kind: 'decisions:add', text: `${OWNER_SOURCE} ${words}`, from: ANSWER_SOURCE, cards: [], supersedes: [] })
  out(`${PREFIX}window.request ${request} (decisions:add) written with the owner's word as a general decision bound to no card or wait; bus:run records it on its next tick with window.request.done, or answers window.request.refused with the reason`)
  return 0
}

function openWaitNamed(answers: OwnerAnswerReads, target: WaitTarget): OwnerWaitRow | null {
  if ('id' in target)
    return answers.openWaitOf(target.id)
  const waits = answers.openWaitsOfCard(target.card)
  return waits.length === 1 ? waits[0]! : null
}

function optionAnswered(channel: string, now: Date, out: (line: string) => void, id: string, said: OptionSaid, toWindow: WindowRequest): number {
  if ('refused' in said) {
    said.refused.forEach(line => out(`${PREFIX}${line}`))
    return 2
  }
  sayToOwnerChannel(channel, said.line, now)
  const request = toWindow(now.toISOString(), ANSWER_SESSION, { kind: 'owner.answer', id, answer: said.record, from: ANSWER_SOURCE })
  out(`${PREFIX}window.request ${request} (owner.answer ${id}) written with the owner's option; bus:run makes the move of the option on its next tick with window.request.done, or answers window.request.refused with the reason`)
  return 0
}

function ownerMoveAnswered(channel: string, now: Date, out: (line: string) => void, answered: { target: WaitTarget, label: string, words: string, reason: string }, asked: AskedOwnerMove, toWindow: WindowRequest): number {
  const { target, label, words, reason } = answered
  const kind = String(asked.request.kind)
  sayToOwnerChannel(channel, ownerMoveCommand(asked.move, asked.target), now)
  const moved = toWindow(now.toISOString(), ANSWER_SESSION, { ...asked.request, reason, from: ANSWER_SOURCE })
  sayToOwnerChannel(channel, answerWord(label, words), now)
  const closing = toWindow(now.toISOString(), ANSWER_SESSION, { kind: 'owner.answer', ...target, text: words, from: ANSWER_SOURCE })
  out(`${PREFIX}window.request ${moved} (${kind} ${asked.target}) written with the owner's word, the move ${label} waits for; window.request ${closing} (owner.answer ${label}) closes the wait only once ${moved} is done, and leaves it open with why when the move is refused`)
  return 0
}

export function ownerWordsOf(said: readonly string[]): string {
  return said.join(' ').replace(TYPOGRAPHIC_QUOTES_AT_ENDS, '')
}

function answerAsked(args: readonly string[]): { target: Target, words: string } | null {
  const [named, ...said] = args
  const target = named === undefined ? null : targetOf(named)
  const words = ownerWordsOf(said)
  return target === null || words === '' ? null : { target, words }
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
  const answering = answerAsked(args)
  if (answering === null) {
    out(`${PREFIX}${USAGE}`)
    return 2
  }
  const { target, words } = answering
  if ('general' in target)
    return generalDecision(channel, now, out, words, toWindow)
  const label = 'id' in target ? target.id : `#${target.card}`
  const wait = openWaitNamed(answers, target)
  const movesTheCard = 'card' in target && (stopReasonOf(words) ?? dropReasonOf(words)) !== null
  const option = wait !== null && !movesTheCard && ('id' in target || isDowngradeWait(wait.id)) ? optionSaid(wait.id, args[1]!, ownerWordsOf(args.slice(2))) : null
  if (option !== null && wait !== null)
    return optionAnswered(channel, now, out, wait.id, option, toWindow)
  const asked = wait === null ? null : answers.askedMoveOf(wait.id)
  const reason = asked === null ? null : ownerMoveReasonOf(asked.move, words)
  if (asked !== null && reason !== null)
    return ownerMoveAnswered(channel, now, out, { target, label, words, reason }, asked, toWindow)
  const stop = 'card' in target ? stopReasonOf(words) : null
  if (stop !== null && 'card' in target)
    return ownerStop(channel, now, out, target.card, stop, toWindow)
  const drop = 'card' in target ? dropReasonOf(words) : null
  if (drop !== null && 'card' in target)
    return ownerDrop(channel, now, out, target.card, drop, toWindow)
  if (wait?.need === 'merge' && wait.pr !== null) {
    out(`${PREFIX}${mergeWaitRefusal(wait.id, wait.pr)}`)
    return 2
  }
  sayToOwnerChannel(channel, answerWord(label, words), now)
  const request = toWindow(now.toISOString(), ANSWER_SESSION, { kind: 'owner.answer', ...target, text: words, from: ANSWER_SOURCE })
  out(`${PREFIX}window.request ${request} (owner.answer ${label}) written with the owner's word; bus:run answers it on its next tick with window.request.done (the wait closed, or continue-fixes written) or window.request.refused with the reason`)
  return 0
}

export function ownerAnswerProcess(args: readonly string[], { invoker, withBus, now, out, err }: OwnerAnswerParts): number {
  return answerBeforeTheBus(args, invoker, out, err) ?? withBus((bus, channel) => runOwnerAnswer(args, bus, channel, now(), out))
}
