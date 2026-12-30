import type { WaitLift } from '../../core/events/stored-event.js'
import type { BusEventDraft as BusEvent, WindowDecisionOf } from '../../core/ports/bus-contract.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { MergeMain } from '../../ports/main-merge.js'
import type { TreePreparer } from '../../ports/prepare-tree.js'
import type { AdmittedScope, AnswerSource, CardSession, Lease } from './answer-source.js'
import type { Answered, Answerer } from './answerer-contract.js'
import type { CarriedTreeParts } from './carried-tree.js'
import type { CardConcept } from './concept-scope.js'
import type { AnswerDenial, Answering, AnswerOutcome, AnswerTechnicalReason, CardPaths, DecidedRound, ShardDecider, StrandedAnswer, TreeMerge, TreePublishing, Widened } from './duties/index.js'
import type { StepSeconds } from './round-timer.js'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { riskOf } from '../../../src/card/risk.js'
import { answersWithdrawnByAClosedHoldOn, holdRecheckAt, LIVE_SESSION_IN_THE_TREE, queueAgainOn } from '../../core/card/card-hold.js'
import { ANSWER_STEP, CARD_ANSWERED, CARD_RELEASED, GATE_RUN, QUESTION_AGENT, SCOPE_WIDENED } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { unreadableTreeQuestion } from '../../core/ports/bus-questions.js'
import { pathsOutsideTheClosure } from '../../intake/bus-intake.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from '../../policy/decisions/read.js'
import { growthAsked, mayBeWidened } from '../../policy/session-question.js'
import { matchGlob } from '../../policy/shredder/glob.js'
import { ownerGlobs } from '../../policy/widening.js'
import { conflictingCardOf, mainKeptInTheTree } from '../../ports/main-merge.js'
import { sessionReadiness } from '../../ports/prepare-tree.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { CONCEPT_RULES, isNewFile } from '../launch/tree-pr-widening.js'
import { closeWaitOfAWidenStopTheAmendLifted } from './amended-stop.js'
import { askedText, pathsSettledByWidening, sourceOfARefusedQuestion, windowStop } from './answer-questions.js'
import { admittedScopeOf, decisionAnsweringRepeat, ownerHoldOf } from './answer-source.js'
import { AnswerOutsideTouches } from './answer-tree-scope.js'
import { PREFIX } from './answerer-contract.js'
import { CardTreeGone } from './answerer.js'
import { CardTreeCarrier, derivedAtTheBranchBase, inHead } from './carried-tree.js'
import { CONCEPT_WIDENING_REASON, conceptWidening } from './concept-scope.js'
import { ratchetRefusal, refusalRepeatedLine, REFUSED_GROWTH_REPEATED, refusedAgain } from './derived-refusal.js'
import { AnswerOutcomes, AnswerPublishing, AnswerSources, leftNoNewHead, localHead, OwnerQuestions, strandedAnswerOf, treeDirtyOf, treeMergeOf } from './duties/index.js'
import { unprovedFindings } from './finding-proofs.js'
import { secondsOf } from './round-timer.js'
import { outsideTouchesStopOf, questionWidenOf } from './twin-widen.js'

export interface AnswerParts extends CarriedTreeParts {
  answerer: Answerer
  ownerMerges: () => string
  clock: () => Date
  shardDecider?: ShardDecider
  treeMerge?: (card: CardSession) => TreeMerge
  isolation?: IsolationReader
  clientRefusal?: () => string | null
  prompts?: string
  dirty?: (card: CardSession) => boolean
  prepare?: TreePreparer
  ready?: typeof sessionReadiness
  publishing?: TreePublishing
  mergeMain?: (tree: string) => MergeMain
  localHead?: (card: CardSession) => string | null
  allowances?: (cardId: number) => readonly string[]
  windowDecision?: WindowDecisionOf
}

const REENTRY_SOURCES: ReadonlySet<AnswerSource['kind']> = new Set(['ci'])

export const ANSWER_RESTARTS = 3

export const ANSWER_TREE_GATE_RUN_SPOOL = path.join('.construct', 'gate-runs.jsonl')

export function drainAnswerTreeGateRuns(answers: Pick<AnswerRounds, 'recordGateRuns'>, worktree: string): number {
  const spool = path.join(worktree, ANSWER_TREE_GATE_RUN_SPOOL)
  if (!existsSync(spool))
    return 0
  const events = readFileSync(spool, 'utf8').split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line) as BusEvent)
  answers.recordGateRuns(events)
  rmSync(spool, { force: true })
  return events.length
}

const MS_PER_MINUTE = 60_000

const UNREADABLE_TREE = 'cannot be read to answer it'

export function isFaultedAnswerWaitText(text: string): boolean {
  return text.includes(` ${UNREADABLE_TREE}: `)
}

export function faultedAnswerLift(head: string | null): WaitLift {
  return { on: ['passed-on-head', 'new-head', 'decision', 'amend', 'pr-merged'], ...(head === null ? {} : { head }) }
}

const minutesSince = (start: number, end: number): number => Math.round((end - start) / MS_PER_MINUTE * 10) / 10

function endedOnContextWarn(answered: Answered | AnswerDenial): answered is Answered {
  return !('kind' in answered) && answered.atContextWarn === true && leftNoNewHead(answered)
}

const restartsAfter = (answered: Answered | AnswerDenial): boolean => endedOnContextWarn(answered) && answered.owner === null

function reasonOfFailure(error: unknown): AnswerTechnicalReason {
  if (error instanceof CardTreeGone)
    return 'card_tree_gone'
  return error instanceof AnswerOutsideTouches ? 'outside_touches' : 'answer_failed'
}

function ownersEvenUnderTheDecision(paths: readonly string[]): string | undefined {
  return paths.find(file => riskOf(file).level === OWNER_EVEN_UNDER_THE_DECISION)
}

export function questionAskedTwiceLine(cardId: number, question: string): string {
  return `card #${cardId} asks twice in a row, its answer session repeating the question its ${QUESTION_AGENT} stop already carried; another answer round would ask it again, so the card waits for the owner: ${question}`
}

export function findingsGivenByAReview(source: Answering | null): string[] {
  return source?.kind === 'changes' && source.reentry !== true ? source.findings : []
}

export function unprovedFindingsLine(cardId: number, answered: Pick<Answered, 'before' | 'after'>, unproved: readonly string[]): string {
  const pushed = answered.after !== null && answered.after !== answered.before
  const fate = pushed ? `its head ${answered.after} was pushed without them and stays on the pull request for the next review` : `the bus pushed nothing from it, so the answer goes again on ${answered.before ?? 'the same head'}`
  return `card #${cardId}: the answer leaves ${unproved.length} given finding${unproved.length === 1 ? '' : 's'} unproved, so it is refused; ${fate}: ${unproved.join('; ')}`
}

function offFormLine(commands: readonly string[] | undefined): string {
  if (commands === undefined || commands.length === 0)
    return ''
  return `; the session ran ${commands.length === 1 ? 'a gate command' : `${commands.length} gate commands`} not in its declared form, which the bus does not record (D-627): ${commands.map(command => `\`${command}\``).join(', ')}`
}

export function noGateDecisionLine(cardId: number, answered: Pick<Answered, 'session' | 'before' | 'offFormGateCommands'>): string {
  return `card #${cardId}: the answer session ${answered.session} left work in its tree and recorded no gate decision (no outcome of every gate command, and no gate that could not run), so the bus pushed nothing from it; the answer goes again on ${answered.before ?? 'the same head'} and runs the gate${offFormLine(answered.offFormGateCommands)}`
}

export const ROUND_GATE_DECISION = 'answer-round'
export const GATE_SKIPPED = 'skipped'

function skippedBecause(answered: Answered): string {
  if (answered.owner !== null)
    return 'the session asked the owner before every gate command ran'
  if (answered.atContextWarn === true)
    return 'the session ended at the context warn before every gate command ran'
  return 'the session ended before every gate command ran'
}

export function gateDecisionOfRound(round: Answered | AnswerDenial): { mode: string, reason: string } {
  if ('kind' in round)
    return { mode: GATE_SKIPPED, reason: `the round ended without a gate decision, ${round.reason}: ${round.detail}` }
  const gate = (round.gate ?? []).join(', ')
  if (round.gateDecision === 'undeclared')
    return { mode: round.gateDecision, reason: 'the tree declares no gate command, so none ran' }
  if (round.gateDecision === undefined || round.gateDecision === null)
    return { mode: GATE_SKIPPED, reason: `${skippedBecause(round)}${gate === '' ? '' : ` (${gate})`}` }
  return { mode: round.gateDecision, reason: `ran ${gate === '' ? 'the gate' : gate}: ${round.gateDecision}` }
}

const REPUBLISHED: Answering = { kind: 'question', detail: 'an answered card with a pushed head and no pull request, published by the bus', widen: null, events: [], decisions: [] }

export function strandedDirtyLine(cardId: number, stranded: StrandedAnswer, card: CardSession): string {
  return `card #${cardId} was answered at ${stranded.to} with no pull request, and its tree ${card.worktree} holds uncommitted changes; the bus publishes no tree it does not see clean, so the card is left as it is`
}

export function strandedUnpublishedLine(cardId: number, stranded: StrandedAnswer, card: CardSession): string {
  return `card #${cardId} was answered at ${stranded.to} with no pull request, and the bus could not publish ${card.branch}: the tree has no committed work ahead, or tree-pr opened no pull request; decide it: publish the branch by hand, amend the card or drop it`
}

export class AnswerExecutor {
  private readonly answers: AnswerRounds
  private readonly outcomes: AnswerOutcomes
  private readonly carrier: CardTreeCarrier
  private readonly sources: AnswerSources
  private readonly publishing: AnswerPublishing
  private readonly questions: OwnerQuestions

  constructor(private readonly parts: AnswerParts) {
    const paths: CardPaths = { ownerBoundary: ownersEvenUnderTheDecision, reserved: (scope, asked) => this.ruled(scope, asked).outside, ...(parts.windowDecision === undefined ? {} : { windowDecision: parts.windowDecision }) }
    this.outcomes = new AnswerOutcomes(parts, paths)
    this.carrier = new CardTreeCarrier(parts, this.outcomes)
    this.answers = parts.answers
    this.sources = new AnswerSources({ answers: this.answers, clock: parts.clock })
    this.publishing = new AnswerPublishing(parts, this.outcomes)
    this.questions = new OwnerQuestions(parts, this.outcomes, this.sources, this.publishing)
  }

  private ts(): string {
    return this.outcomes.ts()
  }

  async answer(lease: Lease): Promise<AnswerOutcome> {
    const leased = this.parts.clock().getTime()
    try {
      this.answers.assertHeld(lease)
      if (this.answers.onAnOldCardBody(lease))
        return this.outcomes.superseded(lease, 'old_card_body', `the body of card #${lease.cardId} was amended before this lease was taken; no session runs on the old body`)
      const answeredCause = this.answers.answeredCauseOf(lease, new Date(leased))
      if (answeredCause !== null)
        return this.outcomes.supersededOnAnAnsweredCause(lease, answeredCause)
      if (this.answers.cards().downgradeWaitOpenOn(lease.cardId))
        return this.outcomes.denied(lease, { kind: 'technical', reason: this.answers.downgradeWaitOpen, detail: `card #${lease.cardId} waits on the owner's witness downgrade decision; no answer round runs until that wait closes` })
      closeWaitOfAWidenStopTheAmendLifted(this.answers, () => this.ts(), lease.actor, lease.cardId)
      const owned = this.carrier.owned(lease)
      if (owned !== null)
        return owned
      const stranded = lease.pr === null && lease.head !== null ? strandedAnswerOf(this.answers, lease.cardId, lease.head) : null
      if (stranded !== null)
        return this.republished(lease, stranded)
      const source = this.sources.sourceOf(lease)
      if (source === null && !this.sources.dirtyOnHead(lease))
        return this.sources.waitsForMain(lease) ? this.outcomes.waitingForAGreenMain(lease) : this.outcomes.denied(lease, { kind: 'technical', reason: 'nothing_to_answer', detail: `card #${lease.cardId} has no open question.agent stop, no changes verdict, no red CI, no red witness and no conflict with ${MAIN_BRANCH} on ${lease.head ?? 'its head'}` })
      const hold = ownerHoldOf(this.answers, this.answers.holds(), lease.cardId)
      if (hold !== null)
        return this.withdrawnUnderTheHold(lease, hold)
      let widened: Widened | null = null
      if (source?.kind === 'question' && source.widen !== null) {
        const globs = ownerGlobs(this.parts.ownerMerges())
        const ownerPath = source.widen.paths.find(file => globs.some(glob => matchGlob(glob, file)))
        if (ownerPath !== undefined)
          return this.outcomes.ownersStop(lease, `${ownerPath} is an owner path: ${source.detail}`)
        const scope = admittedScopeOf(this.answers, lease.cardId)
        const { uncovered, widened: sources } = questionWidenOf(scope, source.widen.paths)
        const { widened: free, outside: reserved } = this.ruled(scope, uncovered)
        if (reserved.length > 0)
          return this.outcomes.stopped(lease, QUESTION_AGENT, `${reserved.join(', ')} not in the touches or creates the card was admitted with: ${source.detail}`, { widen: reserved })
        if (scope !== null && sources.length > 0) {
          const reason = `${sources.join(', ')}, ${free.length === 0 ? 'by the window\'s amend of the card' : CONCEPT_WIDENING_REASON}`
          widened = { reason, event: this.outcomes.event(lease, SCOPE_WIDENED, { paths: sources, admission: scope.admission, detail: source.detail }) }
        }
      }
      const card = this.carrier.tree(lease)
      if (card === null)
        return this.outcomes.denied(lease, { kind: 'technical', reason: 'no_card_tree', detail: `card #${lease.cardId} has no card.started, no start line with a worktree and a branch, and no open pull request` })
      if ('kind' in card)
        return this.outcomes.denied(lease, card)
      const live = this.parts.liveSession(card)
      if (live !== null)
        return this.outcomes.waitingForTheSupersededSession(lease) ?? this.waitingForTheLiveSession(lease, live)
      const clientRefusal = this.parts.clientRefusal?.() ?? null
      if (clientRefusal !== null)
        return this.outcomes.clientRefused(lease, clientRefusal)
      const isolation = this.parts.isolation?.('answer')
      if (isolation?.level === 'none')
        return this.outcomes.notIsolated(lease, isolation.why)
      if (source !== null)
        this.mainMergedBeforeTheSession(lease, card)
      const merge = source === null ? (this.parts.treeMerge ?? treeMergeOf)(card) : null
      if (merge?.kind === 'unreadable')
        return this.waiting(lease, card, merge.why)
      const answering = source ?? this.sources.conflict(lease, card, merge)
      const sessionStart = this.parts.clock().getTime()
      const prove = findingsGivenByAReview(source)
      let answered = await this.session(lease, answering, widened, card, false, leased, prove)
      let free = this.freePathsAsked(lease, card, answered)
      let returned = this.returnedToItsSession(lease, answering, answered)
      for (let restarts = 0; (free.length > 0 || returned !== null || restartsAfter(answered)) && restarts < ANSWER_RESTARTS; restarts += 1) {
        if (free.length > 0)
          widened = this.widenedByTheQuestion(lease, widened, free, restarts)
        answered = await this.session(lease, returned ?? answering, widened, card, endedOnContextWarn(answered), this.parts.clock().getTime(), prove)
        free = this.freePathsAsked(lease, card, answered)
        returned = this.returnedToItsSession(lease, answering, answered)
      }
      if ('kind' in answered)
        return this.carrier.refusedOrDenied(lease, answered, widened, card)
      if (free.length > 0)
        return this.outcomes.stopped(lease, 'fault', `continuation-limit: card #${lease.cardId} answer session ${answered.session} still asks about ${free.join(', ')}, which the bus widened; ${ANSWER_RESTARTS} of ${ANSWER_RESTARTS} continuations used (D-104)${answered.owner === null ? '' : `: ${askedText(answered.owner)}`}`, { code: 'continuation-limit' }, widened === null ? [] : [widened.event])
      const outside = this.stoppedOutsideTheTouches(lease, widened, card, answered)
      if (outside !== null)
        return outside
      if (restartsAfter(answered))
        return this.outcomes.stopped(lease, 'fault', `continuation-limit: card #${lease.cardId} answer session ${answered.session} stopped at the context warn; ${ANSWER_RESTARTS} of ${ANSWER_RESTARTS} continuations used (D-104), the card is not continued again and the bus pushed nothing from it`, { code: 'continuation-limit' }, widened === null ? [] : [widened.event])
      return await this.settled(lease, answering, widened, card, answered, minutesSince(sessionStart, this.parts.clock().getTime()), prove)
    }
    catch (error) {
      if (this.outcomes.isUsageLimit(error))
        return this.outcomes.waitingForTheUsageLimit(lease, error)
      if (this.answers.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private republished(lease: Lease, stranded: StrandedAnswer): AnswerOutcome {
    const card = this.carrier.tree(lease)
    if (card === null)
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'no_card_tree', detail: `card #${lease.cardId} was answered at ${stranded.to} with no pull request, and has no tree to publish it from` })
    if ('kind' in card)
      return this.outcomes.denied(lease, card)
    const live = this.parts.liveSession(card)
    if (live !== null)
      return this.waitingForTheLiveSession(lease, live)
    if (this.dirty(card))
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'nothing_to_answer', detail: strandedDirtyLine(lease.cardId, stranded, card) })
    const answered: Answered = { session: stranded.session, resumed: false, before: stranded.from, after: stranded.to, owner: null }
    return this.publishing.published(lease, REPUBLISHED, card, answered, 0, []) ?? this.outcomes.ownersStop(lease, strandedUnpublishedLine(lease.cardId, stranded, card))
  }

  private stoppedOutsideTheTouches(lease: Lease, widened: Widened | null, card: CardSession, answered: Answered): AnswerOutcome | null {
    if (!endedOnContextWarn(answered))
      return null
    const question = answered.owner !== null && 'record' in answered.owner && mayBeWidened(answered.owner.record) ? answered.owner.record : null
    const asked = question === null ? [] : this.outsideTouchesOf(lease)(question.paths)
    if (question === null || asked.length === 0)
      return null
    const outside = outsideTouchesStopOf(asked)
    if (outside.kind === 'regenerate')
      return this.carrier.twinOnlyStop(lease, outside.twins, `card #${lease.cardId} answer session ${answered.session} stopped at the context warn on the derived ${outside.twins.join(', ')}, outside the touches: ${question.text}`, widened, card)
    const widening = this.outcomes.windowWidens(lease, question)
    const detail = `card #${lease.cardId} answer session ${answered.session} stopped at the context warn on ${widening.join(', ')}, outside the touches the card was admitted with; no answer restart is spent and the card waits for intake to widen its touches: ${question.text}`
    return this.outcomes.stopped(lease, QUESTION_AGENT, detail, { ...windowStop(question, widening) }, widened === null ? [] : [widened.event])
  }

  private returnedToItsSession(lease: Lease, source: Answering, answered: Answered | AnswerDenial): AnswerSource | null {
    if ('kind' in answered || !leftNoNewHead(answered) || this.answers.onAnOldCardBody(lease))
      return null
    return sourceOfARefusedQuestion(source, answered.owner)
  }

  private freePathsAsked(lease: Lease, card: CardSession, answered: Answered | AnswerDenial): string[] {
    if ('kind' in answered || answered.owner === null || answered.noViolationFreePath === true || !leftNoNewHead(answered) || this.answers.onAnOldCardBody(lease))
      return []
    const [outside, changed] = [this.outsideTouchesOf(lease), this.carrier.changedIn(card)]
    const inTheTree = (file: string): boolean => changed.has(file) || inHead(card.worktree, file) || isNewFile(card.worktree, file)
    return pathsSettledByWidening(answered.owner, (paths) => {
      const { widened, outside: reserved } = this.ruled(admittedScopeOf(this.answers, lease.cardId), outside(paths))
      return { widened: widened.filter(inTheTree), outside: reserved, dropped: widened.filter(file => !inTheTree(file)) }
    })
  }

  private widenedByTheQuestion(lease: Lease, before: Widened | null, paths: string[], round: number): Widened {
    const admission = admittedScopeOf(this.answers, lease.cardId)?.admission ?? null
    const event: BusEvent = { ...this.outcomes.event(lease, SCOPE_WIDENED, { paths, admission, detail: CONCEPT_WIDENING_REASON }), dedupeKey: `${SCOPE_WIDENED}:question:${lease.taskKey}:${lease.leaseGen}:${round}` }
    this.answers.append(event)
    return { event: before?.event ?? event, reason: `${paths.join(', ')}, ${CONCEPT_WIDENING_REASON}` }
  }

  private withdrawnUnderTheHold(lease: Lease, hold: string): AnswerOutcome {
    const outcome = this.outcomes.heldForTheOwner(lease, hold)
    const requeued = this.answers.inTransaction(() => answersQueuedAfterALateRelease(this.answers, this.ts(), lease.cardId))
    if (requeued.length > 0)
      console.log(`${PREFIX}card #${lease.cardId}: its hold was released while ${lease.taskKey} was withdrawn under it; queued again: ${requeued.join(', ')}`)
    return outcome
  }

  private mainMergedBeforeTheSession(lease: Lease, card: CardSession): void {
    if (lease.head === null)
      return
    const mergeMain = (this.parts.mergeMain ?? mainKeptInTheTree)(card.worktree)
    const merged = mergeMain(conflictingCardOf((cardId, files) => this.answers.pathsOutsideTheBodyOf(cardId, files.join('\n')), lease.cardId, card.branch, lease.head))
    if (merged.kind === 'merged' && merged.to !== lease.head)
      console.log(`${PREFIX}card #${lease.cardId}: ${MAIN_BRANCH} merged into ${card.worktree} at ${merged.to} before the answer session`)
  }

  private waitingForTheLiveSession(lease: Lease, live: string): AnswerOutcome {
    const until = holdRecheckAt(this.parts.clock())
    console.log(`${PREFIX}card #${lease.cardId}: ${live}; the answer waits until ${until} and goes once that session ends`)
    this.answers.delayTask(this.ts(), lease, { reason: LIVE_SESSION_IN_THE_TREE, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason: LIVE_SESSION_IN_THE_TREE, until }
  }

  private waiting(lease: Lease, card: CardSession, why: string): AnswerOutcome {
    const detail = `pull request #${lease.pr} conflicts with ${MAIN_BRANCH} at ${lease.head}, and the tree ${card.worktree} of card #${lease.cardId} ${UNREADABLE_TREE}: ${why}`
    this.answers.completeTask(this.ts(), lease, [])
    const ask = { need: 'decision' as const, question: unreadableTreeQuestion(lease.cardId, lease.pr, detail), card: lease.cardId, ...(lease.pr === null ? {} : { pr: lease.pr }), lift: faultedAnswerLift(lease.head) }
    const held = this.answers.liftHeldAtOpen(ask)
    if (held !== null)
      return { kind: 'waiting', taskKey: lease.taskKey, wait: held, detail: `${detail}; no owner wait opens, its lift ${held} already holds` }
    return { kind: 'waiting', taskKey: lease.taskKey, wait: this.answers.openOwnerWait(this.ts(), lease.actor, ask), detail }
  }

  private async session(lease: Lease, source: AnswerSource, widened: Widened | null, card: CardSession, fresh: boolean, leased: number, prove: readonly string[]): Promise<Answered | AnswerDenial> {
    const preparing = this.parts.clock().getTime()
    const { said, broken } = (this.parts.ready ?? sessionReadiness)(card.worktree, this.parts.prepare)
    if (broken !== null)
      return { kind: 'technical', reason: 'answer_failed', detail: broken }
    if (said !== null)
      console.error(`${PREFIX}card #${lease.cardId}: ${said}`)
    const beforeTheSession = { lease: secondsOf(preparing - leased), tree: secondsOf(this.parts.clock().getTime() - preparing) }
    this.recordSteps(lease, preparing, beforeTheSession)
    let round: Answered | AnswerDenial
    try {
      const allowances = this.parts.allowances?.(lease.cardId) ?? []
      const answered = await this.parts.answerer({ lease, source, widened: widened?.reason ?? null, card, fresh, outsideTouches: this.outsideTouchesOf(lease, card.worktree), allowances, concept: this.conceptOf(admittedScopeOf(this.answers, lease.cardId)), findingsToProve: prove, stepped: steps => this.recordSteps(lease, preparing, steps) })
      round = answered.steps === undefined ? answered : { ...answered, steps: { ...beforeTheSession, ...answered.steps } }
    }
    catch (error) {
      if (this.outcomes.isUsageLimit(error))
        throw error
      round = { kind: 'technical', reason: reasonOfFailure(error), detail: messageOf(error) }
    }
    finally {
      this.drainGateRuns(lease, card)
    }
    this.recordGateDecision(lease, preparing, round)
    return round
  }

  private recordGateDecision(lease: Lease, sessionStart: number, round: Answered | AnswerDenial): void {
    try {
      this.answers.assertHeld(lease)
      const key = `${lease.taskKey}:${lease.leaseGen}:${sessionStart}`
      this.answers.append({ ...this.outcomes.event(lease, GATE_RUN, { source: ROUND_GATE_DECISION, round: key, ...gateDecisionOfRound(round) }), dedupeKey: `${GATE_RUN}:${ROUND_GATE_DECISION}:${key}` })
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the gate decision of the round was not recorded: ${messageOf(error)}`)
    }
  }

  private drainGateRuns(lease: Lease, card: CardSession): void {
    try {
      const drained = drainAnswerTreeGateRuns(this.answers, card.worktree)
      if (drained > 0)
        console.log(`${PREFIX}card #${lease.cardId}: ${drained} gate.run event${drained === 1 ? '' : 's'} the session kept in ${ANSWER_TREE_GATE_RUN_SPOOL} recorded on the bus`)
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the gate runs kept in ${ANSWER_TREE_GATE_RUN_SPOOL} stay there: ${messageOf(error)}`)
    }
  }

  private recordSteps(lease: Lease, sessionStart: number, steps: Partial<StepSeconds>): void {
    try {
      this.answers.assertHeld(lease)
      for (const [step, seconds] of Object.entries(steps))
        this.answers.append({ ...this.outcomes.event(lease, ANSWER_STEP, { step, seconds }), dedupeKey: `${ANSWER_STEP}:${lease.taskKey}:${lease.leaseGen}:${sessionStart}:${step}` })
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the steps of the round were not recorded: ${messageOf(error)}`)
    }
  }

  private outsideTouchesOf(lease: Lease, worktree?: string): (paths: readonly string[]) => string[] {
    const scope = admittedScopeOf(this.answers, lease.cardId)
    return (paths) => {
      const changed = worktree === undefined ? paths : paths.filter(file => !derivedAtTheBranchBase(worktree, file))
      return scope === null ? [...changed] : pathsOutsideTheClosure({ touches: scope.touches, creates: scope.creates, closure: scope.closure ?? null }, [], changed)
    }
  }

  private conceptOf(scope: AdmittedScope | null): CardConcept | null {
    return scope === null ? null : { touches: scope.touches, creates: scope.creates, ownerPath: file => this.outcomes.namesAnOwnerPath([file]) }
  }

  private ruled(scope: AdmittedScope | null, outside: readonly string[]): ReturnType<typeof conceptWidening> {
    const concept = this.conceptOf(scope)
    return concept === null ? { widened: [], outside: [...outside] } : conceptWidening(outside, concept, CONCEPT_RULES)
  }

  private widenedInConcept(lease: Lease, answered: Answered): BusEvent[] {
    const paths = answered.widenedInConcept ?? []
    const scope = admittedScopeOf(this.answers, lease.cardId)
    if (paths.length === 0 || scope === null)
      return []
    return [{ ...this.outcomes.event(lease, SCOPE_WIDENED, { paths, admission: scope.admission, detail: CONCEPT_WIDENING_REASON }), dedupeKey: `${SCOPE_WIDENED}:concept:${lease.taskKey}:${lease.leaseGen}` }]
  }

  private leftWorkWithoutAGate(card: CardSession, answered: Answered): boolean {
    if (answered.owner !== null || answered.gateDecision !== null || !leftNoNewHead(answered))
      return false
    const local = (this.parts.localHead ?? localHead)(card)
    return this.dirty(card) || (local !== null && local !== answered.before)
  }

  private dirty(card: CardSession): boolean {
    return (this.parts.dirty ?? treeDirtyOf)(card)
  }

  private async settled(lease: Lease, source: Answering, widened: Widened | null, card: CardSession, answered: Answered, minutes: number, prove: readonly string[]): Promise<AnswerOutcome> {
    const unproved = answered.owner === null ? unprovedFindings(prove, answered.proofs) : []
    if (unproved.length > 0)
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'answer_failed', detail: unprovedFindingsLine(lease.cardId, answered, unproved) })
    if (this.leftWorkWithoutAGate(card, answered))
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'answer_failed', detail: noGateDecisionLine(lease.cardId, answered) })
    const scope = [...(widened === null ? [] : [widened.event]), ...this.widenedInConcept(lease, answered)]
    const move = (): BusEvent[] => this.carrier.witnessMove(lease, card, answered.before, leftNoNewHead(answered) ? (this.parts.localHead ?? localHead)(card) : answered.after)
    if (answered.after === null || answered.after === answered.before) {
      if (answered.owner !== null && answered.noViolationFreePath === true)
        return this.outcomes.ownersQuestion(lease, answered.owner, scope)
      if (answered.owner !== null)
        return this.questions.staleQuestion(lease, answered.owner) ?? this.ratchetGrowthRefused(lease, source, answered.owner, scope) ?? this.askedTwiceInARow(lease, source, answered.owner, scope) ?? await this.questions.asked(lease, answered.owner, widened, card, this.decidedRound(lease, widened, card, prove))
      if (this.dirty(card))
        return this.publishing.leftDirty(lease, card, answered.session)
      return this.publishing.published(lease, source, card, answered, minutes, [...scope, ...move()]) ?? this.publishing.leftNothing(lease, answered, scope)
    }
    const completed = [...scope, ...move()]
    const published = this.dirty(card) ? null : this.publishing.published(lease, source, card, answered, minutes, completed)
    if (published !== null)
      return published
    const reentry = REENTRY_SOURCES.has(source.kind) || source.reentry === true
    const payload = this.publishing.answeredPayload(source, card, answered, minutes, reentry ? { reentry: true } : {})
    this.answers.completeTask(this.ts(), lease, [...completed, this.outcomes.event(lease, CARD_ANSWERED, payload)])
    return { kind: 'answered', taskKey: lease.taskKey, session: answered.session, resumed: answered.resumed, head: answered.after }
  }

  private ratchetGrowthRefused(lease: Lease, source: Answering, asked: SessionQuestion, scope: BusEvent[]): AnswerOutcome | null {
    const rows = 'record' in asked ? growthAsked(asked.record) : []
    if (!('record' in asked) || rows.length === 0 || this.decidedSinceAsked(lease, asked))
      return null
    if (source.kind === 'question' && refusedAgain(source.refusedRows ?? [], rows))
      return this.outcomes.stopped(lease, 'fault', refusalRepeatedLine(lease.cardId, rows, asked.record.text), { code: REFUSED_GROWTH_REPEATED, questions: [asked.record] }, scope)
    return this.outcomes.stopped(lease, QUESTION_AGENT, ratchetRefusal(lease.cardId, rows, asked.record.text), { questions: [asked.record] }, scope)
  }

  private askedTwiceInARow(lease: Lease, source: Answering, asked: SessionQuestion, scope: BusEvent[]): AnswerOutcome | null {
    const question = askedText(asked)
    if (source.kind !== 'question' || source.detail.trim() !== question.trim() || this.decidedSinceAsked(lease, asked))
      return null
    return this.outcomes.ownersQuestion(lease, asked, scope, question, questionAskedTwiceLine(lease.cardId, question))
  }

  private decidedSinceAsked(lease: Lease, asked: SessionQuestion): boolean {
    return decisionAnsweringRepeat(this.answers, lease.cardId, askedText(asked), this.parts.clock()) !== null
  }

  private decidedRound(lease: Lease, widened: Widened | null, card: CardSession, prove: readonly string[]): DecidedRound {
    return {
      run: async source => this.session(lease, source, widened, card, false, this.parts.clock().getTime(), prove),
      refusedOrDenied: denial => this.carrier.refusedOrDenied(lease, denial, widened),
      settled: async (source, answered) => this.settled(lease, source, widened, card, answered, 0, prove),
      dirty: () => this.dirty(card),
    }
  }
}

function answersQueuedAfterALateRelease(answers: AnswerRounds, ts: string, cardId: number): string[] {
  const release = answers.latestReleaseOf(cardId)
  const holds = answers.holds()
  if (release === null || ownerHoldOf(answers, holds, cardId) !== null)
    return []
  const missed = answersWithdrawnByAClosedHoldOn(holds, cardId, release.id)
  missed.forEach(task => queueAgainOn(holds, ts, task, release.request, `${CARD_RELEASED}-${release.id}`))
  return missed.map(task => task.task_key)
}
