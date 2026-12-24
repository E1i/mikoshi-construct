import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusEventDraft as BusEvent, WindowDecisionOf } from '../../../core/bus-contract.js'
import type { EventPayload } from '../../../core/events.js'
import type { Question } from '../../../core/question.js'
import type { WaitLift } from '../../../core/stored-event.js'
import type { SessionQuestion } from '../../../policy/session-question.js'
import type { AnswerBus, AnswerCards, DowngradeWaitOpen } from '../answer-bus.js'
import type { AdmittedScope, Lease } from '../answer-source.js'
import { TICK_MS } from '../../../core/cadence.js'
import { CARD_STOPPED, POLICY_DENIED, QUESTION_OWNER } from '../../../core/events.js'
import { QUEUED } from '../../../core/stored-event.js'
import { cardDecisionCommand } from '../../../policy/shards.js'
import { askedText, wideningAsked } from '../answer-questions.js'
import { admittedScopeOf } from '../answer-source.js'
import { namesAnOwnerPath } from './stale-question.js'

export type AnswerTechnicalReason = 'nothing_to_answer' | 'no_card_tree' | 'card_tree_gone' | 'answer_failed' | 'left_nothing' | 'held_for_owner' | 'outside_touches' | 'repeated_stop' | 'old_card_body' | 'closed_wait' | DowngradeWaitOpen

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
  db: DatabaseSync
  cards: AnswerCards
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

const OWNER_QUESTION_LIFT: WaitLift = { on: ['decision', 'amend'] }

const WITHDRAWN_REASONS: ReadonlySet<AnswerTechnicalReason> = new Set(['nothing_to_answer', 'card_tree_gone', 'held_for_owner'])

export class AnswerOutcomes {
  constructor(private readonly parts: OutcomeParts, private readonly paths: CardPaths) {}

  private get bus(): AnswerBus {
    return this.parts.cards.bus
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

  stopped(lease: Lease, reason: string, detail: string, extra: EventPayload<typeof CARD_STOPPED> = {}, scope: BusEvent[] = [], inTheSameCommit: (db: DatabaseSync) => void = () => {}): AnswerOutcome {
    this.bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [...scope, this.event(lease, CARD_STOPPED, { reason, detail, ...extra })], inTheSameCommit)
    return { kind: 'stopped', taskKey: lease.taskKey, reason, detail }
  }

  ownersStop(lease: Lease, detail: string, scope: BusEvent[] = [], text = `card #${lease.cardId} asks: ${detail}`, widen: string[] = [], question: Question | null = null): AnswerOutcome {
    const decision = widen.length === 0 ? null : (this.paths.windowDecision?.({ kind: 'widen', paths: widen }) ?? null)
    const ask = { need: 'decision' as const, text, command: cardDecisionCommand(lease.cardId), card: lease.cardId, ...(lease.pr === null ? {} : { pr: lease.pr }), ...(decision === null ? {} : { decision }), ...(question === null ? {} : { question }) }
    return this.stopped(lease, QUESTION_OWNER, detail, { ...(widen.length === 0 ? {} : { widen }), ...(question === null ? {} : { questions: [question] }) }, scope, db => this.bus.openOwnerWait(db, this.bus.cardsOf(db).closedWaitIds(), this.ts(), lease.actor, { ...ask, lift: OWNER_QUESTION_LIFT }))
  }

  ownersQuestion(lease: Lease, asked: SessionQuestion, scope: BusEvent[], detail = askedText(asked), text?: string): AnswerOutcome {
    return 'record' in asked ? this.ownersStop(lease, detail, scope, text, this.namesAnOwnerPath(asked.record.paths) ? [] : this.windowWidens(lease, asked.record), asked.record) : this.ownersStop(lease, detail, scope, text)
  }

  ownersStopOnce(lease: Lease, detail: string, text: string, sameAsk: readonly string[], scope: BusEvent[] = []): AnswerOutcome {
    const waits = this.bus.cardsOf(this.parts.db).openDecisionWaitsOfCard(lease.cardId)
    if (waits.some(wait => sameAsk.every(key => wait.text.includes(key))))
      return this.stopped(lease, QUESTION_OWNER, detail, {}, scope)
    return this.ownersStop(lease, detail, scope, text)
  }

  windowWidens(lease: Lease, question: Question): string[] {
    const scope = admittedScopeOf(this.bus.answers(this.parts.db), lease.cardId)
    return wideningAsked(question, scope, paths => this.paths.reserved(scope, paths))
  }

  private denialEvent(lease: Lease, denial: AnswerDenial): BusEvent {
    return { ...this.event(lease, POLICY_DENIED, { command: 'answer', ...denial }), actor: 'policy' }
  }

  denied(lease: Lease, denial: AnswerDenial): AnswerOutcome {
    if (denial.reason === 'answer_failed' && this.bus.cutByRestart(this.parts.db, lease)) {
      this.bus.releaseTask(this.parts.db, this.parts.cards, this.ts(), lease, this.bus.restartCut)
      return { kind: 'denied', taskKey: lease.taskKey, denial: { ...denial, detail: `${denial.detail}; a restart of the bus signalled the session and recorded signal.sent for it, so it is queued again and not counted as a failed round` }, next: QUEUED }
    }
    const next = this.bus.failTask(this.parts.db, this.parts.cards, this.ts(), lease, { reason: denial.reason, withdraw: denial.reason === this.bus.downgradeWaitOpen || WITHDRAWN_REASONS.has(denial.reason) }, this.parts.silentMs, [this.denialEvent(lease, denial)])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }

  superseded(lease: Lease, detail: string): AnswerOutcome {
    const denial: AnswerDenial = { kind: 'technical', reason: 'old_card_body', detail }
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: this.bus.supersedeLease(this.parts.db, this.parts.cards, this.ts(), lease, [this.denialEvent(lease, denial)]) }
  }

  heldForTheOwner(lease: Lease, detail: string): AnswerOutcome {
    return this.denied(lease, { kind: 'technical', reason: 'held_for_owner', detail: `${detail}; the answer node takes no card the owner holds` })
  }

  waitingForTheSupersededSession(lease: Lease): AnswerOutcome | null {
    if (!this.bus.supersededAnswerWithinItsLease(this.parts.db, lease.cardId, this.ts()))
      return null
    const until = new Date(this.parts.clock().getTime() + TICK_MS).toISOString()
    this.bus.waitTask(this.parts.db, this.parts.cards, this.ts(), lease, { reason: SUPERSEDED_SESSION_ENDING, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason: SUPERSEDED_SESSION_ENDING, until }
  }
}
