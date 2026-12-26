import type { OptionAction, Question, QuestionOption, Refused } from '../../core/question.js'
import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed } from './request.js'
import { windowAnswer } from '../../core/recorded-answer.js'
import { r1PathOf } from '../../policy/question-decider.js'
import { execute as amend } from './amend.js'
import { answerChecked, askedOnTheWait, wordsRefused } from './asked-question.js'
import { backToTheQueue } from './owner-launch.js'
import { allowMergeOfPrAtHead, BOARD_ALARM, decisionOnAWait, OPEN_WAIT, OWNER_SOURCE, QUEUE_ACTOR, SHARD_DECIDED } from './reach.js'
import { flagsOf, messageOf, OWNER_ANSWER_USAGE, OWNER_WORD_NEEDED, text, unreleasedWord } from './request.js'
import { NEEDS_A_DECISION_ANSWERS } from './round-limit-answer.js'

interface WaitToClose {
  state: string
  card_id: number | null
  need: string
  pr: number | null
}

const MERGE_NEED = 'merge'
const PR_NO_LONGER_REWORKED: ReadonlySet<string | null> = new Set(['merged', 'closed'])
const OPEN_PR = 'open'
const DEAD_END_ALARM = 'dead_end'

const DECISION_NEED = 'decision'

export interface Binding {
  line: string
  decision: number | null
}

const WRITTEN_DECISION_ID = /\bD-(\d+)\b/

function decisionIdIn(lines: readonly string[]): number | null {
  const found = lines.map(line => WRITTEN_DECISION_ID.exec(line)).find(match => match !== null)
  return found === undefined || found === null ? null : Number(found[1])
}

export function bindingWordsToTheCard(context: RequestContext, cardId: number, words: string): Binding {
  const already = context.sameWordsBoundTo(words, [cardId])
  if (already !== null)
    return { line: `a decision with these words is bound to card #${cardId} already`, decision: already }
  const written = context.writtenDecision([...flagsOf('--card', `#${cardId}`), ...context.settledFlags(), `${OWNER_SOURCE} ${words}`])
  if (written.code !== 0)
    return { line: `the decision binding it to card #${cardId} is not written: ${written.lines.join('; ')}`, decision: null }
  return { line: `bound to card #${cardId} as a decision: ${written.lines.join('; ')}`, decision: decisionIdIn(written.lines) }
}

export function answerRoundOnARefusedMerge(context: RequestContext, id: string, cardId: number, pr: number | null, answer: string): string {
  if (pr === null)
    return `${id} names no PR, so no answer round is queued`
  const observed = context.observed(pr)
  if (observed === undefined || PR_NO_LONGER_REWORKED.has(observed.state) || observed.head === null)
    return `PR #${pr} is ${observed?.state ?? 'not observed'}, so no answer round is queued`
  const { line: bound, decision } = bindingWordsToTheCard(context, cardId, decisionOnAWait(id, answer))
  if (decision === null)
    return `${bound}; no answer round is queued without the decision that carries the answer`
  const cardBody = context.port.cardBodyShaOfCard(cardId) ?? undefined
  const queued = context.port.queueTask(context.now(), { queue: 'answer', cardId, pr, head: observed.head, cardBody, decision })
  return `${bound}; ${queued ? 'queued' : 'already queued'} the answer round on PR #${pr} at ${observed.head} carrying D-${decision}: a merge wait closed while its PR is open refuses the merge`
}

interface OpenHead {
  pr: number
  head: string
  bodySha: string | null
}

export function openHeadOf(context: RequestContext, pr: number | null): OpenHead | string {
  if (pr === null)
    return 'the wait names no PR'
  const observed = context.observed(pr)
  if (observed === undefined || observed.state !== OPEN_PR || observed.head === null)
    return `PR #${pr} is ${observed?.state ?? 'not observed'}${observed?.head === null ? ' with no observed head' : ''}`
  return { pr, head: observed.head, bodySha: observed.body_sha }
}

export interface Move {
  within: () => string
  after: () => string
}

export interface Answered {
  id: string
  request: number
  cardId: number
  wait: WaitToClose
  answer: string
}

const NOTHING_AFTER = (): string => ''

interface UnmovedAnswer {
  id: string
  request: number
  cardId: number | null
  pr: number | null
  answer: string
}

export function raiseDeadEnd(context: RequestContext, { id, request, cardId, pr, answer }: UnmovedAnswer, ground: string): string {
  const detail = `the owner's answer to ${id} queues no action: "${answer}"; ${ground}; the window is the one to act on it`
  context.port.appendEvent({ ts: context.now(), type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId, pr, head: null, dedupeKey: `${BOARD_ALARM}:${DEAD_END_ALARM}:${cardId ?? id}:${request}`, payload: { reason: DEAD_END_ALARM, detail }, legacy: false })
  return `raised ${BOARD_ALARM} ${DEAD_END_ALARM}: ${detail}`
}

function deadEndWithin(context: RequestContext, at: Answered): string {
  const { cardId } = at
  if (at.wait.need === MERGE_NEED || context.routeOf(cardId, true) !== null || context.liveTask(cardId) !== null || context.openSessionOf(cardId) !== null)
    return ''
  return raiseDeadEnd(context, { ...at, pr: at.wait.pr }, `card #${cardId} has no queued or leased task and no live session`)
}

function todaysAnswer(context: RequestContext, at: Answered): string {
  if (at.wait.need === MERGE_NEED)
    return answerRoundOnARefusedMerge(context, at.id, at.cardId, at.wait.pr, at.answer)
  return NEEDS_A_DECISION_ANSWERS.has(at.wait.need) ? bindingWordsToTheCard(context, at.cardId, decisionOnAWait(at.id, at.answer)).line : ''
}

export function noActionMove(context: RequestContext, at: Answered, why: string): Move {
  return { within: () => [why, deadEndWithin(context, at)].filter(line => line !== '').join('; '), after: () => todaysAnswer(context, at) }
}

export function mergeMove(context: RequestContext, at: Answered): Move | Binding {
  const open = openHeadOf(context, at.wait.pr)
  if (typeof open === 'string')
    return noActionMove(context, at, `${open}, so no merge task is queued`)
  const binding = bindingWordsToTheCard(context, at.cardId, `${allowMergeOfPrAtHead(open.pr, open.head)} — ${decisionOnAWait(at.id, at.answer)}`)
  const { decision } = binding
  if (decision === null)
    return binding
  const prBody = open.bodySha ?? undefined
  return {
    within: () => {
      const queued = context.port.queueTaskWithin(context.now(), { queue: 'merge', cardId: at.cardId, pr: open.pr, head: open.head, prBody, decision })
      return `${binding.line}; ${queued ? 'queued' : 'already queued'} the merge task on PR #${open.pr} at ${open.head} carrying D-${decision}: the merge node runs its own checks, only the round limit is answered`
    },
    after: NOTHING_AFTER,
  }
}

export function reviewMove(context: RequestContext, at: Answered): Move {
  const open = openHeadOf(context, at.wait.pr)
  if (typeof open === 'string')
    return noActionMove(context, at, `${open}, so no review task is queued`)
  const input = context.port.reviewInputOf(open.bodySha, context.port.cardBodyShaOfCard(at.cardId))
  return {
    within: () => {
      const queued = context.port.queueTaskWithin(context.now(), { queue: 'review', cardId: at.cardId, pr: open.pr, head: open.head, input })
      return `${queued ? 'queued' : 'already queued'} the review task on PR #${open.pr} at ${open.head}`
    },
    after: NOTHING_AFTER,
  }
}

export function launchMove(context: RequestContext, at: Answered): Move {
  const generation = `owner-${at.request}`
  return {
    within: () => {
      const session = context.openSessionOf(at.cardId)
      if (session !== null)
        return `card #${at.cardId} runs the session started at event ${session}, so no launch task is queued`
      const queued = backToTheQueue(context, at.cardId, at.request, context.now())
      if (context.liveTask(at.cardId)?.queue === 'launch')
        return `${queued}card #${at.cardId} has a launch task queued already`
      const added = context.port.queueTaskWithin(context.now(), { queue: 'launch', cardId: at.cardId, generation })
      return `${queued}${added ? 'queued' : 'already queued'} the launch task launch:${at.cardId}:${generation}`
    },
    after: NOTHING_AFTER,
  }
}

interface Widening {
  paths: readonly string[]
  words?: string
}

function widened(context: RequestContext, at: Answered, { paths, words }: Widening): Executed {
  const amended = amend(context, at.request, { card: at.cardId, touches: paths.map(each => `+${each}`).join(','), ...(words === undefined ? {} : { owner_words: words }), auto_confirm: true })
  return amended.done ? amended : { done: false, why: `the widen of ${paths.join(', ')} is not written: ${amended.why}` }
}

export function widenOnOwnerWord(context: RequestContext, at: Answered, word: { file: string, release: () => boolean }, widening: Widening): Executed {
  const amended = widened(context, at, widening)
  if (!amended.done)
    return { done: false, why: `${at.id} stays open: ${amended.why}; owner word ${word.file} ${word.release() ? 'left unused' : unreleasedWord(word.file)}` }
  const closedByTheAmend = at.wait.need === DECISION_NEED
  const shut = closedByTheAmend || context.port.inTransaction(() => context.port.closeOwnerWait(context.now(), QUEUE_ACTOR, at.id, at.answer, at.request))
  const closing = closedByTheAmend ? `the amend's admission closes ${at.id}` : shut ? `closed ${at.id}` : `${at.id} was closed already`
  return { done: true, why: `widened the touches of card #${at.cardId} by ${widening.paths.join(', ')} with the owner's words on ${word.file}: ${amended.why}; ${closing}` }
}

export function closedWith(context: RequestContext, request: number, id: string, answer: string, move: Move): { closed: false, refusal: string } | { closed: true, within: string } {
  try {
    return context.port.inTransaction(() => {
      if (!context.port.closeOwnerWait(context.now(), QUEUE_ACTOR, id, answer, request))
        return { closed: false as const, refusal: `${id} is closed already` }
      return { closed: true as const, within: move.within() }
    })
  }
  catch (error) {
    return { closed: false, refusal: `owner.wait.close failed: ${messageOf(error)}` }
  }
}

interface WindowChoice {
  question: Question
  option: QuestionOption
  said: string
}

function windowChoiceOf(context: RequestContext, id: string, words: string): WindowChoice | Refused {
  const question = askedOnTheWait(context, id)
  const written = 'refused' in question ? null : windowAnswer(question, words)
  const checked = written === null ? wordsRefused(id, question) : answerChecked(id, question, written)
  if ('refused' in checked)
    return checked
  const { option, record } = checked
  const kept = r1PathOf(checked.question)
  if (kept !== undefined)
    return { refused: [`${id} is not answered: the owner decides on ${kept}, a path of risk R1, not the window; nothing moves`] }
  return { question: checked.question, option, said: `option ${record.option}, ${option.label}${record.comment === null ? '' : ` — ${record.comment}`}` }
}

const NOTHING_LEFT_TO_THE_WINDOW: ReadonlySet<OptionAction | undefined> = new Set([undefined, 'window-takes', 'widen'])

function leftToTheWindow({ option }: WindowChoice): string {
  return NOTHING_LEFT_TO_THE_WINDOW.has(option.action) ? '' : `; the answer makes no move: ${option.action} is the window's to make`
}

function widenedByTheWindow(context: RequestContext, request: number, wait: WaitToClose, id: string, { question, said }: WindowChoice): Executed {
  return wait.card_id === null
    ? { done: false, why: `it names no card to widen by ${question.paths.join(', ')}` }
    : widened(context, { id, request, cardId: wait.card_id, wait, answer: said }, { paths: question.paths })
}

export const execute: RequestExecutor = (context, request, payload) => {
  const [id, words, from] = [text(payload.id), text(payload.answer), text(payload.from)]
  if (id === null || (words === null && from === null))
    return { done: false, why: `owner.wait.close needs an id Q<N> and the number of an option; ${OWNER_ANSWER_USAGE}` }
  const wait: WaitToClose | null = context.cards.ownerWaitOf(id)
  if (wait === null)
    return { done: false, why: `${id} is not an owner wait the bus has reduced` }
  if (wait.state !== OPEN_WAIT)
    return { done: false, why: `${id} is closed already` }
  if (words === null || from !== null)
    return { done: false, why: [...wordsRefused(id, askedOnTheWait(context, id)).refused, `owner.wait.close takes no word of the owner; ${OWNER_ANSWER_USAGE}`].join('; ') }
  const stop = context.openOwnerStop(wait.card_id)
  const shard = stop === undefined ? null : context.port.decisionsShardAt(context.clock())
  if (stop === undefined || shard === null)
    return { done: false, why: `${id} stays open: ${OWNER_WORD_NEEDED}; ${OWNER_ANSWER_USAGE}` }
  const choice = windowChoiceOf(context, id, words)
  if ('refused' in choice)
    return { done: false, why: choice.refused.join('; ') }
  if (choice.option.action === 'keep-open')
    return { done: true, why: `${id} stays open on the window's ${choice.said}` }
  const amended = choice.option.action === 'widen' ? widenedByTheWindow(context, request, wait, id, choice) : null
  if (amended?.done === false)
    return { done: false, why: `${id} stays open: ${amended.why}` }
  const ts = context.now()
  const closed = context.port.inTransaction(() => {
    const closedHere = context.port.closeOwnerWait(ts, QUEUE_ACTOR, id, choice.said, request)
    if (!closedHere && amended === null)
      return false
    context.port.appendEvent({ ts, type: SHARD_DECIDED, actor: QUEUE_ACTOR, cardId: wait.card_id, pr: null, head: null, dedupeKey: `${SHARD_DECIDED}:${stop.id}:${request}`, payload: { shard: shard.id, stop: stop.id, wait: id, question: choice.question.text, answer: choice.said, ground: `the window's answer to ${id} under shard ${shard.id} (${shard.scope}, by ${shard.by}, until ${shard.until})` }, legacy: false })
    return true
  })
  if (!closed)
    return { done: false, why: `${id} is closed already` }
  return { done: true, why: `closed ${id} and lifted the card #${wait.card_id} stop ${stop.id} as a decision under shard ${shard.id}: ${choice.said}${leftToTheWindow(choice)}${amended === null ? '' : `; widened the touches by ${choice.question.paths.join(', ')}: ${amended.why}`}` }
}
