import type { BusEventDraft } from '../core/ports/bus-contract.js'
import type { AbsorbedDenial } from '../policy/witness-denial.js'
import { CARD_CLOSED, CARD_VERIFIED } from '../core/events/events.js'
import { WITNESS_RUN_ASKED, witnessRunAsk } from '../policy/witness-denial.js'

export const DELIVERED_KIND = 'close-delivered'
export const MERGED_PR_STATE = 'merged'
const DELIVERED_VERIFICATION = 'review'
const PULL_READ = 200
const PULL_NOT_FOUND = 404
const CLOSED_PULL = 'closed'

export interface PullAnswer {
  status: number
  body: unknown
}

export interface UnreadPull {
  status: number | null
  message: string
}

export type PullReading<Closed> = { kind: 'answered', state: string | null, closed: Closed | null } | { kind: 'unread', unread: UnreadPull }

function messageOf(body: unknown): string | null {
  const message = (body as { message?: unknown } | null)?.message
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : null
}

export function pullReadingOf<Pull extends { state: string }, Closed extends { merged: boolean }>(read: () => PullAnswer, isPull: (body: unknown) => body is Pull, closedOf: (pull: Pull) => Closed): PullReading<Closed> {
  let answer: PullAnswer
  try {
    answer = read()
  }
  catch (error) {
    return { kind: 'unread', unread: { status: null, message: error instanceof Error ? error.message : String(error) } }
  }
  if (answer.status === PULL_NOT_FOUND)
    return { kind: 'answered', state: null, closed: null }
  if (answer.status !== PULL_READ)
    return { kind: 'unread', unread: { status: answer.status, message: messageOf(answer.body) ?? 'no message' } }
  if (!isPull(answer.body))
    return { kind: 'unread', unread: { status: answer.status, message: 'the body is not a pull request' } }
  if (answer.body.state !== CLOSED_PULL)
    return { kind: 'answered', state: answer.body.state, closed: null }
  const closed = closedOf(answer.body)
  return { kind: 'answered', state: closed.merged ? MERGED_PR_STATE : answer.body.state, closed }
}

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
  unreadPull: UnreadPull | null
  openPr: number | null
  liveSession: string | null
  blocks: readonly number[]
  unwitnessed: AbsorbedDenial | null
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

export type DeliveredVerdict = { done: false, why: string, ask?: BusEventDraft } | { done: true, why: string, events: DeliveredEvent[] }

function refusalOf(ask: DeliveredAsk, facts: DeliveredFacts): string | null {
  const card = `#${ask.cardId}`
  if (!facts.held)
    return `the bus holds no card ${card}`
  if (facts.ended)
    return `card ${card} is ${facts.cardState ?? 'ended'}; there is nothing to close`
  if (!facts.hasBody)
    return `card ${card} has no admitted body; a card with no body ends with drop`
  if (facts.prState === null && facts.unreadPull !== null)
    return `the bus has no record of PR #${ask.pr} and its GitHub read ${unreadLine(facts.unreadPull)}, so it cannot tell whether that PR merged; ask again once GitHub answers`
  if (facts.prState !== MERGED_PR_STATE)
    return `PR #${ask.pr} is ${facts.prState === null ? 'not recorded by the bus' : facts.prState}, not merged, so it delivered nothing to close ${card} on`
  if (facts.openPr !== null)
    return `card ${card} has its own open PR #${facts.openPr}; it closes through that PR, not as delivered`
  if (facts.liveSession !== null)
    return `card ${card} has a live session (${facts.liveSession}); close it as delivered once that session ends`
  return null
}

function unreadLine(unread: UnreadPull): string {
  return unread.status === null ? `threw: ${unread.message}` : `answered ${unread.status}: ${unread.message}`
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

function unwitnessedVerdict({ ts, cardId, pr }: DeliveredAsk, denial: AbsorbedDenial): DeliveredVerdict {
  const why = `${DELIVERED_KIND} #${cardId} refused: PR #${pr} delivers it only on a green record of its own witnesses: ${denial.detail}`
  const run = witnessRunAsk(ts, cardId, pr, denial)
  return run === null ? { done: false, why } : { done: false, why: `${why}; ${WITNESS_RUN_ASKED}`, ask: run }
}

export function deliveredClose(ask: DeliveredAsk, facts: DeliveredFacts): DeliveredVerdict {
  const refusal = refusalOf(ask, facts)
  if (refusal !== null)
    return { done: false, why: `${DELIVERED_KIND} #${ask.cardId} refused: ${refusal}` }
  if (facts.unwitnessed !== null)
    return unwitnessedVerdict(ask, facts.unwitnessed)
  return { done: true, why: `${CARD_CLOSED} #${ask.cardId} as delivered by merged PR #${ask.pr}: ${ask.reason}; ${freedLine(facts.blocks)}`, events: closingEvents(ask) }
}
