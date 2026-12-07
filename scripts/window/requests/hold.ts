import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed, RequestPayload } from './request.js'
import { heldLiftOf, holdEndOf, releaseHoldAndQueueAgainOn } from '../../core/card-hold.js'
import { appendEvent, CARD_HELD, CARD_RELEASED, cardIdOf, holdThatStaysOn, inTransaction, QUEUE_ACTOR, withdrawQueuedTasksOfHeldCardOn } from './reach.js'
import { text } from './request.js'

export { holdEndOf }

const UNTIL_A_CARD_MERGES = /\buntil\s+#(\d+)\s+(?:merges|is merged|has merged)\b/i
const UNTIL_A_TIME = /\buntil\s+(\d{4}-\d{2}-\d{2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}:\d{2}\b)/i

function mergeNamedOnlyInText(reason: string | null, untilMerged: number | null): string | null {
  const named = reason === null || untilMerged !== null ? null : UNTIL_A_CARD_MERGES.exec(reason)
  return named === null ? null : `#${named[1]}`
}

function endNamedOnlyInText(reason: string | null, until: string | null): string | null {
  const named = reason === null || until !== null ? null : UNTIL_A_TIME.exec(reason)
  return named === null ? null : named[1]!
}

function refusalOfTextOnly(cardId: number, reason: string | null, payload: RequestPayload): string | null {
  const merge = mergeNamedOnlyInText(reason, cardIdOf(payload.untilMerged))
  if (merge !== null)
    return `hold #${cardId} names until ${merge} merges only in its reason, and nothing lifts a reason; hold again with --until-merged ${merge}`
  const end = endNamedOnlyInText(reason, holdEndOf(payload.until))
  return end === null ? null : `hold #${cardId} names its end time ${end} only in its reason, and nothing lifts a reason; hold again with --until <ISO time with its zone, as 2026-12-06T22:00+07:00>`
}

export function holdFor(context: RequestContext, request: number, payload: RequestPayload, type: typeof CARD_HELD | typeof CARD_RELEASED): Executed {
  const cardId = cardIdOf(payload.card)
  const reason = text(payload.reason)
  if (cardId === null || (type === CARD_HELD && reason === null))
    return { done: false, why: type === CARD_HELD ? 'hold needs a card and the reason the owner holds it' : 'release names no card' }
  if (type === CARD_HELD && payload.until !== undefined && holdEndOf(payload.until) === null)
    return { done: false, why: `hold #${cardId} names an end time that is not an ISO time with its zone: ${String(payload.until)}; hold again with --until <ISO time with its zone, as 2026-12-06T22:00+07:00>` }
  const textOnly = type === CARD_HELD ? refusalOfTextOnly(cardId, reason, payload) : null
  if (textOnly !== null)
    return { done: false, why: textOnly }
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
