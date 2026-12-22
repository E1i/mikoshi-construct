import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed } from './request.js'
import { OWNER_SAY_COMMAND } from '../../core/owner-commands.js'
import { execute as amend } from './amend.js'
import { backToTheQueue } from './owner-launch.js'
import { activeDecisionsShard, allowMergeOfPrAtHead, ANSWER_SOURCE, ASKED_SEPARATOR, BOARD_ALARM, consumeOwnerWordClosing, deciderUnderAShard, decisionOnAWait, OPEN_WAIT, OWNER_DECIDES, OWNER_SOURCE, OWNER_WORD_NOT_FOUND, ownerAnswerOnADowngrade, ownerWordAwaited, QUEUE_ACTOR, SHARD_DECIDED, stopKindOf } from './reach.js'
import { flagsOf, messageOf, OWNER_ANSWER_USAGE, OWNER_WORD_NEEDED, text, unreleasedWord } from './request.js'

interface WaitToClose {
  state: string
  card_id: number | null
  need: string
  pr: number | null
}

const WAITS_A_DECISION_ANSWERS: ReadonlySet<string> = new Set(['decision', 'command'])
const MERGE_NEED = 'merge'
const PR_NO_LONGER_REWORKED: ReadonlySet<string | null> = new Set(['merged', 'closed'])
const OPEN_PR = 'open'
const DEAD_END_ALARM = 'dead_end'

type OwnerAction = 'merge' | 'accept' | 'review' | 'answer' | 'launch' | 'widen' | 'none'

const ACTION_WORDS: ReadonlyMap<string, OwnerAction> = new Map([['merge', 'merge'], ['accept', 'accept'], ['review', 'review'], ['answer', 'answer'], ['continue', 'answer'], ['launch', 'launch'], ['widen', 'widen']])
const DECISION_NEED = 'decision'
const LEADING_WORD = /^\P{L}*(\p{L}+)/u

export function ownerActionOf(answer: string): OwnerAction {
  const word = LEADING_WORD.exec(answer)?.[1]?.toLowerCase()
  return word === undefined ? 'none' : ACTION_WORDS.get(word) ?? 'none'
}

export interface Binding {
  line: string
  decision: number | null
}

const WRITTEN_DECISION_ID = /\bD-(\d+)\b/

function decisionIdIn(lines: readonly string[]): number | null {
  const found = lines.map(line => WRITTEN_DECISION_ID.exec(line)).find(match => match !== null)
  return found === undefined || found === null ? null : Number(found[1])
}

function bindingWordsToTheCard(context: RequestContext, cardId: number, words: string): Binding {
  const already = context.sameWordsBoundTo(words, [cardId])
  if (already !== null)
    return { line: `a decision with these words is bound to card #${cardId} already`, decision: already }
  const written = context.writtenDecision([...flagsOf('--card', `#${cardId}`), ...context.settledFlags(), `${OWNER_SOURCE} ${words}`])
  if (written.code !== 0)
    return { line: `the decision binding it to card #${cardId} is not written: ${written.lines.join('; ')}`, decision: null }
  return { line: `bound to card #${cardId} as a decision: ${written.lines.join('; ')}`, decision: decisionIdIn(written.lines) }
}

function bindingToTheCard(context: RequestContext, id: string, cardId: number, answer: string): Binding {
  return bindingWordsToTheCard(context, cardId, decisionOnAWait(id, answer))
}

function boundToTheCard(context: RequestContext, id: string, cardId: number, answer: string): string {
  return bindingToTheCard(context, id, cardId, answer).line
}

function answerRoundOnARefusedMerge(context: RequestContext, id: string, cardId: number, pr: number | null, answer: string): string {
  if (pr === null)
    return `${id} names no PR, so no answer round is queued`
  const observed = context.observed(pr)
  if (observed === undefined || PR_NO_LONGER_REWORKED.has(observed.state) || observed.head === null)
    return `PR #${pr} is ${observed?.state ?? 'not observed'}, so no answer round is queued`
  const { line: bound, decision } = bindingToTheCard(context, id, cardId, answer)
  if (decision === null)
    return `${bound}; no answer round is queued without the decision that carries the answer`
  const cardBody = context.port.cardBodyShaOfCard(context.db, cardId) ?? undefined
  const queued = context.port.queueTask(context.db, context.now(), { queue: 'answer', cardId, pr, head: observed.head, cardBody, decision })
  return `${bound}; ${queued ? 'queued' : 'already queued'} the answer round on PR #${pr} at ${observed.head} carrying D-${decision}: a merge wait closed while its PR is open refuses the merge`
}

interface OpenHead {
  pr: number
  head: string
  bodySha: string | null
}

function openHeadOf(context: RequestContext, pr: number | null): OpenHead | string {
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
  asked: readonly string[] | null
}

const NOTHING_AFTER = (): string => ''
const DOWNGRADE_WAIT_ID = /^W\d+$/
function downgradeReading(cardId: number, allowed: readonly string[], kept: readonly string[]): string {
  const allows = allowed.length > 0 ? `read as allowing ${allowed.join(ASKED_SEPARATOR)}` : ''
  const keeps = kept.length > 0 ? `read as not allowing ${kept.join(ASKED_SEPARATOR)}: only a plain consent, or words that name the card #${cardId} and the witness id, allow a witness downgrade, and intake does not ask it again while this answer is in force` : ''
  return [allows, keeps].filter(line => line !== '').join('; ')
}

function downgradeAnswered(context: RequestContext, at: Answered, asked: readonly string[]): string {
  const read = ownerAnswerOnADowngrade(at.id, asked, at.answer)
  return `${downgradeReading(at.cardId, read.allowed, read.kept)}; ${bindingWordsToTheCard(context, at.cardId, read.words).line}`
}

function downgradeAskedBy(context: RequestContext, id: string, cardId: number): readonly string[] | null {
  if (!DOWNGRADE_WAIT_ID.test(id))
    return null
  const asked = context.cards.openDecisionWaitsOfCard(cardId).find(wait => wait.id === id)?.text
  return asked === undefined ? null : asked.split(ASKED_SEPARATOR)
}

interface UnmovedAnswer {
  id: string
  request: number
  cardId: number | null
  pr: number | null
  answer: string
}

function raiseDeadEnd(context: RequestContext, { id, request, cardId, pr, answer }: UnmovedAnswer, ground: string): string {
  const detail = `the owner's answer to ${id} queues no action: "${answer}"; ${ground}; the window is the one to act on it`
  context.port.appendEvent(context.db, { ts: context.now(), type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId, pr, head: null, dedupeKey: `${BOARD_ALARM}:${DEAD_END_ALARM}:${cardId ?? id}:${request}`, payload: { reason: DEAD_END_ALARM, detail }, legacy: false })
  return `raised ${BOARD_ALARM} ${DEAD_END_ALARM}: ${detail}`
}

function deadEndWithin(context: RequestContext, at: Answered): string {
  const { cardId } = at
  if (at.wait.need === MERGE_NEED || context.routeOf(cardId, true) !== null)
    return ''
  if (context.liveTask(cardId) !== null || context.openSessionOf(cardId) !== null)
    return ''
  if (at.asked !== null)
    return `the owner's answer to ${at.id} is recorded on the witness downgrade of card #${cardId} it asked: the next intake --admit reads it, and the answer round the wait parked is queued again once it closes`
  return raiseDeadEnd(context, { ...at, pr: at.wait.pr }, `card #${cardId} has no queued or leased task and no live session`)
}

function todaysAnswer(context: RequestContext, at: Answered): string {
  if (at.wait.need === MERGE_NEED)
    return answerRoundOnARefusedMerge(context, at.id, at.cardId, at.wait.pr, at.answer)
  if (at.asked !== null)
    return downgradeAnswered(context, at, at.asked)
  return WAITS_A_DECISION_ANSWERS.has(at.wait.need) ? boundToTheCard(context, at.id, at.cardId, at.answer) : ''
}

function noActionMove(context: RequestContext, at: Answered, why: string): Move {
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
      const queued = context.port.queueTaskWithin(context.db, context.now(), { queue: 'merge', cardId: at.cardId, pr: open.pr, head: open.head, prBody, decision })
      return `${binding.line}; ${queued ? 'queued' : 'already queued'} the merge task on PR #${open.pr} at ${open.head} carrying D-${decision}: the merge node runs its own checks, only the round limit is answered`
    },
    after: NOTHING_AFTER,
  }
}

function acceptedBody(context: RequestContext, at: Answered): string {
  const amended = amend(context, at.request, { card: at.cardId, owner_words: at.answer, auto_confirm: true })
  return amended.done ? `the card body carries the owner's words: ${amended.why}` : `the card body is not amended with the owner's words: ${amended.why}`
}

export function acceptMove(context: RequestContext, at: Answered): Move | Binding {
  const move = mergeMove(context, at)
  if (!('within' in move))
    return move
  return { within: move.within, after: () => [move.after(), acceptedBody(context, at)].filter(line => line !== '').join('; ') }
}

function reviewMove(context: RequestContext, at: Answered): Move {
  const open = openHeadOf(context, at.wait.pr)
  if (typeof open === 'string')
    return noActionMove(context, at, `${open}, so no review task is queued`)
  const input = context.port.reviewInputOf(open.bodySha, context.port.cardBodyShaOfCard(context.db, at.cardId))
  return {
    within: () => {
      const queued = context.port.queueTaskWithin(context.db, context.now(), { queue: 'review', cardId: at.cardId, pr: open.pr, head: open.head, input })
      return `${queued ? 'queued' : 'already queued'} the review task on PR #${open.pr} at ${open.head}`
    },
    after: NOTHING_AFTER,
  }
}

function launchMove(context: RequestContext, at: Answered): Move {
  const generation = `owner-${at.request}`
  return {
    within: () => {
      const session = context.openSessionOf(at.cardId)
      if (session !== null)
        return `card #${at.cardId} runs the session started at event ${session}, so no launch task is queued`
      const queued = backToTheQueue(context, at.cardId, at.request, context.now())
      if (context.liveTask(at.cardId)?.queue === 'launch')
        return `${queued}card #${at.cardId} has a launch task queued already`
      const added = context.port.queueTaskWithin(context.db, context.now(), { queue: 'launch', cardId: at.cardId, generation })
      return `${queued}${added ? 'queued' : 'already queued'} the launch task launch:${at.cardId}:${generation}`
    },
    after: NOTHING_AFTER,
  }
}

const NAMED_PATH = /(?:^|[\s,;:(])((?:\.?[\w@-]+\/)+[\w.*@-]+)/g

function pathsNamedIn(words: string): string[] {
  return [...new Set([...words.matchAll(NAMED_PATH)].map(match => match[1]!))]
}

function stopPathsOf(stop: string | null): string[] {
  const paths = stop === null ? undefined : (JSON.parse(stop) as { paths?: unknown }).paths
  return Array.isArray(paths) ? paths.filter((each): each is string => typeof each === 'string') : []
}

interface Widened {
  paths: string[]
  amended: Executed
}

function widened(context: RequestContext, at: Answered, stop: string | null): Widened | string {
  const named = pathsNamedIn(at.answer)
  const paths = named.length > 0 ? named : stopPathsOf(stop)
  if (paths.length === 0)
    return `the widen names no path, and card #${at.cardId} has no stop naming one`
  const amended = amend(context, at.request, { card: at.cardId, touches: paths.map(each => `+${each}`).join(','), owner_words: at.answer, auto_confirm: true })
  return amended.done ? { paths, amended } : `the widen of ${paths.join(', ')} is not written: ${amended.why}`
}

function widenOnOwnerWord(context: RequestContext, at: Answered, word: { file: string, release: () => boolean }): Executed {
  const stop = context.openOwnerStop(at.cardId)
  const result = widened(context, at, stop?.payload ?? null)
  if (typeof result === 'string')
    return { done: false, why: `${at.id} stays open: ${result}; owner word ${word.file} ${word.release() ? 'left unused' : unreleasedWord(word.file)}` }
  const closedByTheAmend = at.wait.need === DECISION_NEED
  const shut = closedByTheAmend || context.port.inTransaction(context.db, () => context.port.ownerWaits.closeOwnerWait(context.db, context.now(), QUEUE_ACTOR, at.id, at.answer, at.request))
  const closing = closedByTheAmend ? `the amend's admission closes ${at.id}` : shut ? `closed ${at.id}` : `${at.id} was closed already`
  return { done: true, why: `widened the touches of card #${at.cardId} by ${result.paths.join(', ')} with the owner's words on ${word.file}: ${result.amended.why}; ${closing}` }
}

function moveOf(context: RequestContext, at: Answered): Move | Binding {
  if (at.asked !== null)
    return noActionMove(context, at, '')
  switch (ownerActionOf(at.answer)) {
    case 'merge':
      return mergeMove(context, at)
    case 'accept':
      return acceptMove(context, at)
    case 'review':
      return reviewMove(context, at)
    case 'launch':
      return launchMove(context, at)
    case 'answer':
      return { within: () => '', after: () => answerRoundOnARefusedMerge(context, at.id, at.cardId, at.wait.pr, at.answer) }
    default:
      return noActionMove(context, at, '')
  }
}

function cardlessMove(context: RequestContext, unmoved: Omit<UnmovedAnswer, 'cardId'>): Move {
  return { within: () => raiseDeadEnd(context, { ...unmoved, cardId: null }, 'the wait names no card'), after: NOTHING_AFTER }
}

export function closedWith(context: RequestContext, request: number, id: string, answer: string, move: Move): { closed: false, refusal: string } | { closed: true, within: string } {
  try {
    return context.port.inTransaction(context.db, () => {
      if (!context.port.ownerWaits.closeOwnerWait(context.db, context.now(), QUEUE_ACTOR, id, answer, request))
        return { closed: false as const, refusal: `${id} is closed already` }
      return { closed: true as const, within: move.within() }
    })
  }
  catch (error) {
    return { closed: false, refusal: `owner.wait.close failed: ${messageOf(error)}` }
  }
}

function closeWaitOnOwnerWord(context: RequestContext, request: number, id: string, wait: WaitToClose, stop: number | null): Executed {
  if (wait.state !== OPEN_WAIT)
    return { done: false, why: `${id} is closed already` }
  const word = consumeOwnerWordClosing(context.ownerChannel, id, context.clock())
  if (word === null)
    return { done: false, why: `${OWNER_WORD_NOT_FOUND}: ${ownerWordAwaited(id)}` }
  const answer = word.words
  const left = (why: string): Executed => ({ done: false, why: `${why}; owner word ${word.file} ${word.release() ? 'left unused' : unreleasedWord(word.file)}` })
  const at = wait.card_id === null ? null : { id, request, cardId: wait.card_id, wait, answer, asked: downgradeAskedBy(context, id, wait.card_id) }
  if (at !== null && at.asked === null && ownerActionOf(answer) === 'widen')
    return widenOnOwnerWord(context, at, word)
  const move = at === null ? cardlessMove(context, { id, request, pr: wait.pr, answer }) : moveOf(context, at)
  if (!('within' in move))
    return left(`${id} stays open: ${move.line}`)
  const outcome = closedWith(context, request, id, answer, move)
  if (!outcome.closed)
    return left(outcome.refusal)
  const stillOpen = context.openOwnerStop(wait.card_id)
  const closed = stop === null || stillOpen?.id === stop ? `closed ${id} on the owner's word ${word.file}: ${answer}` : `closed ${id} and lifted the card #${wait.card_id} stop ${stop} on the owner's word ${word.file}: ${answer}`
  return { done: true, why: [closed, outcome.within, move.after()].filter(line => line !== '').join('; ') }
}

export const execute: RequestExecutor = (context, request, payload) => {
  const { db } = context
  const id = text(payload.id)
  const answer = text(payload.answer)
  const from = text(payload.from)
  if (id === null || (answer === null && from === null))
    return { done: false, why: 'owner.wait.close needs an id Q<N> and an answer, or --from the owner channel' }
  if (from !== null && from !== ANSWER_SOURCE)
    return { done: false, why: `owner.wait.close --from ${from} is not ${ANSWER_SOURCE}; only the owner's word that ${OWNER_SAY_COMMAND} put into the owner channel closes a wait as the owner's answer` }
  const wait: WaitToClose | null = context.cards.ownerWaitOf(id)
  if (wait === null)
    return { done: false, why: `${id} is not an owner wait the bus has reduced` }
  const stop = context.openOwnerStop(wait.card_id)
  if (from !== null || answer === null)
    return closeWaitOnOwnerWord(context, request, id, wait, stop?.id ?? null)
  const shard = stop === undefined ? null : activeDecisionsShard(db, context.port, context.clock())
  const question = stop === undefined ? '' : String((JSON.parse(stop.payload) as Record<string, unknown>).detail ?? '')
  const reserved = shard !== null && deciderUnderAShard(question) === OWNER_DECIDES ? stopKindOf(question) : null
  if (reserved !== null)
    return { done: false, why: `${id} answers the card #${wait.card_id} stop ${stop!.id} on ${reserved}, which stays the owner's under any shard` }
  const ts = context.now()
  const closed = shard !== null && wait.state === OPEN_WAIT && context.port.inTransaction(db, () => {
    if (!context.port.ownerWaits.closeOwnerWait(db, ts, QUEUE_ACTOR, id, answer, request))
      return false
    context.port.appendEvent(db, { ts, type: SHARD_DECIDED, actor: QUEUE_ACTOR, cardId: wait.card_id, pr: null, head: null, dedupeKey: `${SHARD_DECIDED}:${stop!.id}:${request}`, payload: { shard: shard.id, stop: stop!.id, wait: id, question, answer, ground: `the window's answer to ${id} under shard ${shard.id} (${shard.scope}, by ${shard.by}, until ${shard.until})` }, legacy: false })
    return true
  })
  if (!closed)
    return { done: false, why: shard === null && wait.state === OPEN_WAIT ? `${id} stays open: ${OWNER_WORD_NEEDED}; ${OWNER_ANSWER_USAGE}` : `${id} is closed already` }
  return { done: true, why: `closed ${id} and lifted the card #${wait.card_id} stop ${stop!.id} as a decision under shard ${shard.id}: ${answer}` }
}
