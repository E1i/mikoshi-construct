import type { BusLease } from '../../core/ports/bus-contract.js'
import type { VerdictRecords } from '../../core/pr/pull-request-records.js'
import type { ReviewStatus, StatusPublisher } from '../../ports/github-status.js'
import type { GitHub } from '../../ports/github.js'
import type { NO_ISOLATION } from '../../ports/isolation.js'
import { CLIENT_REFUSED } from '../../ports/client/index.js'
import { REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'
import { Meter } from '../../ports/meter.js'
import { ciOf } from '../../ports/snapshot.js'

export { CLIENT_REFUSED }

export type VerdictWord = 'pass' | 'changes'
export type TechnicalReason = 'stale_head' | 'github_error' | 'ci_not_ready' | 'ci_red' | 'review_failed' | typeof NO_ISOLATION | typeof CLIENT_REFUSED

export type Denial
  = | { kind: 'technical', reason: TechnicalReason, detail: string }
    | { kind: 'authority', rule: 'reviewer_is_author', detail: string }

export type VerdictOutcome = { kind: 'recorded' } | { kind: 'denied', denial: Denial }

export interface VerdictRequest<Q extends string> {
  lease: BusLease<Q>
  verdict: VerdictWord
  reviewerSession: string
}

const REPO = 'repos/{owner}/{repo}'
const STATUS_STATE: Record<VerdictWord, ReviewStatus['state']> = { pass: 'success', changes: 'failure' }

interface Pull {
  state?: string
  head?: { sha?: string }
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

export function recordVerdict<Q extends string>(repository: VerdictRecords<Q>, gitHub: GitHub, publish: StatusPublisher, request: VerdictRequest<Q>, nowMs: () => number, requiredCheck: string): VerdictOutcome {
  const { lease } = request
  repository.assertHeld(lease)
  if (repository.authorSessions(lease.cardId).has(request.reviewerSession))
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
