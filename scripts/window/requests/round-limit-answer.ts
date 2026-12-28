import type { OwnerWaitRow } from '../../core/card/card-reads.js'
import type { Question, Refused } from '../../core/ports/question.js'
import type { RequestContext } from './context.js'
import { isDowngradeWait } from '../../core/card/downgrade-wait.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { allowMergeOfPrAtHead, openPrOfCard, OWNER_SOURCE } from './reach.js'

type LimitedWait = Pick<OwnerWaitRow, 'id' | 'need' | 'pr' | 'card_id'>

export const NEEDS_A_DECISION_ANSWERS: ReadonlySet<string> = new Set(['decision', 'command'])

export function continueFixesOfPrAtHead(pr: number, head: string): string {
  return `continue-fixes PR #${pr} at ${head}`
}

export function roundLimitedPr(context: RequestContext, wait: LimitedWait, card: number | null): number | null {
  if (!NEEDS_A_DECISION_ANSWERS.has(wait.need) || isDowngradeWait(wait.id))
    return null
  const pr = wait.pr ?? (card === null ? null : openPrOfCard(context.port, card))
  return pr !== null && context.port.changesRoundsOf(pr) >= context.port.reviewRounds ? pr : null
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
