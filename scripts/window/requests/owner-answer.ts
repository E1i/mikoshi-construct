import type { OwnerWaitRow } from '../../core/card-reads.js'
import type { Wait } from './chosen-action.js'
import type { RequestContext, RequestExecutor } from './context.js'
import type { Answered } from './owner-wait-close.js'
import type { Executed } from './request.js'
import { isDowngradeWait } from '../../core/downgrade-wait.js'
import { askedOwnerMoveOf, mergeWaitRefusal, ownerMoveReasonOf } from '../../core/owner-commands.js'
import { answeredByOption, bound, decisionOf, fixesContinued, NEEDS_A_DECISION_ANSWERS, roundLimitedPr } from './chosen-action.js'
import { closedAllowingNothing, closedWith, mergeMove, onlyDowngradeWaitOf, ownerActionOf } from './owner-wait-close.js'
import { ANSWER_SOURCE, cardIdOf, consumeOwnerWordClosing, OPEN_WAIT, OWNER_WAIT_OPENED, OWNER_WORD_NOT_FOUND, payloadOf, QUEUE_ACTOR, REQUEST_DONE, REQUEST_REFUSED, WINDOW_REQUEST } from './reach.js'
import { text, unreleasedWord } from './request.js'

const ANSWER_WORD = 'answer'
const DECISION_NEED = 'decision'

function waitOf({ id, need, card_id, pr }: OwnerWaitRow): Wait {
  return { id, need, card_id, pr }
}

function openWaits(context: RequestContext, id: string | null, card: number | null): Wait[] {
  if (id === null)
    return card === null ? [] : context.cards.openWaitsOfCard(card).map(waitOf)
  const wait = context.cards.ownerWaitOf(id)
  return wait === null || wait.state !== OPEN_WAIT ? [] : [waitOf(wait)]
}

function sameMoveTarget(asked: Record<string, unknown>, written: Record<string, unknown> | null | undefined): boolean {
  return written !== null && written !== undefined && written.kind === asked.kind && written.card === asked.card && written.task_key === asked.task_key && written.from === ANSWER_SOURCE
}

function moveNotDone(context: RequestContext, request: number, waitId: string, words: string): string | null {
  const [opened] = context.port.events(context.db, { types: [OWNER_WAIT_OPENED], keys: [`${OWNER_WAIT_OPENED}:${waitId}`], limit: 1 })
  const command = opened?.data?.command
  const asked = askedOwnerMoveOf(typeof command === 'string' ? command : null)
  if (opened === undefined || asked === null || ownerMoveReasonOf(asked.move, words) === null)
    return null
  const kind = String(asked.request.kind)
  const [moved] = context.port.events(context.db, { types: [WINDOW_REQUEST], since: opened.id, before: request, newestFirst: true }).filter(written => sameMoveTarget(asked.request, written.data))
  if (moved === undefined)
    return `the owner's answer confirms ${kind} ${asked.target}, and no ${kind} request of the owner's answer follows ${waitId}; ${waitId} stays open`
  const answered = context.port.storedByKey(context.db, `${WINDOW_REQUEST}:${moved.id}:answered`)
  if (answered?.type === REQUEST_DONE)
    return null
  if (answered?.type === REQUEST_REFUSED)
    return `the move ${waitId} waits for, window.request ${moved.id} (${kind} ${asked.target}), was refused (${String(payloadOf(answered).detail)}); ${waitId} stays open`
  return `the move ${waitId} waits for, window.request ${moved.id} (${kind} ${asked.target}), has no outcome yet; ${waitId} stays open until it is done`
}

type Binding = 'by-need' | 'always' | 'never'

function binds(binding: Binding, wait: Wait): boolean {
  return binding === 'always' || (binding === 'by-need' && NEEDS_A_DECISION_ANSWERS.has(wait.need))
}

function closed(context: RequestContext, request: number, wait: Wait, answer: string, binding: Binding): Executed {
  const shut = context.port.inTransaction(context.db, () => context.port.ownerWaits.closeOwnerWait(context.db, context.now(), QUEUE_ACTOR, wait.id, answer, request))
  if (!shut)
    return { done: false, why: `${wait.id} is closed already` }
  return { done: true, why: `closed ${wait.id}: ${answer}${binds(binding, wait) ? `; ${decisionOf(context, wait, answer)}` : ''}` }
}

export const execute: RequestExecutor = (context, request, payload) => {
  const words = text(payload.text)
  const id = text(payload.id)
  const card = cardIdOf(payload.card)
  const byOption = answeredByOption(context, request, id ?? onlyDowngradeWaitOf(context, card), payload)
  if (byOption !== null)
    return byOption
  if (words === null || text(payload.from) !== ANSWER_SOURCE || (id === null && card === null))
    return { done: false, why: `owner.answer needs a wait id Q<N> or a card, the owner's words and --from ${ANSWER_SOURCE}` }
  const target = id ?? `#${card}`
  const waits = openWaits(context, id, card)
  if (id !== null && waits.length === 0)
    return { done: false, why: `${id} is no open owner wait; nothing moves` }
  if (waits.length > 1)
    return { done: false, why: `card #${card} has ${waits.length} open waits (${waits.map(wait => wait.id).join(', ')}); answer one by its id; nothing moves` }
  const wait = waits[0] ?? null
  if (wait?.need === 'merge' && wait.pr !== null)
    return { done: false, why: mergeWaitRefusal(wait.id, wait.pr) }
  const unmoved = wait === null ? null : moveNotDone(context, request, wait.id, words)
  if (unmoved !== null)
    return { done: false, why: unmoved }
  const word = consumeOwnerWordClosing(context.ownerChannel, `${ANSWER_WORD} ${target}`, context.clock())
  if (word === null || word.words !== words) {
    const released = word === null || word.release() ? '' : `; ${unreleasedWord(word.file)}`
    return { done: false, why: `${OWNER_WORD_NOT_FOUND}: the owner's answer to ${target} is the line "${ANSWER_WORD} ${target}: ${words}" in the owner channel${released}` }
  }
  const cardId = wait?.card_id ?? card
  const keepWord = (why: string): Executed => ({ done: false, why: `${why}; owner word ${word.file} ${word.release() ? 'left unused' : unreleasedWord(word.file)}` })
  if (wait !== null && isDowngradeWait(wait.id))
    return closedAllowingNothing(context, request, wait.id, words, keepWord)
  const pr = roundLimitedPr(context, wait, cardId)
  const action = ownerActionOf(words)
  if (pr !== null && cardId !== null && action === 'merge') {
    const at: Answered = { id: wait?.id ?? target, request, cardId, wait: { state: OPEN_WAIT, card_id: cardId, need: wait?.need ?? DECISION_NEED, pr }, answer: words }
    const move = mergeMove(context, at)
    if (!('within' in move))
      return keepWord(`PR #${pr} is past its review round limit and the owner's allow-merge is not written: ${move.line}`)
    if (wait === null) {
      const within = context.port.inTransaction(context.db, move.within)
      return { done: true, why: [within, move.after()].filter(line => line !== '').join('; ') }
    }
    const outcome = closedWith(context, request, wait.id, words, move)
    if (!outcome.closed)
      return keepWord(outcome.refusal)
    return { done: true, why: [`closed ${wait.id}: ${words}`, outcome.within, move.after()].filter(line => line !== '').join('; ') }
  }
  if (pr !== null && action === 'answer') {
    const fixes = fixesContinued(context, pr, cardId, words)
    if (!fixes.done)
      return keepWord(fixes.why)
    if (wait === null)
      return { done: true, why: fixes.why }
    const shut = closed(context, request, wait, fixes.decided, 'never')
    return { done: shut.done, why: `${fixes.why}; ${shut.why}` }
  }
  if (wait !== null)
    return closed(context, request, wait, words, id === null ? 'always' : 'by-need')
  const decision = bound(context, words, cardId)
  if (!decision.done)
    return keepWord(`the decision binding the answer to card #${cardId} is not written: ${decision.why}`)
  return { done: true, why: `card #${cardId} has no open wait; bound to card #${cardId} as a decision: ${decision.why}` }
}
