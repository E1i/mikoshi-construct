import type { AnswerRounds } from '../../../core/repositories/answer-repository.js'
import type { SessionQuestion } from '../../../policy/session-question.js'
import type { StandingFacts } from '../../../policy/standing-answers.js'
import type { Isolation, IsolationReader } from '../../../ports/isolation.js'
import type { AnswerSource, CardSession, Lease } from '../answer-source.js'
import type { Answered } from '../answerer-contract.js'
import type { AnswerDenial, AnswerOutcome, AnswerOutcomes, CardPaths, Widened } from './outcomes.js'
import type { AnswerPublishing } from './publishing.js'
import type { Answering, AnswerSources } from './source.js'
import { CARD_ADMITTED, POLICY_DENIED, QUESTION_AGENT, QUESTION_OWNER, SHARD_DECIDED } from '../../../core/events/events.js'
import { CLOSED_WAIT } from '../../../core/events/stored-event.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from '../../../policy/decisions/read.js'
import { reservationOf } from '../../../policy/policy.js'
import { r1PathOf } from '../../../policy/question-decider.js'
import { DECISIONS_SCOPE, OWNERS_UNDER_ANY_SHARD, printedTerm } from '../../../policy/shards.js'
import { matchGlob } from '../../../policy/shredder/glob.js'
import { isLeftToTheOwner, underItsStandingDecision } from '../../../policy/standing-answers.js'
import { ownerGlobs } from '../../../policy/widening.js'
import { treeText } from '../../../ports/worktree.js'
import { askedText, windowStop } from '../answer-questions.js'
import { decisionAnsweringRepeat } from '../answer-source.js'

export interface ShardDecision {
  answer: string
  doneBy?: string
}

export type ShardDecider = (lease: Lease, question: string) => ShardDecision | null

export interface QuestionParts {
  answers: AnswerRounds
  clock: () => Date
  ownerMerges: () => string
  shardDecider?: ShardDecider
  isolation?: IsolationReader
}

export interface DecidedRound {
  run: (source: AnswerSource) => Promise<Answered | AnswerDenial>
  refusedOrDenied: (denial: AnswerDenial) => AnswerOutcome
  settled: (source: Answering, answered: Answered) => Promise<AnswerOutcome>
  dirty: () => boolean
}

const DECISION_OPTIONS = [`${QUESTION_OWNER}: stop the card for the owner`, `${SHARD_DECIDED}: the window decides and the card goes on`]

const NAMES_A_WAIT = /\b(?:Q\d+|W\d+(?:\.\d+)?)\b/g
const CLOSED_WAIT_DENIAL = 'closed_wait'
const ALREADY_CLOSED = ', already closed; '

function waitsNamedIn(text: string): string[] {
  return [...new Set(text.match(NAMES_A_WAIT) ?? [])]
}

export function namesAnOwnerPath(ownerMerges: string, named: readonly string[], ownerBoundary: CardPaths['ownerBoundary']): boolean {
  const globs = ownerGlobs(ownerMerges)
  return ownerBoundary(named) !== undefined || named.some(file => globs.some(glob => matchGlob(glob, file)))
}

function decisionSource(question: string, ground: string, decision: ShardDecision, decisions: string[]): AnswerSource {
  const whoActs = decision.doneBy === undefined ? '' : ` ${decision.doneBy} does it, not this session.`
  return { kind: 'question', detail: `your question went to the window, and the window decided it under ${ground}: ${decision.answer}.${whoActs} The card goes on without the owner. The question was: ${question}`, widen: null, events: [], decisions }
}

function heldForTheWindow(question: string, shard: string, why: string): string {
  return `${question} (held for the window under the ${DECISIONS_SCOPE} shard ${shard}: ${why}; the window closes the wait with its answer)`
}

export function leftNoNewHead(answered: Answered): boolean {
  return answered.after === null || answered.after === answered.before
}

export class OwnerQuestions {
  constructor(private readonly parts: QuestionParts, private readonly outcomes: AnswerOutcomes, private readonly sources: AnswerSources, private readonly publishing: AnswerPublishing) {}

  private get answers(): AnswerRounds {
    return this.parts.answers
  }

  staleQuestion(lease: Lease, asked: SessionQuestion): AnswerOutcome | null {
    const question = askedText(asked)
    if (this.answers.onAnOldCardBody(lease))
      return this.outcomes.superseded(lease, 'old_card_body', `the body of card #${lease.cardId} was amended while the answer session ran; no owner question is written, and the answer goes again on the new body. The question was: ${question}`)
    const closed = 'refused' in asked ? [] : this.closedWaitsIn(question)
    if (closed.length === 0 || this.deniedOnTheseWaits(lease, closed))
      return null
    return this.outcomes.denied(lease, { kind: 'technical', reason: CLOSED_WAIT_DENIAL, detail: `the answer session named ${closed.join(', ')}${ALREADY_CLOSED}no owner question is written, and the answer goes again with the closed waits of the card in its prompt. The question was: ${question}` })
  }

  private closedWaitsIn(question: string): string[] {
    const named = waitsNamedIn(question)
    const states = this.answers.cards().waitStatesAmong(named)
    return named.filter(id => states.get(id) === CLOSED_WAIT)
  }

  private deniedOnTheseWaits(lease: Lease, closed: readonly string[]): boolean {
    const admission = this.answers.latest({ card: lease.cardId, types: [CARD_ADMITTED] })?.id ?? 0
    const denied = this.answers.events({ card: lease.cardId, types: [POLICY_DENIED] })
      .filter(event => event.id > admission && event.data?.reason === CLOSED_WAIT_DENIAL)
      .flatMap(event => waitsNamedIn(String(event.data?.detail).split(ALREADY_CLOSED)[0]!))
    return closed.every(id => denied.includes(id))
  }

  async asked(lease: Lease, asked: SessionQuestion, widened: Widened | null, card: CardSession, round: DecidedRound): Promise<AnswerOutcome> {
    const question = askedText(asked)
    const answeredBy = decisionAnsweringRepeat(this.answers, lease.cardId, question, this.parts.clock())
    if (answeredBy !== null)
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'repeated_stop', detail: `the answer session asked again what card #${lease.cardId} already stopped on, and D-${answeredBy} was recorded for the card after that stop; no new owner wait, the answer goes again with the decision in its prompt. The question was: ${question}` })
    const scope = widened === null ? [] : [widened.event]
    const ownersStop = (detail = question): AnswerOutcome => this.outcomes.ownersQuestion(lease, asked, scope, detail)
    if ('refused' in asked || this.answers.cards().downgradeWaitOpenOn(lease.cardId) || this.closedWaitsIn(question).length > 0)
      return ownersStop()
    const standing: StandingFacts = { decisions: this.answers.decisionsInForceAt(this.parts.clock()), textOf: file => treeText(card.worktree, file) }
    if (!isLeftToTheOwner(asked.record, standing) && !this.reservedByADecision(lease))
      return this.outcomes.stopped(lease, QUESTION_AGENT, question, { ...windowStop(underItsStandingDecision(asked.record, standing), this.outcomes.windowWidens(lease, asked.record)) }, scope)
    const shard = this.answers.decisionsShardAt(this.parts.clock())
    if (shard === null)
      return ownersStop()
    if (Object.hasOwn(OWNERS_UNDER_ANY_SHARD, asked.record.kind))
      return ownersStop(`${question} (${asked.record.kind} stays the owner's under any shard)`)
    const boundary = r1PathOf(asked.record)
    if (boundary !== undefined)
      return ownersStop(`${question} (${boundary} is ${OWNER_EVEN_UNDER_THE_DECISION} and stays the owner's under any shard)`)
    const isolation: Isolation = this.parts.isolation?.() ?? { level: 'none', why: 'the answer worker reads no isolation' }
    if (isolation.level === 'none')
      return ownersStop(`${question} (the ${DECISIONS_SCOPE} shard ${shard.id} is refused without isolation: ${isolation.why})`)
    const ground = `window shard ${shard.id} (${shard.scope}, by ${shard.by}, until ${printedTerm(shard.until)}) under ${isolation.level} isolation`
    const decision = this.parts.shardDecider?.(lease, question) ?? null
    if (decision === null || decision.answer.trim() === '')
      return ownersStop(heldForTheWindow(question, shard.id, 'the bus has no decision text for it, and a shard decision without one is refused'))
    this.answers.assertHeld(lease)
    this.answers.append(this.outcomes.event(lease, SHARD_DECIDED, { shard: shard.id, question, ground, options: DECISION_OPTIONS, answer: decision.answer, ...(decision.doneBy === undefined ? {} : { doneBy: decision.doneBy }) }))
    const decidedSource = decisionSource(question, ground, decision, this.sources.boundDecisions(lease))
    const decided = await round.run(decidedSource)
    if ('kind' in decided)
      return round.refusedOrDenied(decided)
    if (!leftNoNewHead(decided))
      return round.settled(decidedSource, decided)
    if (decided.owner !== null)
      return this.staleQuestion(lease, decided.owner) ?? this.outcomes.ownersQuestion(lease, decided.owner, scope, heldForTheWindow(askedText(decided.owner), shard.id, `the session could not act on the decision of: ${question}`))
    if (round.dirty())
      return this.publishing.leftDirty(lease, card, decided.session)
    this.answers.completeTask(this.outcomes.ts(), lease, scope)
    return { kind: 'decided', taskKey: lease.taskKey, shard: shard.id, question }
  }

  private reservedByADecision(lease: Lease): boolean {
    return this.answers.decisionsInForceAt(this.parts.clock()).some(decision => reservationOf(lease.cardId, decision.text))
  }
}
