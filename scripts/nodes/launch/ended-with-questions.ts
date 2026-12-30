import type { LaunchRepository, LaunchRules } from '../../core/repositories/launch-repository.js'
import type { StandingFacts } from '../../policy/standing-answers.js'
import type { AskedPaths } from './asked-paths.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { LaunchDutyParts } from './launch-duty-contract.js'
import type { StartedCard } from './launch-executor.js'
import type { SessionContinuation, SessionStart } from './session-continuation.js'
import type { AskedQuestions } from './session-questions.js'
import type { SessionStops } from './session-stops.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { CARD_STOPPED, SCOPE_WIDENED } from '../../core/events/events.js'
import { writeAgainLine } from '../../policy/session-question.js'
import { lacksItsPackages } from '../../ports/prepare-tree.js'
import { treeText } from '../../ports/worktree.js'
import { splitByRepository } from './asked-paths.js'
import { sessionWrittenPart } from './continuation.js'
import { ruledOnTheAsked } from './launch-holds.js'
import { askedPathsOf, asksNothing, leftAfterTheWidening, onlyLackAWiden, questionStop, questionWaits, sessionQuestions } from './session-questions.js'
import { CONCEPT_WIDENING_REASON } from './tree-pr-widening.js'

export interface EndedWithQuestionsParts extends Pick<LaunchDutyParts, 'launches' | 'clock' | 'continuer' | 'reportOf' | 'greenGate' | 'publish' | 'decisionsInForce'> {
  actor: string
  rules: Pick<LaunchRules, 'timeoutUnderLoadOutside' | 'LAUNCH_STOP_WITH_NO_PULL_REQUEST'>
  stops: Pick<SessionStops, 'supersedeStoppedLaunch'>
  continuation: Pick<SessionContinuation, 'reportedStopReason' | 'mayContinueAgain' | 'handoffBuilt' | 'continueSession'>
}

export class EndedWithQuestions {
  private readonly launches: LaunchRepository
  private readonly continuation: EndedWithQuestionsParts['continuation']

  constructor(private readonly parts: EndedWithQuestionsParts) {
    this.launches = parts.launches
    this.continuation = parts.continuation
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private standingFor(card: StartedCard): StandingFacts {
    return { decisions: this.parts.decisionsInForce?.() ?? [], textOf: file => treeText(card.worktree, file) }
  }

  askedIn(start: LatestSessionStart, card: StartedCard, session: SessionStart): AskedQuestions {
    return sessionQuestions(this.parts.reportOf?.(session) ?? null, { role: card.contour === 'ladder' ? 'ladder' : 'launch', card: start.card_id, start: start.dedupe_key, worktree: card.worktree })
  }

  gateIn(session: SessionStart): string {
    return sessionWrittenPart(this.parts.reportOf?.(session) ?? '')
  }

  gateIsGreen(card: StartedCard, session: SessionStart): boolean {
    return (this.parts.greenGate?.(card, session) ?? null) !== null
  }

  private redsAreOutside(start: LatestSessionStart, session: SessionStart, question: string): boolean {
    return this.parts.rules.timeoutUnderLoadOutside(question, paths => this.launches.pathsOutsideTheBody(start.card_id, paths.join('\n')), this.gateIn(session))
  }

  namesOnlyRedsOutside(start: LatestSessionStart, card: StartedCard, session: SessionStart): boolean {
    const reason = this.continuation.reportedStopReason(start)
    const { records, refused } = this.askedIn(start, card, session)
    const said = [...records.map(record => record.text), ...(reason === null ? [] : [reason])]
    return refused.length === 0 && this.redsAreOutside(start, session, '') && said.every(each => this.redsAreOutside(start, session, each))
  }

  continuationStarts(start: LatestSessionStart): boolean {
    return this.parts.continuer !== undefined && this.continuation.mayContinueAgain(start) && cardHoldOn(this.launches.holds(), start.card_id) === null
  }

  questionStartsWork(start: LatestSessionStart, card: StartedCard, session: SessionStart): boolean {
    if (this.namesOnlyRedsOutside(start, card, session) && this.gateIsGreen(card, session))
      return (card.contour === 'cheap' && this.parts.publish !== undefined) || this.continuationStarts(start)
    const asked = this.askedIn(start, card, session)
    if (asksNothing(asked) || !this.continuationStarts(start))
      return false
    if (lacksItsPackages(card.worktree))
      return true
    return card.contour === 'cheap' && (onlyLackAWiden(asked, this.standingFor(card)) || asksNothing(leftAfterTheWidening(asked, paths => this.ruledPaths(start, card, paths))))
  }

  private ruledPaths(start: LatestSessionStart, card: StartedCard, paths: readonly string[]): ReturnType<typeof ruledOnTheAsked> {
    return ruledOnTheAsked(this.launches, start.card_id, card.worktree, splitByRepository(card.worktree, this.launches.pathsOutsideTheBody(start.card_id, paths)))
  }

  returnedToItsSession(start: LatestSessionStart, card: StartedCard, asked: AskedQuestions): boolean | null {
    const { continuer } = this.parts
    if (!onlyLackAWiden(asked, this.standingFor(card)) || continuer === undefined || card.contour !== 'cheap' || !this.continuation.mayContinueAgain(start))
      return null
    this.continuation.handoffBuilt(start, card)
    return this.continuation.continueSession(start, card, continuer, `card #${start.card_id} session ${card.session} asked about paths with no option that widens the card, so its question goes back to it`, undefined, asked.refused.map(writeAgainLine).join('\n'))
  }

  widenOrStop(start: LatestSessionStart, card: StartedCard, asked: AskedQuestions, refusal: string | null): boolean {
    const ruled = (paths: readonly string[]): ReturnType<typeof ruledOnTheAsked> => this.ruledPaths(start, card, paths)
    const { widened, outside, dropped, admission } = ruled(askedPathsOf(asked))
    const { continuer } = this.parts
    const left = leftAfterTheWidening(asked, ruled)
    const settled = asksNothing(left)
    if (!settled || continuer === undefined || card.contour !== 'cheap')
      return this.stopOnQuestions(start, card, settled ? asked : left, { widen: settled ? widened : outside, dropped }, refusal, this.continuation.reportedStopReason(start))
    this.launches.append({ ts: this.ts(), type: SCOPE_WIDENED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${SCOPE_WIDENED}:question:${start.dedupe_key}`, payload: { paths: widened, admission, detail: CONCEPT_WIDENING_REASON }, legacy: false })
    this.continuation.handoffBuilt(start, card)
    return this.continuation.continueSession(start, card, continuer, `card #${start.card_id} session ${card.session} asked only about ${widened.join(', ')}, ${CONCEPT_WIDENING_REASON}`)
  }

  private stopOnQuestions(start: LatestSessionStart, card: StartedCard, asked: AskedQuestions, paths: AskedPaths, refusal: string | null, reported: string | null): boolean {
    const standing = this.standingFor(card)
    const { payload, opensWaits } = questionStop({ ended: `card #${start.card_id} session ${card.session} ended with no pull request`, asked, paths, refusal, reported, standing })
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const recorded = this.launches.append({ ts, type: CARD_STOPPED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${this.parts.rules.LAUNCH_STOP_WITH_NO_PULL_REQUEST}${start.dedupe_key}`, payload: { ...payload }, legacy: false })
      if (recorded)
        this.parts.stops.supersedeStoppedLaunch(ts, start.card_id)
      if (recorded && opensWaits)
        questionWaits(start.card_id, card.session, asked, standing).forEach(wait => this.launches.ownerWait(ts, this.parts.actor, wait))
      return recorded
    })
  }
}
