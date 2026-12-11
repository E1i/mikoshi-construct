import type { RequestContext } from './context.js'
import type { Executed } from './request.js'
import { ownerMoveExecutor } from './owner-move.js'
import { appendEvent, CARD_ANSWERED, cardBodyText, CHANGES_CARD, DEFERRED_CARD, FALLEN_CARD, IN_REVIEW_CARD, OWNER, QUEUED_CARD, queueTaskWithin, READY_CARD, RUNNING_CARD, STOPPED_CARD } from './reach.js'
import { liveTaskOf } from './request.js'

export const OWNER_LAUNCH_SOURCE = 'owner-launch'

const LAUNCHABLE_STATES: ReadonlySet<string | null> = new Set([null, QUEUED_CARD, STOPPED_CARD, FALLEN_CARD, DEFERRED_CARD])
const WITH_AN_OPEN_PR = 'owner.answer on its wait, or owner.requeue of its task'
const FITTING_MOVE: ReadonlyMap<string, string> = new Map([
  [RUNNING_CARD, 'owner.stop, then owner.launch'],
  [IN_REVIEW_CARD, WITH_AN_OPEN_PR],
  [CHANGES_CARD, WITH_AN_OPEN_PR],
  [READY_CARD, 'owner.answer on its merge wait'],
])

export function launchRefusalOfState(cardId: number, state: string | null): string | null {
  if (LAUNCHABLE_STATES.has(state))
    return null
  const fits = FITTING_MOVE.get(state ?? '') ?? 'none: the card has ended'
  return `card #${cardId} is ${state}, and owner.launch moves only a card that is queued or stopped; the move that fits: ${fits}`
}

export function backToTheQueue(context: RequestContext, cardId: number, request: number, ts: string): string {
  if (context.heldCard(cardId)?.state !== STOPPED_CARD)
    return ''
  appendEvent(context.db, { ts, type: CARD_ANSWERED, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${CARD_ANSWERED}:${OWNER_LAUNCH_SOURCE}:${cardId}:${request}`, payload: { source: OWNER_LAUNCH_SOURCE }, legacy: false })
  return `card #${cardId} is back in the queue from its stop; `
}

export function ownerLaunch(context: RequestContext, request: number, cardId: number, ts: string): Executed {
  const { db } = context
  const session = context.openSessionOf(cardId)
  const refusal = context.routeOf(cardId, true) ?? launchRefusalOfState(cardId, context.heldCard(cardId)?.state ?? null) ?? (cardBodyText(db, cardId) === null ? `card #${cardId} has no admitted body in the bus, so there is nothing to launch` : session === null ? null : `card #${cardId} runs the session started at event ${session}; a second session cannot share its tree`)
  if (refusal !== null)
    return { done: false, why: refusal }
  const queued = backToTheQueue(context, cardId, request, ts)
  if (liveTaskOf(db, cardId)?.queue !== 'launch')
    queueTaskWithin(db, ts, { queue: 'launch', cardId, generation: `owner-${request}` })
  const task = liveTaskOf(db, cardId)
  return task?.queue === 'launch' ? { done: true, why: `${queued}the launch task ${task.task_key} of card #${cardId} is ${task.state}: the launch node starts it on its next lease, past its launch conditions` } : { done: false, why: `the bus rejected a launch task for card #${cardId}` }
}

export const execute = ownerMoveExecutor('owner.launch', ({ context, request, cardId, ts }) => ownerLaunch(context, request, cardId, ts), (context, cardId) => launchRefusalOfState(cardId, context.heldCard(cardId)?.state ?? null))
