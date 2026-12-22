import type { DatabaseSync } from 'node:sqlite'
import type { BusEventRow, BusLease } from '../../core/bus-contract.js'
import type { ReviewStatus, StatusPublisher } from '../../ports/github-status.js'
import type { GitHub } from '../../ports/github.js'
import type { NO_ISOLATION } from '../../ports/isolation.js'
import { CARD_ANSWERED, CARD_STARTED } from '../../core/events.js'
import { REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'
import { Meter } from '../../ports/meter.js'
import { ciOf } from '../../ports/snapshot.js'

export type VerdictWord = 'pass' | 'changes'
export type TechnicalReason = 'stale_head' | 'github_error' | 'ci_not_ready' | 'ci_red' | 'review_failed' | typeof NO_ISOLATION

export type Denial
  = | { kind: 'technical', reason: TechnicalReason, detail: string }
    | { kind: 'authority', rule: 'reviewer_is_author', detail: string }

export type VerdictOutcome = { kind: 'recorded' } | { kind: 'denied', denial: Denial }

export interface AuthorBus {
  EITHER_JOURNAL: 'either'
  events: (db: DatabaseSync, query: { card: number, legacy: 'either' }) => BusEventRow[]
}

export interface VerdictBus<Q extends string> extends AuthorBus {
  assertHeld: (db: DatabaseSync, lease: BusLease<Q>) => void
}

export interface VerdictRequest<Q extends string> {
  lease: BusLease<Q>
  verdict: VerdictWord
  reviewerSession: string
}

const REPO = 'repos/{owner}/{repo}'
const STATUS_STATE: Record<VerdictWord, ReviewStatus['state']> = { pass: 'success', changes: 'failure' }
const AUTHOR_TURNS: readonly string[] = [CARD_STARTED, CARD_ANSWERED]

interface Pull {
  state?: string
  head?: { sha?: string }
}

function sessionsIn(payload: Record<string, unknown>): string[] {
  const listed = Array.isArray(payload.sessions) ? payload.sessions.map(each => (each as { id?: unknown } | null)?.id) : []
  return [payload.session, ...listed].filter((each): each is string => typeof each === 'string' && each !== '')
}

export function authorSessions(bus: AuthorBus, db: DatabaseSync, cardId: number): Set<string> {
  const rows = bus.events(db, { card: cardId, legacy: bus.EITHER_JOURNAL }).filter(row => row.legacy || AUTHOR_TURNS.includes(row.type))
  const sessions = new Set<string>()
  for (const row of rows) {
    try {
      const payload = JSON.parse(String(row.payload)) as unknown
      if (payload !== null && typeof payload === 'object')
        sessionsIn(payload as Record<string, unknown>).forEach(session => sessions.add(session))
    }
    catch {}
  }
  return sessions
}

function technical(reason: TechnicalReason, detail: string): Denial {
  return { kind: 'technical', reason, detail }
}

export function freshDenial(gitHub: GitHub, lease: BusLease, nowMs: () => number, requiredCheck: string): Denial | null {
  const meter = new Meter(gitHub, nowMs)
  try {
    const pull = meter.get(`${REPO}/pulls/${lease.pr}`) as Pull
    if (pull.state !== 'open' || pull.head?.sha !== lease.head)
      return technical('stale_head', `#${lease.pr} is ${pull.state ?? 'unknown'} at ${pull.head?.sha ?? 'no head'}, the lease is for ${lease.head}`)
    const ci = ciOf(meter, lease.head!, requiredCheck)
    if (ci === 'red')
      return technical('ci_red', `CI is red on ${lease.head}`)
    return ci === 'green' ? null : technical('ci_not_ready', `CI is ${ci} on ${lease.head}`)
  }
  catch (error) {
    return technical('github_error', error instanceof Error ? error.message : String(error))
  }
}

export function recordVerdict<Q extends string>(bus: VerdictBus<Q>, db: DatabaseSync, gitHub: GitHub, publish: StatusPublisher, request: VerdictRequest<Q>, nowMs: () => number, requiredCheck: string): VerdictOutcome {
  const { lease } = request
  bus.assertHeld(db, lease)
  if (authorSessions(bus, db, lease.cardId).has(request.reviewerSession))
    return { kind: 'denied', denial: { kind: 'authority', rule: 'reviewer_is_author', detail: `session ${request.reviewerSession} wrote card #${lease.cardId}` } }
  const denial = freshDenial(gitHub, lease, nowMs, requiredCheck)
  if (denial !== null)
    return { kind: 'denied', denial }
  try {
    publish({ commit: lease.head!, state: STATUS_STATE[request.verdict], context: REVIEW_STATUS_CONTEXT, description: `review verdict ${request.verdict} for card #${lease.cardId} by ${request.reviewerSession}` })
  }
  catch (error) {
    return { kind: 'denied', denial: technical('github_error', error instanceof Error ? error.message : String(error)) }
  }
  return { kind: 'recorded' }
}
