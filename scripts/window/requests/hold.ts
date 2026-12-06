import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed, RequestPayload } from './request.js'
import { heldLiftOf, releaseHoldAndQueueAgainOn } from '../../core/card-hold.js'
import { appendEvent, CARD_HELD, CARD_RELEASED, cardIdOf, holdThatStaysOn, inTransaction, QUEUE_ACTOR, withdrawQueuedTasksOfHeldCardOn } from './reach.js'
import { text } from './request.js'

const UNTIL_A_CARD_MERGES = /\buntil\s+#(\d+)\s+(?:merges|is merged|has merged)\b/i

function mergeNamedOnlyInText(reason: string | null, untilMerged: number | null): string | null {
  const named = reason === null || untilMerged !== null ? null : UNTIL_A_CARD_MERGES.exec(reason)
  return named === null ? null : `#${named[1]}`
}

export function holdFor(context: RequestContext, request: number, payload: RequestPayload, type: typeof CARD_HELD | typeof CARD_RELEASED): Executed {
  const cardId = cardIdOf(payload.card)
  const reason = text(payload.reason)
  if (cardId === null || (type === CARD_HELD && reason === null))
    return { done: false, why: type === CARD_HELD ? 'hold needs a card and the reason the owner holds it' : 'release names no card' }
  const textOnly = type === CARD_HELD ? mergeNamedOnlyInText(reason, cardIdOf(payload.untilMerged)) : null
  if (textOnly !== null)
    return { done: false, why: `hold #${cardId} names until ${textOnly} merges only in its reason, and nothing lifts a reason; hold again with --until-merged ${textOnly}` }
  const ts = context.now()
  const dedupeKey = `${type}:request-${request}`
  const holds = context.holds()
  const { requeued, withdrawn } = inTransaction(context.db, () => {
    if (type === CARD_RELEASED)
      return { requeued: releaseHoldAndQueueAgainOn(holds, ts, cardId, { dedupeKey, reason, request, after: `request-${request}` }).requeued, withdrawn: [] }
    appendEvent(context.db, { ts, type, actor: QUEUE_ACTOR, cardId, pr: null, head: null, dedupeKey, payload: { request, ...(reason === null ? {} : { reason }), ...heldLiftOf(cardIdOf(payload.untilMerged)) }, legacy: false })
    return { requeued: [], withdrawn: withdrawQueuedTasksOfHeldCardOn(holds, ts, cardId, request) }
  })
  const stays = type === CARD_RELEASED ? holdThatStaysOn(holds, cardId) : null
  const withdrawnLine = withdrawn.length === 0 ? '' : `; withdrawn: ${withdrawn.join(', ')}`
  return { done: true, why: `${type} #${cardId}${reason === null ? '' : `: ${reason}`}${withdrawnLine}${stays ?? (requeued.length === 0 ? '' : `; queued again: ${requeued.join(', ')}`)}` }
}

export const execute: RequestExecutor = (context, request, payload) => holdFor(context, request, payload, CARD_HELD)
