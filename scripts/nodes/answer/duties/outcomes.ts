import type { EventPayload } from '../../../core/events/events.js'
import type { WaitLift } from '../../../core/events/stored-event.js'
import type { BusAfterFailure, BusEventDraft as BusEvent, WindowDecisionOf } from '../../../core/ports/bus-contract.js'
import type { Question } from '../../../core/ports/question.js'
import type { AnswerRounds, DowngradeWaitOpen } from '../../../core/repositories/answer-repository.js'
import type { AnsweredCause } from '../../../core/repositories/answered-cause.js'
import type { SessionQuestion } from '../../../policy/session-question.js'
import type { AdmittedScope, Lease } from '../answer-source.js'
import { CARD_STOPPED, POLICY_DENIED, QUESTION_OWNER } from '../../../core/events/events.js'
import { QUEUED } from '../../../core/events/stored-event.js'
import { stoppedCardQuestion } from '../../../core/ports/bus-questions.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { cardDecisionCommand } from '../../../policy/shards.js'
import { UsageLimitReached } from '../../../ports/client/contract.js'
import { CLIENT_REFUSED } from '../../../ports/client/index.js'
import { NO_ISOLATION } from '../../../ports/isolation.js'
import { askedText, wideningAsked } from '../answer-questions.js'
import { admittedScopeOf } from '../answer-source.js'
import { namesAnOwnerPath } from './stale-question.js'

export type SupersededReason = 'old_card_body' | 'answered_cause'

export type AnswerTechnicalReason = 'nothing_to_answer' | 'no_card_tree' | 'card_tree_gone' | 'answer_failed' | 'left_nothing' | 'held_for_owner' | 'outside_touches' | 'repeated_stop' | 'closed_wait' | typeof CLIENT_REFUSED | typeof NO_ISOLATION | SupersededReason | DowngradeWaitOpen

export interface AnswerDenial {
  kind: 'technical'
  reason: AnswerTechnicalReason
  detail: string
}

export interface AnswerWait {
  kind: 'waiting'
  taskKey: string
  reason: string
  until: string
}

export type AnswerOutcome
  = | { kind: 'answered', taskKey: string, session: string, resumed: boolean, head: string }
    | { kind: 'published', taskKey: string, session: string, pr: number }
    | { kind: 'stopped', taskKey: string, reason: string, detail: string }
    | { kind: 'decided', taskKey: string, shard: string, question: string }
    | { kind: 'denied', taskKey: string, denial: AnswerDenial, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }
    | { kind: 'waiting', taskKey: string, wait: string, detail: string }
    | AnswerWait

export interface Widened {
  event: BusEvent
  reason: string
}

export interface OutcomeParts {
  answers: AnswerRounds
  clock: () => Date
  ownerMerges: () => string
  silentMs: number
}

export interface CardPaths {
  ownerBoundary: (paths: readonly string[]) => string | undefined
  reserved: (scope: AdmittedScope | null, paths: readonly string[]) => string[]
  windowDecision?: WindowDecisionOf
}

const SUPERSEDED_SESSION_ENDING = 'superseded_session_ending'

const FAILS_ONLY_WITH_MAIN = 'fails_only_with_main'
const TICKS_BETWEEN_LOOKS_AT_MAIN = 10

const OWNER_QUESTION_LIFT: WaitLift = { on: ['decision', 'amend'] }

const WITHDRAWN_REASONS: ReadonlySet<AnswerTechnicalReason> = new Set(['nothing_to_answer', 'card_tree_gone', 'held_for_owner'])

export class AnswerOutcomes {
  constructor(private readonly parts: OutcomeParts, private readonly paths: CardPaths) {}

  private get answers(): AnswerRounds {
    return this.parts.answers
  }

  ts(): string {
    return this.parts.clock().toISOString()
  }

  event(lease: Lease, type: string, payload: object): BusEvent {
    return { ts: this.ts(), type, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${type}:${lease.taskKey}:${lease.leaseGen}`, payload, legacy: false }
  }

  namesAnOwnerPath(named: readonly string[]): boolean {
    return namesAnOwnerPath(this.parts.ownerMerges(), named, this.paths.ownerBoundary)
  }

  stopped(lease: Lease, reason: string, detail: string, extra: EventPayload<typeof CARD_STOPPED> = {}, scope: BusEvent[] = [], inTheSameCommit: () => void = () => {}): AnswerOutcome {
    this.answers.completeTask(this.ts(), lease, [...scope, this.event(lease, CARD_STOPPED, { reason, detail, ...extra })], inTheSameCommit)
    return { kind: 'stopped', taskKey: lease.taskKey, reason, detail }
  }

  ownersStop(lease: Lease, detail: string, scope: BusEvent[] = [], text = `card #${lease.cardId} asks: ${detail}`, widen: string[] = [], question: Question | null = null): AnswerOutcome {
    const decision = widen.length === 0 ? null : (this.paths.windowDecision?.({ kind: 'widen', paths: widen }) ?? null)
    return this.stopped(lease, QUESTION_OWNER, detail, { ...(widen.length === 0 ? {} : { widen }), ...(question === null ? {} : { questions: [question] }) }, scope, () => void this.answers.openOwnerWait(this.ts(), lease.actor, { need: 'decision', question: question === null ? stoppedCardQuestion(lease.cardId, text, widen, decision) : { ...question, text }, command: cardDecisionCommand(lease.cardId), card: lease.cardId, ...(lease.pr === null ? {} : { pr: lease.pr }), ...(decision === null ? {} : { decision }), lift: OWNER_QUESTION_LIFT }))
  }

  ownersQuestion(lease: Lease, asked: SessionQuestion, scope: BusEvent[], detail = askedText(asked), text?: string): AnswerOutcome {
    return 'record' in asked ? this.ownersStop(lease, detail, scope, text, this.namesAnOwnerPath(asked.record.paths) ? [] : this.windowWidens(lease, asked.record), asked.record) : this.ownersStop(lease, detail, scope, text)
  }

  ownersStopOnce(lease: Lease, detail: string, text: string, sameAsk: readonly string[], scope: BusEvent[] = []): AnswerOutcome {
    const waits = this.answers.cards().openDecisionWaitsOfCard(lease.cardId)
    if (waits.some(wait => sameAsk.every(key => wait.text.includes(key))))
      return this.stopped(lease, QUESTION_OWNER, detail, {}, scope)
    return this.ownersStop(lease, detail, scope, text)
  }

  windowWidens(lease: Lease, question: Question): string[] {
    const scope = admittedScopeOf(this.answers, lease.cardId)
    return wideningAsked(question, scope, paths => this.paths.reserved(scope, paths))
  }

  private denialEvent(lease: Lease, denial: AnswerDenial): BusEvent {
    return { ...this.event(lease, POLICY_DENIED, { command: 'answer', ...denial }), actor: 'policy' }
  }

  denied(lease: Lease, denial: AnswerDenial): AnswerOutcome {
    if (denial.reason === 'answer_failed' && this.answers.cutByRestart(lease)) {
      this.answers.releaseTask(this.ts(), lease, this.answers.restartCut)
      return { kind: 'denied', taskKey: lease.taskKey, denial: { ...denial, detail: `${denial.detail}; a restart of the bus signalled the session and recorded signal.sent for it, so it is queued again and not counted as a failed round` }, next: QUEUED }
    }
    const next = this.answers.failTask(this.ts(), lease, { reason: denial.reason, withdraw: denial.reason === this.answers.downgradeWaitOpen || WITHDRAWN_REASONS.has(denial.reason) }, this.parts.silentMs, [this.denialEvent(lease, denial)])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }

  clientRefused(lease: Lease, why: string): AnswerOutcome {
    return this.releasedUnanswered(lease, CLIENT_REFUSED, why)
  }

  notIsolated(lease: Lease, why: string): AnswerOutcome {
    return this.releasedUnanswered(lease, NO_ISOLATION, why)
  }

  private releasedUnanswered(lease: Lease, reason: typeof CLIENT_REFUSED | typeof NO_ISOLATION, why: string): AnswerOutcome {
    const denial: AnswerDenial = { kind: 'technical', reason, detail: `card #${lease.cardId} is not answered: ${why}` }
    this.answers.releaseTask(this.ts(), lease, reason, [this.denialEvent(lease, denial)])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: QUEUED }
  }

  superseded(lease: Lease, reason: SupersededReason, detail: string): AnswerOutcome {
    const denial: AnswerDenial = { kind: 'technical', reason, detail }
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: this.answers.supersedeLease(this.ts(), lease, [this.denialEvent(lease, denial)]) }
  }

  supersededOnAnAnsweredCause(lease: Lease, { cause, push, head }: AnsweredCause): AnswerOutcome {
    return this.superseded(lease, 'answered_cause', `card #${lease.cardId}: ${cause} is older than the push ${push} that answered it with ${head}; no session runs on an answered cause and no failure is counted`)
  }

  heldForTheOwner(lease: Lease, detail: string): AnswerOutcome {
    return this.denied(lease, { kind: 'technical', reason: 'held_for_owner', detail: `${detail}; the answer node takes no card the owner holds` })
  }

  waitingForTheSupersededSession(lease: Lease): AnswerOutcome | null {
    if (!this.answers.supersededWithinItsLease(lease.cardId, this.ts()))
      return null
    return this.delayed(lease, SUPERSEDED_SESSION_ENDING, TICK_MS)
  }

  waitingForAGreenMain(lease: Lease): AnswerOutcome {
    return this.delayed(lease, FAILS_ONLY_WITH_MAIN, TICKS_BETWEEN_LOOKS_AT_MAIN * TICK_MS)
  }

  isUsageLimit(error: unknown): error is UsageLimitReached {
    return error instanceof UsageLimitReached
  }

  waitingForTheUsageLimit(lease: Lease, limit: UsageLimitReached): AnswerOutcome {
    return this.delayedUntil(lease, limit.message, limit.waitUntil(this.parts.clock()))
  }

  private delayed(lease: Lease, reason: string, ms: number): AnswerOutcome {
    return this.delayedUntil(lease, reason, new Date(this.parts.clock().getTime() + ms).toISOString())
  }

  private delayedUntil(lease: Lease, reason: string, until: string): AnswerOutcome {
    this.answers.delayTask(this.ts(), lease, { reason, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason, until }
  }
}
