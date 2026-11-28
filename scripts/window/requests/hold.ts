import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed, RequestPayload } from './request.js'
import { reasonUntilMerged, releaseHoldAndQueueAgain } from '../../core/card-hold.js'
import { appendEvent, CARD_HELD, CARD_RELEASED, cardIdOf, holdThatStays, inTransaction, QUEUE_ACTOR, withdrawQueuedTasksOfHeldCard } from './reach.js'
import { text } from './request.js'

function reasonOf(payload: RequestPayload, type: typeof CARD_HELD | typeof CARD_RELEASED): string | null {
  const reason = text(payload.reason)
  const until = type === CARD_HELD ? cardIdOf(payload.untilMerged) : null
  return reason === null || until === null ? reason : reasonUntilMerged(reason, until)
}

export function holdFor(context: RequestContext, request: number, payload: RequestPayload, type: typeof CARD_HELD | typeof CARD_RELEASED): Executed {
  const cardId = cardIdOf(payload.card)
  const reason = reasonOf(payload, type)
  if (cardId === null || (type === CARD_HELD && reason === null))
    return { done: false, why: type === CARD_HELD ? 'hold needs a card and the reason the owner holds it' : 'release names no card' }
  const ts = context.now()
  const dedupeKey = `${type}:request-${request}`
  const { requeued, withdrawn } = inTransaction(context.db, () => {
    if (type === CARD_RELEASED)
      return { requeued: releaseHoldAndQueueAgain(context.db, ts, cardId, { dedupeKey, reason, request, after: `request-${request}` }).requeued, withdrawn: [] }
    appendEvent(context.db, { ts, type, actor: QUEUE_ACTOR, cardId, pr: null, head: null, dedupeKey, payload: { request, ...(reason === null ? {} : { reason }) }, legacy: false })
    return { requeued: [], withdrawn: withdrawQueuedTasksOfHeldCard(context.db, ts, cardId, request) }
  })
  const stays = type === CARD_RELEASED ? holdThatStays(context.db, cardId) : null
  const withdrawnLine = withdrawn.length === 0 ? '' : `; withdrawn: ${withdrawn.join(', ')}`
  return { done: true, why: `${type} #${cardId}${reason === null ? '' : `: ${reason}`}${withdrawnLine}${stays ?? (requeued.length === 0 ? '' : `; queued again: ${requeued.join(', ')}`)}` }
}

export const execute: RequestExecutor = (context, request, payload) => holdFor(context, request, payload, CARD_HELD)
