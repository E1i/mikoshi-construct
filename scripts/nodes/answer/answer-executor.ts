import type { DatabaseSync } from 'node:sqlite'
import type { BusContract, BusEventDraft as BusEvent, BusCarriedTree as CarriedTree, WindowDecisionOf } from '../../core/bus-contract.js'
import type { HoldBus, QueueTaskRow } from '../../core/card-hold.js'
import type { WaitLift } from '../../core/stored-event.js'
import type { TwinTree } from '../../policy/touch-scope.js'
import type { CardTreeTools } from '../../ports/card-tree.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { MergeMain } from '../../ports/main-merge.js'
import type { TreePreparer } from '../../ports/prepare-tree.js'
import type { AdmittedScope, AnswerBus, AnswerCards, AnswerSource, CardSession, Lease, ScopeBus } from './answer-source.js'
import type { Answered, Answerer, StepSeconds } from './answerer.js'
import type { CardConcept } from './concept-scope.js'
import type { AnswerDenial, Answering, AnswerOutcome, AnswerTechnicalReason, CardPaths, DecidedRound, ShardDecider, StrandedAnswer, TreeMerge, TreePublishing, Widened } from './duties/index.js'
import type { TreeOwned, TreePushPolicy } from './duties/tree.js'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { riskOf } from '../../../src/card/risk.js'
import { cardBodyText, pathsOutsideTheBody } from '../../core/card-bodies.js'
import { answersWithdrawnByAClosedHoldOn, holdRecheckAt, LIVE_SESSION_IN_THE_TREE, queueAgainOn, sessionStopOf } from '../../core/card-hold.js'
import { messageOf } from '../../core/errors.js'
import { ANSWER_STEP, CARD_ANSWERED, CARD_RELEASED, GATE_RUN, OUTSIDE_TOUCHES, OWNER_WAIT_CLOSED, POLICY_DENIED, QUESTION_AGENT, SCOPE_WIDENED } from '../../core/events.js'
import { LEASED_TASK as LEASED } from '../../core/order/turn.js'
import { QUEUED } from '../../core/stored-event.js'
import { pathsOutsideTheClosure } from '../../intake/bus-intake.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from '../../policy/decisions/read.js'
import { asksForThePath, asksOnlyAbout } from '../../policy/shards.js'
import { matchGlob } from '../../policy/shredder/glob.js'
import { isRegisteredDerived, pathsIn, pathsOutside, refusedTwinAnswer } from '../../policy/touch-scope.js'
import { ownerGlobs } from '../../policy/widening.js'
import { cardTreeOf, cardTreeReading, CardTreeRefused, realCardTrees } from '../../ports/card-tree.js'
import { conflictingCardOf, mainKeptInTheTree } from '../../ports/main-merge.js'
import { prepareBeforeSession, prepareTree } from '../../ports/prepare-tree.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { unselectedWitnessesLine } from '../../ports/witnesses.js'
import { CONCEPT_RULES } from '../launch/tree-pr.js'
import { admittedScopeOf, carriedTreeOf, decisionAnsweringRepeat, ownerHoldOf } from './answer-source.js'
import { answerCommitMessage, AnswerOutsideTouches, CardTreeGone, followedEvent, PREFIX, secondsOf, unprovedFindings } from './answerer.js'
import { CONCEPT_WIDENING_REASON, conceptWidening } from './concept-scope.js'
import { ratchetRefusal, ratchetRowsAskedToGrow, refusalRepeatedLine, REFUSED_GROWTH_REPEATED, refusedAgain } from './derived-refusal.js'
import { AnswerOutcomes, AnswerPublishing, AnswerSources, leftNoNewHead, localHead, OwnerQuestions, pendingPathsOf, strandedAnswerOf, treeDirtyOf, treeMergeOf } from './duties/index.js'
import { carriedTreeState, ownCarriedTree, refuseUnselectedInTree, git as treeGit, WitnessUnselected } from './duties/tree.js'
import { outsideTouchesStopOf, questionWidenOf } from './twin-widen.js'

export interface HoldingCardTransitions extends AnswerCards {
  busOf: (db: DatabaseSync) => HoldBus
}

export interface AnswerParts {
  db: DatabaseSync
  cards: HoldingCardTransitions
  answerer: Answerer
  ownerMerges: () => string
  clock: () => Date
  silentMs: number
  shardDecider?: ShardDecider
  trees?: CardTreeTools
  treeMerge?: (card: CardSession) => TreeMerge
  isolation?: IsolationReader
  prompts?: string
  dirty?: (card: CardSession) => boolean
  liveSession: (card: CardSession) => string | null
  prepare?: TreePreparer
  publishing?: TreePublishing
  mergeMain?: (tree: string) => MergeMain
  changedInTheTree?: (card: CardSession) => string[]
  localHead?: (card: CardSession) => string | null
  treeState?: (card: CardSession, prHead: string) => CarriedTree | null
  ownTree?: (card: CardSession, prHead: string, policy: TreePushPolicy, cardBody: string | null) => TreeOwned
  pushPolicy?: (card: CardSession) => TreePushPolicy
  allowances?: (cardId: number) => readonly string[]
  twins?: AnswerTwins
  windowDecision?: WindowDecisionOf
}

export const CARRIED_TREE = 'carried-tree'

const KEPT_WITHOUT_A_KNOWN_POLICY: TreePushPolicy = 'none'

const REENTRY_SOURCES: ReadonlySet<AnswerSource['kind']> = new Set(['ci'])

export const ANSWER_RESTARTS = 3

export const ANSWER_TREE_GATE_RUN_SPOOL = path.join('.construct', 'gate-runs.jsonl')

export function drainAnswerTreeGateRuns(bus: Pick<BusContract, 'appendEvent'>, db: DatabaseSync, worktree: string): number {
  const spool = path.join(worktree, ANSWER_TREE_GATE_RUN_SPOOL)
  if (!existsSync(spool))
    return 0
  const events = readFileSync(spool, 'utf8').split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line) as BusEvent)
  events.forEach(event => bus.appendEvent(db, event))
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

const ASKS_ABOUT_THE_SCOPE = /\b(?:touches|creates|scope)\b/i

function ownersEvenUnderTheDecision(paths: readonly string[]): string | undefined {
  return paths.find(file => riskOf(file).level === OWNER_EVEN_UNDER_THE_DECISION)
}

export function scopeWideningAsked(question: string, scope: AdmittedScope | null, underAShard: boolean): string[] {
  return !underAShard || scope === null || !ASKS_ABOUT_THE_SCOPE.test(question) ? [] : questionWidenOf(scope, pathsIn(question)).uncovered
}

export function questionAskedTwiceLine(cardId: number, question: string): string {
  return `card #${cardId} asks twice in a row, its answer session repeating the question its ${QUESTION_AGENT} stop already carried; another answer round would ask it again, so the card waits for the owner: ${question}`
}

export function derivedAtTheBranchBase(worktree: string, file: string): boolean {
  if (!isRegisteredDerived(file))
    return false
  try {
    const base = treeGit(worktree, ['merge-base', `origin/${MAIN_BRANCH}`, 'HEAD']).trim()
    return treeGit(worktree, ['diff', '--name-only', base, '--', file]).trim() === ''
  }
  catch {
    return false
  }
}

export function derivedRefusalNote(refused: readonly string[]): string {
  const derived = refused.filter(isRegisteredDerived)
  return derived.length === 0 ? '' : `${derived.join(', ')} ${derived.length === 1 ? 'is a derived file' : 'are derived files'} that the touches never widen to: the rerun of the generator did not reproduce the change, or the change grows the file, and growth is the owner's (D-592); `
}

export const REGENERATED_TWIN = 'regenerated-twin'

export interface AnswerTwins {
  tree: (card: CardSession, cardId: number) => TwinTree
  commit: (card: CardSession, lease: Lease) => string | null
}

function inHead(worktree: string, file: string): boolean {
  return inRef(worktree, 'HEAD', file)
}

function inRef(worktree: string, ref: string, file: string): boolean {
  try {
    treeGit(worktree, ['cat-file', '-e', `${ref}:${file}`])
    return true
  }
  catch {
    return false
  }
}

export function gitTwins(bus: BusContract, db: DatabaseSync, trees: CardTreeTools): AnswerTwins {
  return {
    tree: (card, cardId) => ({
      drop: files => files.forEach(file => inHead(card.worktree, file) ? treeGit(card.worktree, ['checkout', 'HEAD', '--', file]) : rmSync(path.join(card.worktree, file), { force: true })),
      reading: () => cardTreeReading(bus, db, cardId, trees),
      write: (file, text) => text === null ? rmSync(path.join(card.worktree, file), { force: true }) : writeFileSync(path.join(card.worktree, file), text),
    }),
    commit: (card, lease) => {
      refuseUnselectedInTree(card.worktree, cardBodyText(db, lease.cardId))
      try {
        treeGit(card.worktree, ['add', '-A'])
        treeGit(card.worktree, ['commit', '-q', '-m', answerCommitMessage(lease)])
        treeGit(card.worktree, ['push', '-q', '-u', 'origin', `HEAD:refs/heads/${card.branch}`])
        return localHead(card)
      }
      catch (error) {
        console.error(`${PREFIX}card #${lease.cardId}: the regenerated twin was not pushed: ${messageOf(error)}`)
        return null
      }
    },
  }
}

export function restStopLine(refusal: string, twins: readonly string[], rest: readonly string[]): string {
  return `${refusal}; the bus dropped and regenerated the derived ${twins.join(', ')} in the card tree, which opens no owner wait; the refused changes to ${rest.join(', ')} stay uncommitted in the card tree until the touches are widened or the changes are dropped`
}

export function twinUnconvergedLine(cardId: number, twins: readonly string[], sources: readonly string[], why: string): string {
  const source = sources.length === 0 ? 'no changed source of it lies outside the touches, so the window fixes the generator run in the card tree' : `the source ${sources.join(', ')} lies outside the touches, so the window widens the touches to it or drops that change`
  return `card #${cardId}: the answer left changes to the derived ${twins.join(', ')}; the bus dropped them and reran the generator, which does not reproduce the file (${why}); ${source} (D-592)`
}

export function changedInTheTreeOf(named: readonly string[], changed: ReadonlySet<string>): string[] {
  return named.filter(file => changed.has(file))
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
  private readonly outcomes: AnswerOutcomes
  private readonly sources: AnswerSources
  private readonly publishing: AnswerPublishing
  private readonly questions: OwnerQuestions
  private readonly treesByAdmission = new Map<number, CardSession>()

  constructor(private readonly parts: AnswerParts) {
    const paths: CardPaths = { pathsIn, ownerBoundary: ownersEvenUnderTheDecision, wideningAsked: (question, scope, underAShard) => this.wideningInTheTree(question, scope, underAShard), ...(parts.windowDecision === undefined ? {} : { windowDecision: parts.windowDecision }) }
    this.outcomes = new AnswerOutcomes(parts, paths)
    this.sources = new AnswerSources({ ...parts, bus: this.bus })
    this.publishing = new AnswerPublishing(parts, this.outcomes)
    this.questions = new OwnerQuestions(parts, paths, this.outcomes, this.sources, this.publishing)
  }

  private wideningInTheTree(question: string, scope: AdmittedScope | null, underAShard: boolean): string[] {
    const asked = scopeWideningAsked(question, scope, underAShard)
    const named = scope === null || asked.length === 0 ? [] : changedInTheTreeOf(asked, this.changedIn(this.treesByAdmission.get(scope.admission)))
    const { outside } = this.ruled(scope, asksForThePath(question) ? asked : named)
    return outside.length === 0 ? named : outside
  }

  private get bus(): AnswerBus {
    return this.parts.cards.bus
  }

  private ts(): string {
    return this.outcomes.ts()
  }

  private holds(): HoldBus {
    return this.parts.cards.busOf(this.parts.db)
  }

  async answer(lease: Lease): Promise<AnswerOutcome> {
    const leased = this.parts.clock().getTime()
    let admission: number | null = null
    try {
      this.bus.assertHeld(this.parts.db, lease)
      if (this.bus.answerOnAnOldCardBody(this.parts.db, lease))
        return this.outcomes.superseded(lease, `the body of card #${lease.cardId} was amended before this lease was taken; no session runs on the old body`)
      if (this.bus.cardsOf(this.parts.db).downgradeWaitOpenOn(lease.cardId))
        return this.outcomes.denied(lease, { kind: 'technical', reason: this.bus.downgradeWaitOpen, detail: `card #${lease.cardId} waits on the owner's witness downgrade decision; no answer round runs until that wait closes` })
      closeWaitOfAWidenStopTheAmendLifted(this.bus, this.parts.db, () => this.ts(), lease.actor, lease.cardId)
      const owned = this.ownedCarriedTree(lease)
      if (owned !== null)
        return owned
      const stranded = lease.pr === null && lease.head !== null ? strandedAnswerOf(this.bus, this.parts.db, lease.cardId, lease.head) : null
      if (stranded !== null)
        return this.republished(lease, stranded)
      const asked = this.sources.sourceOf(lease)
      if (asked === null && !this.sources.dirtyOnHead(lease))
        return this.outcomes.denied(lease, { kind: 'technical', reason: 'nothing_to_answer', detail: `card #${lease.cardId} has no open question.agent stop, no changes verdict, no red CI, no red witness and no conflict with ${MAIN_BRANCH} on ${lease.head ?? 'its head'}` })
      const hold = ownerHoldOf(this.parts.db, this.holds(), lease.cardId)
      if (hold !== null)
        return this.withdrawnUnderTheHold(lease, hold)
      const source = this.answeredByTheRefusal(lease, asked)
      let widened: Widened | null = null
      if (source?.kind === 'question' && source.widen !== null) {
        const globs = ownerGlobs(this.parts.ownerMerges())
        const ownerPath = source.widen.paths.find(file => globs.some(glob => matchGlob(glob, file)))
        if (ownerPath !== undefined)
          return this.outcomes.ownersStop(lease, `${ownerPath} is an owner path: ${source.detail}`)
        const scope = admittedScopeOf(this.bus, this.parts.db, lease.cardId)
        const { uncovered, widened: sources } = questionWidenOf(scope, source.widen.paths)
        const { widened: free, outside: reserved } = this.ruled(scope, uncovered)
        if (reserved.length > 0)
          return this.outcomes.stopped(lease, QUESTION_AGENT, `${reserved.join(', ')} not in the touches or creates the card was admitted with: ${source.detail}`, { widen: reserved })
        if (scope !== null && sources.length > 0) {
          const reason = `${sources.join(', ')}, ${free.length === 0 ? 'by the window\'s amend of the card' : CONCEPT_WIDENING_REASON}`
          widened = { reason, paths: sources.filter(file => !free.includes(file)), event: this.outcomes.event(lease, SCOPE_WIDENED, { paths: sources, admission: scope.admission, detail: source.detail }) }
        }
      }
      const card = this.tree(lease)
      if (card === null)
        return this.outcomes.denied(lease, { kind: 'technical', reason: 'no_card_tree', detail: `card #${lease.cardId} has no card.started, no start line with a worktree and a branch, and no open pull request` })
      if ('kind' in card)
        return this.outcomes.denied(lease, card)
      admission = admittedScopeOf(this.bus, this.parts.db, lease.cardId)?.admission ?? null
      if (admission !== null)
        this.treesByAdmission.set(admission, card)
      const live = this.parts.liveSession(card)
      if (live !== null)
        return this.outcomes.waitingForTheSupersededSession(lease) ?? this.waitingForTheLiveSession(lease, live)
      if (source !== null)
        this.mainMergedBeforeTheSession(lease, card)
      const merge = source === null ? (this.parts.treeMerge ?? treeMergeOf)(card) : null
      if (merge?.kind === 'unreadable')
        return this.waiting(lease, card, merge.why)
      const answering = source ?? this.sources.conflict(lease, card, merge)
      const sessionStart = this.parts.clock().getTime()
      const prove = findingsGivenByAReview(source)
      let answered = await this.session(lease, answering, widened, card, false, leased, prove)
      let free = this.freePathsAsked(lease, widened, card, answered)
      for (let restarts = 0; (free.length > 0 || restartsAfter(answered)) && restarts < ANSWER_RESTARTS; restarts += 1) {
        if (free.length > 0)
          widened = this.widenedByTheQuestion(lease, widened, free, restarts)
        answered = await this.session(lease, answering, widened, card, endedOnContextWarn(answered), this.parts.clock().getTime(), prove)
        free = this.freePathsAsked(lease, widened, card, answered)
      }
      if ('kind' in answered)
        return this.refusedOrDenied(lease, answered, widened, card)
      if (free.length > 0)
        return this.outcomes.stopped(lease, 'fault', `continuation-limit: card #${lease.cardId} answer session ${answered.session} still asks about ${free.join(', ')}, which the bus widened; ${ANSWER_RESTARTS} of ${ANSWER_RESTARTS} continuations used (D-104): ${answered.owner}`, { code: 'continuation-limit' }, widened === null ? [] : [widened.event])
      const outside = this.stoppedOutsideTheTouches(lease, widened, card, answered)
      if (outside !== null)
        return outside
      if (restartsAfter(answered))
        return this.outcomes.stopped(lease, 'fault', `continuation-limit: card #${lease.cardId} answer session ${answered.session} stopped at the context warn; ${ANSWER_RESTARTS} of ${ANSWER_RESTARTS} continuations used (D-104), the card is not continued again and the bus pushed nothing from it`, { code: 'continuation-limit' }, widened === null ? [] : [widened.event])
      return await this.settled(lease, answering, widened, card, answered, minutesSince(sessionStart, this.parts.clock().getTime()), prove)
    }
    catch (error) {
      if (this.bus.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
    finally {
      if (admission !== null)
        this.treesByAdmission.delete(admission)
    }
  }

  private republished(lease: Lease, stranded: StrandedAnswer): AnswerOutcome {
    const card = this.tree(lease)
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

  private changedIn(card: CardSession | undefined): ReadonlySet<string> {
    if (card === undefined)
      return new Set()
    try {
      return new Set((this.parts.changedInTheTree ?? pendingPathsOf)(card))
    }
    catch {
      return new Set()
    }
  }

  private sessionStop(lease: Lease, widened: Widened | null, card: CardSession, answered: Answered): ReturnType<typeof sessionStopOf> {
    const outside = this.outsideTouchesOf(lease, widened)
    if (answered.owner === null || this.bus.timeoutUnderLoadOutside(answered.owner, outside))
      return null
    return sessionStopOf([answered.owner], text => changedInTheTreeOf(outside(pathsIn(text)), this.changedIn(card)))
  }

  private stoppedOutsideTheTouches(lease: Lease, widened: Widened | null, card: CardSession, answered: Answered): AnswerOutcome | null {
    if (!endedOnContextWarn(answered))
      return null
    const stop = this.sessionStop(lease, widened, card, answered)
    if (stop?.code !== OUTSIDE_TOUCHES)
      return null
    const outside = outsideTouchesStopOf(stop.paths)
    if (outside.kind === 'regenerate')
      return this.twinOnlyStop(lease, outside.twins, `card #${lease.cardId} answer session ${answered.session} stopped at the context warn on the derived ${outside.twins.join(', ')}, outside the touches: ${stop.blocker}`, widened, card)
    const scope = admittedScopeOf(this.bus, this.parts.db, lease.cardId)
    const { outside: reserved } = this.ruled(scope, questionWidenOf(scope, this.outsideTouchesOf(lease, widened)(pathsIn(stop.blocker))).uncovered)
    if (reserved.length === 0 && !asksForThePath(stop.blocker))
      return null
    const paths = reserved.length === 0 ? outside.paths : reserved
    const detail = `card #${lease.cardId} answer session ${answered.session} stopped at the context warn on ${paths.join(', ')}, outside the touches the card was admitted with; no answer restart is spent and the card waits for intake to widen its touches: ${stop.blocker}`
    return this.outcomes.stopped(lease, QUESTION_AGENT, detail, { code: OUTSIDE_TOUCHES, blocker: stop.blocker, paths, widen: paths }, widened === null ? [] : [widened.event])
  }

  private freePathsAsked(lease: Lease, widened: Widened | null, card: CardSession, answered: Answered | AnswerDenial): string[] {
    if ('kind' in answered || answered.owner === null || answered.askedByTheBus === true || answered.noViolationFreePath === true || !leftNoNewHead(answered) || this.bus.answerOnAnOldCardBody(this.parts.db, lease))
      return []
    const [asked, outside, changed] = [answered.owner, this.outsideTouchesOf(lease, widened), this.changedIn(card)]
    const ruled = this.ruled(admittedScopeOf(this.bus, this.parts.db, lease.cardId), outside(pathsIn(asked)))
    const free = ruled.widened.filter(file => changed.has(file) || inHead(card.worktree, file))
    return ruled.outside.length > 0 || !asksOnlyAbout([asked], free) || this.bus.timeoutUnderLoadOutside(asked, outside) ? [] : free
  }

  private widenedByTheQuestion(lease: Lease, before: Widened | null, paths: string[], round: number): Widened {
    const admission = admittedScopeOf(this.bus, this.parts.db, lease.cardId)?.admission ?? null
    const event: BusEvent = { ...this.outcomes.event(lease, SCOPE_WIDENED, { paths, admission, detail: CONCEPT_WIDENING_REASON }), dedupeKey: `${SCOPE_WIDENED}:question:${lease.taskKey}:${lease.leaseGen}:${round}` }
    this.bus.appendEvent(this.parts.db, event)
    return { event: before?.event ?? event, reason: `${paths.join(', ')}, ${CONCEPT_WIDENING_REASON}`, paths: before?.paths ?? [] }
  }

  private twinOnlyStop(lease: Lease, twins: readonly string[], refusal: string, widened: Widened | null, card: CardSession): AnswerOutcome {
    return this.twinRegenerated(lease, twins, refusal, widened, card)
      ?? this.outcomes.ownersStop(lease, `${refusal}; ${derivedRefusalNote(twins)}the changes stay uncommitted in the card tree until they are dropped`, widened === null ? [] : [widened.event])
  }

  private withdrawnUnderTheHold(lease: Lease, hold: string): AnswerOutcome {
    const outcome = this.outcomes.heldForTheOwner(lease, hold)
    const requeued = this.bus.inTransaction(this.parts.db, () => answersQueuedAfterALateRelease(this.bus, this.parts.db, this.holds(), this.ts(), lease.cardId))
    if (requeued.length > 0)
      console.log(`${PREFIX}card #${lease.cardId}: its hold was released while ${lease.taskKey} was withdrawn under it; queued again: ${requeued.join(', ')}`)
    return outcome
  }

  private mainMergedBeforeTheSession(lease: Lease, card: CardSession): void {
    if (lease.head === null)
      return
    const mergeMain = (this.parts.mergeMain ?? mainKeptInTheTree)(card.worktree)
    const merged = mergeMain(conflictingCardOf((cardId, files) => pathsOutsideTheBody(this.parts.db, cardId, files.join('\n')), lease.cardId, card.branch, lease.head))
    if (merged.kind === 'merged' && merged.to !== lease.head)
      console.log(`${PREFIX}card #${lease.cardId}: ${MAIN_BRANCH} merged into ${card.worktree} at ${merged.to} before the answer session`)
  }

  private waitingForTheLiveSession(lease: Lease, live: string): AnswerOutcome {
    const until = holdRecheckAt(this.parts.clock())
    console.log(`${PREFIX}card #${lease.cardId}: ${live}; the answer waits until ${until} and goes once that session ends`)
    this.bus.waitTask(this.parts.db, this.parts.cards, this.ts(), lease, { reason: LIVE_SESSION_IN_THE_TREE, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason: LIVE_SESSION_IN_THE_TREE, until }
  }

  private waiting(lease: Lease, card: CardSession, why: string): AnswerOutcome {
    const detail = `pull request #${lease.pr} conflicts with ${MAIN_BRANCH} at ${lease.head}, and the tree ${card.worktree} of card #${lease.cardId} ${UNREADABLE_TREE}: ${why}`
    this.bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [])
    const ask = { need: 'decision' as const, text: detail, card: lease.cardId, ...(lease.pr === null ? {} : { pr: lease.pr }), lift: faultedAnswerLift(lease.head) }
    const held = this.bus.liftHeldAtOpen(this.parts.db, ask)
    if (held !== null)
      return { kind: 'waiting', taskKey: lease.taskKey, wait: held, detail: `${detail}; no owner wait opens, its lift ${held} already holds` }
    const wait = this.bus.openOwnerWait(this.parts.db, this.bus.cardsOf(this.parts.db).closedWaitIds(), this.ts(), lease.actor, ask)
    return { kind: 'waiting', taskKey: lease.taskKey, wait, detail }
  }

  private tree(lease: Lease): CardSession | AnswerDenial | null {
    try {
      return cardTreeOf(this.bus, this.parts.db, lease.cardId, this.parts.trees ?? realCardTrees(this.bus.cardTree))
    }
    catch (error) {
      if (error instanceof CardTreeRefused)
        return { kind: 'technical', reason: 'answer_failed', detail: error.message }
      return { kind: 'technical', reason: 'answer_failed', detail: `the tree of card #${lease.cardId} could not be recreated: ${messageOf(error)}` }
    }
  }

  private async session(lease: Lease, source: AnswerSource, widened: Widened | null, card: CardSession, fresh: boolean, leased: number, prove: readonly string[]): Promise<Answered | AnswerDenial> {
    const preparing = this.parts.clock().getTime()
    const unprepared = prepareBeforeSession(card.worktree, this.parts.prepare ?? prepareTree)
    if (unprepared !== null)
      console.error(`${PREFIX}card #${lease.cardId}: ${unprepared}`)
    const prepared = this.parts.clock().getTime()
    const beforeTheSession = { lease: secondsOf(preparing - leased), tree: secondsOf(prepared - preparing) }
    this.recordSteps(lease, preparing, beforeTheSession)
    let round: Answered | AnswerDenial
    try {
      const allowances = this.parts.allowances?.(lease.cardId) ?? []
      const answered = await this.parts.answerer({ lease, source, widened: widened?.reason ?? null, card, fresh, outsideTouches: this.outsideTouchesOf(lease, widened, card.worktree), allowances, concept: this.conceptOf(admittedScopeOf(this.bus, this.parts.db, lease.cardId)), findingsToProve: prove, stepped: steps => this.recordSteps(lease, preparing, steps) })
      round = answered.steps === undefined ? answered : { ...answered, steps: { ...beforeTheSession, ...answered.steps } }
    }
    catch (error) {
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
      this.bus.assertHeld(this.parts.db, lease)
      const key = `${lease.taskKey}:${lease.leaseGen}:${sessionStart}`
      this.bus.appendEvent(this.parts.db, { ...this.outcomes.event(lease, GATE_RUN, { source: ROUND_GATE_DECISION, round: key, ...gateDecisionOfRound(round) }), dedupeKey: `${GATE_RUN}:${ROUND_GATE_DECISION}:${key}` })
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the gate decision of the round was not recorded: ${messageOf(error)}`)
    }
  }

  private drainGateRuns(lease: Lease, card: CardSession): void {
    try {
      const drained = drainAnswerTreeGateRuns(this.bus, this.parts.db, card.worktree)
      if (drained > 0)
        console.log(`${PREFIX}card #${lease.cardId}: ${drained} gate.run event${drained === 1 ? '' : 's'} the session kept in ${ANSWER_TREE_GATE_RUN_SPOOL} recorded on the bus`)
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the gate runs kept in ${ANSWER_TREE_GATE_RUN_SPOOL} stay there: ${messageOf(error)}`)
    }
  }

  private recordSteps(lease: Lease, sessionStart: number, steps: Partial<StepSeconds>): void {
    try {
      this.bus.assertHeld(this.parts.db, lease)
      for (const [step, seconds] of Object.entries(steps))
        this.bus.appendEvent(this.parts.db, { ...this.outcomes.event(lease, ANSWER_STEP, { step, seconds }), dedupeKey: `${ANSWER_STEP}:${lease.taskKey}:${lease.leaseGen}:${sessionStart}:${step}` })
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the steps of the round were not recorded: ${messageOf(error)}`)
    }
  }

  private outsideTouchesOf(lease: Lease, widened: Widened | null, worktree?: string): (paths: readonly string[]) => string[] {
    const scope = admittedScopeOf(this.bus, this.parts.db, lease.cardId)
    const widenedPaths = widened?.paths ?? []
    return (paths) => {
      const changed = worktree === undefined ? paths : paths.filter(file => !derivedAtTheBranchBase(worktree, file))
      return scope === null ? [...changed] : pathsOutsideTheClosure({ touches: scope.touches, creates: scope.creates, closure: scope.closure ?? null }, widenedPaths, changed)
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
    const scope = admittedScopeOf(this.bus, this.parts.db, lease.cardId)
    if (paths.length === 0 || scope === null)
      return []
    return [{ ...this.outcomes.event(lease, SCOPE_WIDENED, { paths, admission: scope.admission, detail: CONCEPT_WIDENING_REASON }), dedupeKey: `${SCOPE_WIDENED}:concept:${lease.taskKey}:${lease.leaseGen}` }]
  }

  private carriedState(card: CardSession, prHead: string): CarriedTree | null {
    return (this.parts.treeState ?? carriedTreeState)(card, prHead)
  }

  private returnedWithTheTree(lease: Lease, denial: AnswerDenial, card: CardSession): AnswerOutcome | null {
    const tree = denial.reason === 'answer_failed' && lease.head !== null ? this.carriedState(card, lease.head) : null
    if (tree === null || (tree.localCommits.length === 0 && !tree.dirty))
      return null
    const carried = `${denial.detail}; the tree ${tree.path} is returned at ${tree.head} with ${tree.localCommits.length} unpushed commit${tree.localCommits.length === 1 ? '' : 's'}${tree.dirty ? ' and uncommitted changes' : ''}, and the next answer on the card owns it`
    if (this.bus.cutByRestart(this.parts.db, lease)) {
      this.bus.releaseTask(this.parts.db, this.parts.cards, this.ts(), lease, this.bus.restartCut, [], tree)
      return { kind: 'denied', taskKey: lease.taskKey, denial: { ...denial, detail: carried }, next: QUEUED }
    }
    const denialEvent: BusEvent = { ...this.outcomes.event(lease, POLICY_DENIED, { command: 'answer', ...denial, detail: carried }), actor: 'policy' }
    const next = this.bus.failTask(this.parts.db, this.parts.cards, this.ts(), lease, { reason: denial.reason, withdraw: false, tree }, this.parts.silentMs, [denialEvent])
    return { kind: 'denied', taskKey: lease.taskKey, denial: { ...denial, detail: carried }, next }
  }

  private ownedCarriedTree(lease: Lease): AnswerOutcome | null {
    if (lease.head === null || carriedTreeOf(this.bus, this.parts.db, lease.cardId) === null)
      return null
    const card = this.tree(lease)
    if (card === null || 'kind' in card || this.parts.liveSession(card) !== null)
      return null
    let owned: TreeOwned
    try {
      owned = (this.parts.ownTree ?? ownCarriedTree)(card, lease.head, this.parts.pushPolicy?.(card) ?? KEPT_WITHOUT_A_KNOWN_POLICY, cardBodyText(this.parts.db, lease.cardId))
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the returned tree is not owned: ${messageOf(error)}`)
      return null
    }
    console.log(`${PREFIX}card #${lease.cardId}: the answer owns the returned tree ${card.worktree}: ${owned.kind} at ${owned.head}${owned.kind === 'unselected' ? `; the bus pushed nothing and the answer session takes the tree: ${unselectedWitnessesLine(owned.unselected)}` : ''}`)
    if (owned.kind !== 'pushed')
      return null
    const payload = { session: card.session, worktree: card.worktree, source: CARRIED_TREE, from: lease.head, to: owned.head }
    this.bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [this.outcomes.event(lease, CARD_ANSWERED, payload)])
    return { kind: 'answered', taskKey: lease.taskKey, session: card.session, resumed: false, head: owned.head }
  }

  private refusedOrDenied(lease: Lease, denial: AnswerDenial, widened: Widened | null, card?: CardSession): AnswerOutcome {
    const returned = card === undefined ? null : this.returnedWithTheTree(lease, denial, card)
    if (returned !== null)
      return returned
    if (denial.reason !== 'outside_touches')
      return this.outcomes.denied(lease, denial)
    const twin = card === undefined ? null : this.twinRegenerated(lease, pathsIn(denial.detail), denial.detail, widened, card)
    if (twin !== null)
      return twin
    return this.outcomes.ownersStop(lease, `${denial.detail}; ${derivedRefusalNote(pathsIn(denial.detail))}the refused changes stay uncommitted in the card tree until the touches are widened or the changes are dropped`, widened === null ? [] : [widened.event], undefined, this.refusedPathsToWiden(denial.detail))
  }

  private twinRegenerated(lease: Lease, refused: readonly string[], refusal: string, widened: Widened | null, card: CardSession): AnswerOutcome | null {
    const admitted = admittedScopeOf(this.bus, this.parts.db, lease.cardId)
    if (admitted === null)
      return null
    const twins = this.parts.twins ?? gitTwins(this.bus, this.parts.db, this.parts.trees ?? realCardTrees(this.bus.cardTree))
    const answer = refusedTwinAnswer(refused, admitted, twins.tree(card, lease.cardId), [...this.changedIn(card)])
    const scopeEvents = widened === null ? [] : [widened.event]
    if (answer.kind === 'owner')
      return null
    if (answer.kind === 'window')
      return this.outcomes.stopped(lease, QUESTION_AGENT, twinUnconvergedLine(lease.cardId, answer.twins, answer.sources, answer.detail), answer.sources.length === 0 ? {} : { widen: answer.sources }, scopeEvents)
    const derived = answer.files
    if (answer.rest.length > 0)
      return this.outcomes.ownersStop(lease, restStopLine(refusal, derived, answer.rest), scopeEvents, undefined, this.refusedPathsToWiden(refusal))
    let head: string | null
    try {
      head = twins.commit(card, lease)
    }
    catch (error) {
      if (!(error instanceof WitnessUnselected))
        throw error
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'answer_failed', detail: `card #${lease.cardId}: the bus regenerated ${derived.join(', ')} in ${card.worktree} and committed nothing: ${error.message}; the answer goes again over that tree` })
    }
    if (head === null)
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'answer_failed', detail: `card #${lease.cardId}: the bus regenerated ${derived.join(', ')} in ${card.worktree} and could not commit and push it; the answer goes again over that tree` })
    const payload = { session: card.session, worktree: card.worktree, source: REGENERATED_TWIN, from: lease.head, to: head, regenerated: derived }
    this.bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [...scopeEvents, followedEvent(lease, derived, this.ts()), this.outcomes.event(lease, CARD_ANSWERED, payload)])
    return { kind: 'answered', taskKey: lease.taskKey, session: card.session, resumed: false, head }
  }

  private refusedPathsToWiden(refusal: string): string[] {
    const refused = pathsIn(refusal)
    return this.outcomes.namesAnOwnerPath(refused) ? [] : refused.filter(file => !isRegisteredDerived(file))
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
    if (answered.after === null || answered.after === answered.before) {
      if (answered.owner !== null && answered.noViolationFreePath === true)
        return this.outcomes.ownersStop(lease, answered.owner, scope)
      if (answered.owner !== null && !this.bus.timeoutUnderLoadOutside(answered.owner, this.outsideTouchesOf(lease, widened)))
        return this.questions.staleQuestion(lease, answered.owner) ?? this.ratchetGrowthRefused(lease, source, answered.owner, scope) ?? this.askedTwiceInARow(lease, source, answered.owner, scope) ?? await this.questions.asked(lease, answered.owner, widened, card, this.decidedRound(lease, widened, card, prove))
      if (this.dirty(card))
        return this.publishing.leftDirty(lease, card, answered.session)
      return this.publishing.published(lease, source, card, answered, minutes, scope) ?? this.publishing.leftNothing(lease, answered, scope)
    }
    const published = this.dirty(card) ? null : this.publishing.published(lease, source, card, answered, minutes, scope)
    if (published !== null)
      return published
    const reentry = REENTRY_SOURCES.has(source.kind) || source.reentry === true
    const payload = this.publishing.answeredPayload(source, card, answered, minutes, reentry ? { reentry: true } : {})
    this.bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [...scope, this.outcomes.event(lease, CARD_ANSWERED, payload)])
    return { kind: 'answered', taskKey: lease.taskKey, session: answered.session, resumed: answered.resumed, head: answered.after }
  }

  private ratchetRefusalOf(lease: Lease, question: string): string | null {
    const rows = ratchetRowsAskedToGrow(question)
    if (rows.length === 0 || decisionAnsweringRepeat(this.bus, this.parts.db, lease.cardId, question, this.parts.clock()) !== null)
      return null
    return ratchetRefusal(lease.cardId, rows, question)
  }

  private answeredByTheRefusal(lease: Lease, source: Answering | null): Answering | null {
    if (source?.kind !== 'question')
      return source
    const refusal = this.ratchetRefusalOf(lease, source.detail)
    return refusal === null ? source : { ...source, detail: refusal }
  }

  private ratchetGrowthRefused(lease: Lease, source: Answering, question: string, scope: BusEvent[]): AnswerOutcome | null {
    const refusal = this.ratchetRefusalOf(lease, question)
    if (refusal === null)
      return null
    const rows = ratchetRowsAskedToGrow(question)
    if (source.kind === 'question' && refusedAgain(source.detail, rows))
      return this.outcomes.stopped(lease, 'fault', refusalRepeatedLine(lease.cardId, rows, question), { code: REFUSED_GROWTH_REPEATED }, scope)
    return this.outcomes.stopped(lease, QUESTION_AGENT, refusal, {}, scope)
  }

  private askedTwiceInARow(lease: Lease, source: Answering, question: string, scope: BusEvent[]): AnswerOutcome | null {
    if (source.kind !== 'question' || source.detail.trim() !== question.trim())
      return null
    if (decisionAnsweringRepeat(this.bus, this.parts.db, lease.cardId, question, this.parts.clock()) !== null)
      return null
    return this.outcomes.ownersStop(lease, question, scope, questionAskedTwiceLine(lease.cardId, question))
  }

  private decidedRound(lease: Lease, widened: Widened | null, card: CardSession, prove: readonly string[]): DecidedRound {
    return {
      run: async source => this.session(lease, source, widened, card, false, this.parts.clock().getTime(), prove),
      refusedOrDenied: denial => this.refusedOrDenied(lease, denial, widened),
      settled: async (source, answered) => this.settled(lease, source, widened, card, answered, 0, prove),
      dirty: () => this.dirty(card),
    }
  }
}

function answersQueuedAfterALateRelease(bus: Pick<AnswerBus, 'latestReleaseOf'>, db: DatabaseSync, holds: HoldBus, ts: string, cardId: number): string[] {
  const release = bus.latestReleaseOf(db, cardId)
  if (release === null || ownerHoldOf(db, holds, cardId) !== null)
    return []
  const missed = answersWithdrawnByAClosedHoldOn(holds, cardId, release.id)
  missed.forEach(task => queueAgainOn(holds, ts, task, release.request, `${CARD_RELEASED}-${release.id}`))
  return missed.map(task => task.task_key)
}

export function closeWaitOfAWidenStopTheAmendLifted(bus: ScopeBus & Pick<AnswerBus, 'latestWidenStopOf'>, db: DatabaseSync, ts: () => string, actor: string, cardId: number): string[] {
  const stop = bus.latestWidenStopOf(db, cardId)
  const scope = admittedScopeOf(bus, db, cardId)
  if (stop === null || scope === null || scope.admission <= stop.id)
    return []
  if (pathsOutside(scope.touches, scope.creates, stop.widen).length > 0)
    return []
  const asked = `card #${cardId} asks: ${String(stop.detail)}`
  const waits = bus.cardsOf(db).openDecisionWaitsOfCard(cardId).filter(wait => wait.text === asked)
  for (const wait of waits)
    bus.appendEvent(db, { ts: ts(), type: OWNER_WAIT_CLOSED, actor, cardId, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${wait.id}:widened-${stop.id}`, payload: { id: wait.id, answer: `the amend admitted as event ${scope.admission} covers ${stop.widen.join(', ')}, the paths stop ${stop.id} refused` }, legacy: false })
  return waits.map(wait => wait.id)
}

export interface AmendedStop {
  id: number
  payload: string
}

function touchesAfterAmend(admitted: readonly string[], delta: string | null): Set<string> {
  const touches = new Set(admitted)
  for (const entry of (delta ?? '').split(',').map(each => each.trim()).filter(each => each !== '')) {
    if (entry.startsWith('-'))
      touches.delete(entry.slice(1))
    else
      touches.add(entry.replace(/^\+/, ''))
  }
  return touches
}

export function answerToResumeAfterAmend(bus: ScopeBus & Pick<AnswerBus, 'latestAnswerOf'>, db: DatabaseSync, cardId: number, stop: AmendedStop, delta: string | null): QueueTaskRow | string {
  const asked = (JSON.parse(stop.payload) as { widen?: unknown }).widen
  const widen = Array.isArray(asked) ? asked.filter((each): each is string => typeof each === 'string') : []
  const scope = admittedScopeOf(bus, db, cardId)
  const uncovered = pathsOutside([...touchesAfterAmend(scope?.touches ?? [], delta)], scope?.creates ?? [], widen)
  if (widen.length === 0 || uncovered.length > 0)
    return `the stop ${stop.id} stays: card #${cardId} waits for ${widen.length === 0 ? 'the owner\'s answer to its question' : `touches that cover ${uncovered.join(', ')}`}, lifted by the owner's decision with --card #${cardId} or an amend`
  const task = bus.latestAnswerOf(db, cardId)
  if (task === null)
    return `the stop ${stop.id} is settled and card #${cardId} has no answer task to resume: it waits for the bus to derive one from its pull request, or for the window's takeover`
  return task.state === QUEUED || task.state === LEASED ? `the answer ${task.task_key} is ${task.state} already` : task
}
