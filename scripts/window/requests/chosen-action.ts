import type { OwnerWaitRow } from '../../core/card-reads.js'
import type { OptionAction } from '../../core/question.js'
import type { ChosenAnswer } from './asked-question.js'
import type { RequestContext } from './context.js'
import type { Answered, Binding, Move } from './owner-wait-close.js'
import type { Executed, RequestPayload } from './request.js'
import { downgradeAskedOn, isDowngradeWait } from '../../core/downgrade-wait.js'
import { answerChecked, answerLine, askedOnTheWait, wordsRefused } from './asked-question.js'
import { writtenGeneralDecision } from './general-decision.js'
import { answerRoundOnARefusedMerge, bindingWordsToTheCard, closedWith, launchMove, mergeMove, noActionMove, openHeadOf, raiseDeadEnd, reviewMove, widenOnOwnerWord } from './owner-wait-close.js'
import { ANSWER_SOURCE, changesRoundsOf, CHOICE_BESIDE, consumeOwnerWord, decisionOnAWait, decisionsInForceAt, growthAskedIn, keptAsAsked, OPEN_WAIT, openPrOfCard, OWNER_SOURCE, OWNER_WORD_NOT_FOUND, QUEUE_ACTOR } from './reach.js'
import { flagsOf, text, unreleasedWord } from './request.js'

export type Wait = Omit<OwnerWaitRow, 'state'>
type OwnerWord = NonNullable<ReturnType<typeof consumeOwnerWord>>

const CONTINUE_FIXES = 'continue-fixes'
export const NEEDS_A_DECISION_ANSWERS: ReadonlySet<string> = new Set(['decision', 'command'])

export function roundLimitedPr(context: RequestContext, wait: Wait | null, card: number | null): number | null {
  if (wait !== null && (!NEEDS_A_DECISION_ANSWERS.has(wait.need) || isDowngradeWait(wait.id)))
    return null
  const pr = wait?.pr ?? (card === null ? null : openPrOfCard(context.db, card))
  return pr !== null && changesRoundsOf(context.db, context.port, pr) >= context.port.reviewRounds ? pr : null
}

export function bound(context: RequestContext, words: string, card: number | null): { done: boolean, why: string } {
  if (card === null)
    return { done: true, why: 'bound to no card' }
  if (context.sameWordsBoundTo(words, [card]) !== null)
    return { done: true, why: `a decision with these words is bound to card #${card} already` }
  const written = context.writtenDecision([...flagsOf('--card', `#${card}`), ...context.settledFlags(), `${OWNER_SOURCE} ${words}`])
  return { done: written.code === 0, why: written.lines.join('; ') }
}

export function decisionOf(context: RequestContext, wait: Wait, answer: string): string {
  const words = decisionOnAWait(wait.id, answer)
  if (wait.card_id === null) {
    const decision = writtenGeneralDecision({ inForce: () => decisionsInForceAt(context.db, context.clock()), write: decided => context.writtenDecision([...context.settledFlags(), `${OWNER_SOURCE} ${decided}`]) }, words)
    return decision.done ? `written as a general decision: ${decision.why}` : `the general decision is not written: ${decision.why}`
  }
  const decision = bound(context, words, wait.card_id)
  return decision.done ? `bound to card #${wait.card_id} as a decision: ${decision.why}` : `the decision binding it to card #${wait.card_id} is not written: ${decision.why}`
}

export type FixesContinued = { done: false, why: string } | { done: true, why: string, decided: string }

export function fixesContinued(context: RequestContext, pr: number, cardId: number | null, words: string): FixesContinued {
  const head = context.observed(pr)?.head ?? null
  if (head === null)
    return { done: false, why: `PR #${pr} is past its review round limit and the bus has observed no head of it to name in continue-fixes` }
  const decided = `${CONTINUE_FIXES} PR #${pr} at ${head}: ${words}`
  const written = bound(context, decided, cardId)
  if (!written.done)
    return { done: false, why: `PR #${pr} is past its review round limit and continue-fixes is not written: ${written.why}` }
  return { done: true, why: `continue-fixes for PR #${pr} at ${head}: ${written.why}`, decided }
}

interface Choice {
  id: string
  request: number
  wait: Wait
  chosen: ChosenAnswer
  said: string
  words: string
  word: OwnerWord
}

interface CardChoice extends Choice {
  at: Answered
}

function readByNoDecisionParser(written: string): string {
  return written.replace(/\s+/g, ' ').replaceAll('-', '\u2011').replaceAll('·', '•').replaceAll('#', '№').replace(/\b([QW])(?=\d)/g, '$1\u2011')
}

function besideTheChoice({ option, record }: ChosenAnswer): string {
  const beside = [`${option.label}: ${option.effect}`, ...(record.comment === null ? [] : [record.comment])].join(' — ')
  return `${CHOICE_BESIDE}"${readByNoDecisionParser(beside)}"`
}

const left: (choice: Choice, why: string) => Executed = ({ word }, why) => ({ done: false, why: `${why}; owner word ${word.file} ${word.release() ? 'left unused' : unreleasedWord(word.file)}` })

const told: (lines: readonly string[]) => Executed = lines => ({ done: true, why: lines.filter(line => line !== '').join('; ') })

function commentBound(context: RequestContext, { chosen, wait, words }: Choice): string {
  return chosen.record.comment === null ? '' : decisionOf(context, wait, words)
}

function closedByTheMove(context: RequestContext, choice: Choice, move: Move | Binding, bind: () => string): Executed {
  const { id, request, said } = choice
  if (!('within' in move))
    return left(choice, `${id} stays open: ${move.line}`)
  const outcome = closedWith(context, request, id, said, move)
  return outcome.closed ? told([`closed ${id}: ${said}`, outcome.within, move.after(), bind()]) : left(choice, outcome.refusal)
}

function closedAndBound(context: RequestContext, choice: Choice, within: () => string): Executed {
  return closedByTheMove(context, choice, { within, after: () => decisionOf(context, choice.wait, choice.words) }, () => '')
}

function answered(context: RequestContext, choice: CardChoice): Executed {
  const { at, id, wait, words } = choice
  const limited = roundLimitedPr(context, wait, at.cardId)
  if (limited !== null) {
    const fixes = fixesContinued(context, limited, at.cardId, decisionOnAWait(id, words))
    return fixes.done ? closedByTheMove(context, choice, { within: () => fixes.why, after: () => '' }, () => '') : left(choice, `${id} stays open: ${fixes.why}`)
  }
  const open = openHeadOf(context, at.wait.pr)
  const move = typeof open === 'string'
    ? noActionMove(context, at, `${open}, so no answer round is queued`)
    : { within: () => '', after: () => answerRoundOnARefusedMerge(context, id, at.cardId, at.wait.pr, words) }
  return closedByTheMove(context, choice, move, () => '')
}

function widened(context: RequestContext, choice: CardChoice): Executed {
  const { at, id, said, chosen, word } = choice
  const result = widenOnOwnerWord(context, { ...at, answer: said }, word, { paths: chosen.question.paths, words: `${said} of ${id}` })
  return result.done ? told([result.why, commentBound(context, choice)]) : result
}

function downgradeAnswered(context: RequestContext, choice: CardChoice, recordedAs: (action: string) => string): Executed {
  const { at, id, request, said, chosen } = choice
  const askedBy = (wait: string): readonly string[] => downgradeAskedOn(query => context.port.events(context.db, query), wait)?.actions ?? []
  const [action] = askedBy(id)
  if (action === undefined)
    return left(choice, `${id} stays open: it asks about no weaker witness`)
  const binding = bindingWordsToTheCard(context, at.cardId, `${decisionOnAWait(id, recordedAs(action))}${besideTheChoice(chosen)}`)
  if (binding.decision === null)
    return left(choice, `${id} stays open: ${binding.line}`)
  const others = context.cards.openDecisionWaitsOfCard(at.cardId).map(wait => wait.id).filter(wait => wait !== id && askedBy(wait).length === 1 && askedBy(wait)[0] === action)
  const within = (): string => {
    const closed = others.filter(wait => context.port.ownerWaits.closeOwnerWait(context.db, context.now(), QUEUE_ACTOR, wait, said, request))
    return [recordedAs(action), binding.line, ...(closed.length === 0 ? [] : [`closed ${closed.join(', ')}`])].join('; ')
  }
  return closedByTheMove(context, choice, { within, after: () => 'the next intake --admit reads it' }, () => '')
}

function growthAllowed(context: RequestContext, choice: CardChoice): Executed {
  const { at, id, said, chosen } = choice
  const growth = growthAskedIn(chosen.question.text)
  const binding = growth === null ? { line: 'its question names no grown row to allow', decision: null } : bindingWordsToTheCard(context, at.cardId, `${decisionOnAWait(id, `${said}: allow ${growth}`)}${besideTheChoice(chosen)}`)
  return closedByTheMove(context, choice, binding.decision === null ? binding : { within: () => binding.line, after: () => '' }, () => '')
}

const MOVES_WITHOUT_A_CARD = {
  'keep-open': (_context: RequestContext, { id, said }: Choice): Executed => ({ done: true, why: `${id} stays open on the owner's ${said}` }),
  'window-takes': (context: RequestContext, choice: Choice): Executed => {
    const { id, request, wait, said } = choice
    return closedAndBound(context, choice, () => raiseDeadEnd(context, { id, request, cardId: wait.card_id, pr: wait.pr, answer: said }, 'the owner leaves it to the window'))
  },
} satisfies Partial<Record<OptionAction, (context: RequestContext, choice: Choice) => Executed>>

const MOVES_OF_A_CARD: Readonly<Record<Exclude<OptionAction, keyof typeof MOVES_WITHOUT_A_CARD>, (context: RequestContext, choice: CardChoice) => Executed>> = {
  'merge': (context, choice) => closedByTheMove(context, choice, mergeMove(context, choice.at), () => ''),
  'review': (context, choice) => closedByTheMove(context, choice, reviewMove(context, choice.at), () => commentBound(context, choice)),
  'answer': answered,
  'launch': (context, choice) => closedByTheMove(context, choice, launchMove(context, choice.at), () => commentBound(context, choice)),
  'widen': widened,
  'allow-downgrade': (context, choice) => downgradeAnswered(context, choice, action => action),
  'allow-growth': growthAllowed,
}

function moved(context: RequestContext, choice: Choice): Executed {
  const { id, request, wait, chosen, words } = choice
  const { action } = chosen.option
  if (action === undefined && !isDowngradeWait(id))
    return closedAndBound(context, choice, () => '')
  if (action === 'keep-open' || action === 'window-takes')
    return MOVES_WITHOUT_A_CARD[action](context, choice)
  if (wait.card_id === null)
    return left(choice, `${id} stays open: it names no card to ${action ?? 'keep a witness of'}`)
  const pr = wait.pr ?? openPrOfCard(context.db, wait.card_id)
  const at: Answered = { id, request, cardId: wait.card_id, wait: { state: OPEN_WAIT, card_id: wait.card_id, need: wait.need, pr }, answer: words }
  return action === undefined ? downgradeAnswered(context, { ...choice, at }, keptAsAsked) : MOVES_OF_A_CARD[action](context, { ...choice, at })
}

export function answeredByOption(context: RequestContext, request: number, id: string | null, payload: RequestPayload): Executed | null {
  const question = id === null ? null : askedOnTheWait(context, id)
  if (id === null || question === null)
    return null
  const wait = context.cards.ownerWaitOf(id)
  if (wait === null || wait.state !== OPEN_WAIT)
    return { done: false, why: `${id} is no open owner wait; nothing moves` }
  if (text(payload.from) !== ANSWER_SOURCE)
    return { done: false, why: `owner.answer needs the owner's option and --from ${ANSWER_SOURCE}` }
  const chosen = payload.answer === undefined ? wordsRefused(id, question) : answerChecked(id, question, payload.answer)
  if ('refused' in chosen)
    return { done: false, why: chosen.refused.join('; ') }
  const line = answerLine(id, chosen.record)
  const word = consumeOwnerWord(context.ownerChannel, line, context.clock())
  if (word === null)
    return { done: false, why: `${OWNER_WORD_NOT_FOUND}: the owner's answer to ${id} is the line "${line}" in the owner channel` }
  const said = `option ${chosen.record.option}`
  return moved(context, { id, request, wait, chosen, said, words: `${said}${besideTheChoice(chosen)}`, word })
}
