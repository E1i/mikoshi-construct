import { CARD_CLOSED, CARD_VERIFIED } from '../core/events.js'

export const DELIVERED_KIND = 'close-delivered'
export const MERGED_PR_STATE = 'merged'
const DELIVERED_VERIFICATION = 'review'

export interface DeliveredAsk {
  request: number
  cardId: number
  pr: number
  reason: string
  actor: string
  ts: string
}

export interface DeliveredFacts {
  cardState: string | null
  held: boolean
  ended: boolean
  hasBody: boolean
  prState: string | null
  openPr: number | null
  liveSession: string | null
  blocks: readonly number[]
}

export interface DeliveredEvent {
  ts: string
  type: string
  actor: string
  cardId: number
  pr: number
  head: null
  dedupeKey: string
  payload: Record<string, unknown>
  legacy: false
}

export type DeliveredVerdict = { done: false, why: string } | { done: true, why: string, events: DeliveredEvent[] }

function refusalOf(ask: DeliveredAsk, facts: DeliveredFacts): string | null {
  const card = `#${ask.cardId}`
  if (!facts.held)
    return `the bus holds no card ${card}`
  if (facts.ended)
    return `card ${card} is ${facts.cardState ?? 'ended'}; there is nothing to close`
  if (!facts.hasBody)
    return `card ${card} has no admitted body; a card with no body ends with drop`
  if (facts.prState !== MERGED_PR_STATE)
    return `PR #${ask.pr} is ${facts.prState === null ? 'not recorded by the bus' : facts.prState}, not merged, so it delivered nothing to close ${card} on`
  if (facts.openPr !== null)
    return `card ${card} has its own open PR #${facts.openPr}; it closes through that PR, not as delivered`
  if (facts.liveSession !== null)
    return `card ${card} has a live session (${facts.liveSession}); close it as delivered once that session ends`
  return null
}

function closingEvents(ask: DeliveredAsk): DeliveredEvent[] {
  const sharedBy = `${DELIVERED_KIND} request ${ask.request}`
  const shared = { ts: ask.ts, actor: ask.actor, cardId: ask.cardId, pr: ask.pr, head: null, legacy: false } as const
  return [
    { ...shared, type: CARD_VERIFIED, dedupeKey: `${CARD_VERIFIED}:${DELIVERED_KIND}:${ask.cardId}:${ask.pr}`, payload: { pr: ask.pr, sharedBy, verification: DELIVERED_VERIFICATION, detail: ask.reason } },
    { ...shared, type: CARD_CLOSED, dedupeKey: `${CARD_CLOSED}:${DELIVERED_KIND}:${ask.cardId}`, payload: { verification: DELIVERED_VERIFICATION } },
  ]
}

function freedLine(blocks: readonly number[]): string {
  return blocks.length === 0 ? 'it blocks no card' : `frees ${blocks.map(card => `#${card}`).join(', ')}`
}

export function deliveredClose(ask: DeliveredAsk, facts: DeliveredFacts): DeliveredVerdict {
  const refusal = refusalOf(ask, facts)
  if (refusal !== null)
    return { done: false, why: `${DELIVERED_KIND} #${ask.cardId} refused: ${refusal}` }
  return { done: true, why: `${CARD_CLOSED} #${ask.cardId} as delivered by merged PR #${ask.pr}: ${ask.reason}; ${freedLine(facts.blocks)}`, events: closingEvents(ask) }
}
