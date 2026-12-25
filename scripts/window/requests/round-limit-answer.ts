import type { OwnerWaitRow } from '../../core/card-reads.js'
import type { Question, QuestionKind, Refused } from '../../core/question.js'
import type { RequestContext } from './context.js'
import { isDowngradeWait } from '../../core/downgrade-wait.js'
import { pnpmCommand } from '../../core/owner-commands.js'
import { askedOnTheWait, wordsRefused } from './asked-question.js'
import { allowMergeOfPrAtHead, changesRoundsOf, openPrOfCard, OWNER_SOURCE, OWNER_WAIT_OPENED } from './reach.js'

type LimitedWait = Pick<OwnerWaitRow, 'id' | 'need' | 'pr' | 'card_id'>

export const NEEDS_A_DECISION_ANSWERS: ReadonlySet<string> = new Set(['decision', 'command'])
const HEAD_NOT_OBSERVED = '<full head sha>'

export function continueFixesOfPrAtHead(pr: number, head: string): string {
  return `continue-fixes PR #${pr} at ${head}`
}

export function roundLimitedPr(context: RequestContext, wait: LimitedWait, card: number | null): number | null {
  if (!NEEDS_A_DECISION_ANSWERS.has(wait.need) || isDowngradeWait(wait.id))
    return null
  const pr = wait.pr ?? (card === null ? null : openPrOfCard(context.db, card))
  return pr !== null && changesRoundsOf(context.db, context.port, pr) >= context.port.reviewRounds ? pr : null
}

function decisionCommands(pr: number, head: string, card: number | null): string {
  const boundTo = card === null ? [] : ['--card', `'#${card}'`]
  return [allowMergeOfPrAtHead(pr, head), continueFixesOfPrAtHead(pr, head)].map(words => pnpmCommand('decisions:add', ...boundTo, `"${OWNER_SOURCE} ${words}"`)).join(' or ')
}

export function movedHeadRefused(context: RequestContext, id: string, question: Question | Refused): Refused | null {
  if ('refused' in question || question.at === undefined)
    return null
  const { pr, head } = question.at
  const now = context.observed(pr)?.head ?? null
  if (now === head)
    return null
  const asked = `${id} asks about PR #${pr} at ${head}`
  return { refused: [now === null ? `${asked}, and the bus has observed no head of it; nothing moves` : `${asked}, and its head is now ${now}; no decision is written; decide on the new head with ${decisionCommands(pr, now, question.card)}`] }
}

export function kindBoundToAHead(context: RequestContext, id: string): QuestionKind | null {
  const question = askedOnTheWait(context, id)
  return question === null || 'refused' in question || question.at === undefined ? null : question.kind
}

function openedWithACommand(context: RequestContext, id: string): boolean {
  const [opened] = context.port.events(context.db, { types: [OWNER_WAIT_OPENED], keys: [`${OWNER_WAIT_OPENED}:${id}`], limit: 1 })
  return typeof opened?.data?.command === 'string'
}

export function wordsRefusedAtTheLimit(context: RequestContext, wait: LimitedWait): string | null {
  if (openedWithACommand(context, wait.id))
    return null
  const question = askedOnTheWait(context, wait.id)
  const pr = roundLimitedPr(context, wait, wait.card_id)
  if (question !== null && (pr !== null || kindBoundToAHead(context, wait.id) !== null))
    return wordsRefused(wait.id, question).refused.join('; ')
  if (question !== null || pr === null)
    return null
  return `${wait.id} was opened at the review round limit of PR #${pr} without a question, so words do not answer it; nothing moves; decide with ${decisionCommands(pr, context.observed(pr)?.head ?? HEAD_NOT_OBSERVED, wait.card_id)}`
}
