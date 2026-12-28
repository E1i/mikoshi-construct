import type { DropPlan } from '../../policy/decisions-in-use.js'
import type { RequestContext, RequestExecutor } from './context.js'
import { decisionsDropCommand } from '../../core/command-registry/owner-commands.js'
import { DECISION_EXPIRED, declaredPayload } from '../../core/events/events.js'
import { dropPlanOf } from '../../policy/decisions-in-use.js'
import { DROPPED_BY_THE_OWNER } from '../../policy/decisions/index.js'
import { consumeOwnerWord, OWNER, ownerMoveUnsaid } from './reach.js'
import { text } from './request.js'

function numbersOf(value: unknown): number[] {
  return Array.isArray(value) && value.every(each => Number.isSafeInteger(each) && each > 0) ? value : []
}

function droppedBefore(context: RequestContext): ReadonlySet<unknown> {
  return new Set(context.port.events({ types: [DECISION_EXPIRED] })
    .filter(event => event.actor === OWNER && event.data?.reason === DROPPED_BY_THE_OWNER)
    .map(event => event.data?.decision_id))
}

function dropped(context: RequestContext, asked: readonly number[], reason: string | null, evenInUse: boolean): DropPlan {
  return context.port.inTransaction(() => {
    const gone = droppedBefore(context)
    const inForce = context.port.decisionsInForceAt(context.clock()).filter(decision => !gone.has(decision.decisionId))
    const plan = dropPlanOf(asked, inForce, context.port, evenInUse)
    for (const { decision: { decisionId } } of plan.dropped) {
      const payload = declaredPayload(DECISION_EXPIRED, { decision_id: decisionId, reason: DROPPED_BY_THE_OWNER, ...(reason === null ? {} : { owner_reason: reason }) })
      context.port.appendEvent({ ts: context.now(), type: DECISION_EXPIRED, actor: OWNER, cardId: null, pr: null, head: null, dedupeKey: `${DECISION_EXPIRED}:${decisionId}:${DROPPED_BY_THE_OWNER}`, payload, legacy: false })
    }
    return plan
  })
}

function outcomeOf(plan: DropPlan, reason: string | null): string[] {
  return [
    ...plan.dropped.map(({ decision, stops }) => `D-${decision.decisionId} dropped${stops.length === 0 ? '' : ` though in use: ${stops.join(', ')}`}`),
    ...plan.inUse.map(({ decision, stops }) => `D-${decision.decisionId} is in use and stays in force, without it ${stops.join(', ')}, and the owner drops it with ${decisionsDropCommand({ decisions: [decision.decisionId], reason, yes: true })}`),
    ...plan.missing.map(decisionId => `D-${decisionId} is not in force`),
  ]
}

export const execute: RequestExecutor = (context, _request, payload) => {
  const asked = numbersOf(payload.decisions)
  if (asked.length === 0)
    return { done: false, why: 'decisions:drop names no decision' }
  const [reason, yes] = [text(payload.reason), payload.yes === true]
  const command = decisionsDropCommand({ decisions: asked, reason, yes })
  const word = consumeOwnerWord(context.ownerChannel, command, context.clock())
  if (word === null)
    return { done: false, why: ownerMoveUnsaid(command) }
  try {
    const plan = dropped(context, asked, reason, yes)
    return { done: plan.dropped.length > 0, why: [...outcomeOf(plan, reason), `owner word ${word.file} used`].join('; ') }
  }
  catch (error) {
    word.release()
    throw error
  }
}
