import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed, RequestPayload } from './request.js'
import { heldLiftOf, holdEndOf, holdRefusalOf, releaseHoldAndQueueAgainOn } from '../../core/card-hold.js'
import { appendEvent, CARD_HELD, CARD_RELEASED, cardIdOf, holdThatStaysOn, inTransaction, QUEUE_ACTOR, withdrawQueuedTasksOfHeldCardOn } from './reach.js'
import { text } from './request.js'

export function holdFor(context: RequestContext, request: number, payload: RequestPayload, type: typeof CARD_HELD | typeof CARD_RELEASED): Executed {
  const cardId = cardIdOf(payload.card)
  const reason = text(payload.reason)
  if (cardId === null || (type === CARD_HELD && reason === null))
    return { done: false, why: type === CARD_HELD ? 'hold needs a card and the reason the owner holds it' : 'release names no card' }
  const refused = holdRefusalOf({ type, cardId, reason, untilMerged: cardIdOf(payload.untilMerged), until: payload.until })
  if (refused !== null)
    return { done: false, why: refused }
  const ts = context.now()
  const dedupeKey = `${type}:request-${request}`
  const holds = context.holds()
  const { requeued, withdrawn } = inTransaction(context.db, () => {
    if (type === CARD_RELEASED)
      return { requeued: releaseHoldAndQueueAgainOn(holds, ts, cardId, { dedupeKey, reason, request, after: `request-${request}` }).requeued, withdrawn: [] }
    appendEvent(context.db, { ts, type, actor: QUEUE_ACTOR, cardId, pr: null, head: null, dedupeKey, payload: { request, ...(reason === null ? {} : { reason }), ...heldLiftOf(cardIdOf(payload.untilMerged), holdEndOf(payload.until)) }, legacy: false })
    return { requeued: [], withdrawn: withdrawQueuedTasksOfHeldCardOn(holds, ts, cardId, request) }
  })
  const stays = type === CARD_RELEASED ? holdThatStaysOn(holds, cardId) : null
  const withdrawnLine = withdrawn.length === 0 ? '' : `; withdrawn: ${withdrawn.join(', ')}`
  return { done: true, why: `${type} #${cardId}${reason === null ? '' : `: ${reason}`}${withdrawnLine}${stays ?? (requeued.length === 0 ? '' : `; queued again: ${requeued.join(', ')}`)}` }
}

export const execute: RequestExecutor = (context, request, payload) => holdFor(context, request, payload, CARD_HELD)
