import type { LaunchRepository, LaunchRules } from '../../core/repositories/launch-repository.js'
import type { Measured } from '../../ports/client/contract.js'
import type { BodyAmend } from './body-amend.js'
import type { EndedWithQuestions } from './ended-with-questions.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { LaunchDutyParts } from './launch-duty-contract.js'
import type { StartedCard } from './launch-executor.js'
import type { LimitWait } from './report-collect.js'
import type { SessionContinuation, SessionStart } from './session-continuation.js'
import type { SessionPublication } from './session-publication.js'
import type { SessionStops } from './session-stops.js'
import { CARD_SESSION_ENDED, CARD_STOPPED, CARD_WAITING, LADDER_APPROVAL } from '../../core/events/events.js'
import { unmeasuredNote } from '../../ports/client/contract.js'
import { gitRefusalIn } from '../../ports/git.js'
import { lacksItsPackages } from '../../ports/prepare-tree.js'
import { readmission } from '../../supervisor/readmission.js'
import { onlyThePriorityMoved, shortSha } from './body-amend.js'
import { stopsWithCode } from './launch-candidates.js'
import { isLimitWait, REPORT_MISSING } from './report-collect.js'
import { asksNothing } from './session-questions.js'

export const GIT_DENIED = 'git-denied'
export const PREPUSH_TIMEOUT = 'prepush-timeout'
export const SESSION_DEATH_CAP = 3
const SESSION_DEATH_KEY = `${CARD_STOPPED}:session-end:`

export function noPullRequestDetail(cardId: number, session: string, result: string | null): string {
  return `session-end: card #${cardId} session ${session} ended with no pull request; ${result ?? 'its shift report names no result'}`
}

export interface EndedSessionParts extends Pick<LaunchDutyParts, 'launches' | 'clock' | 'env' | 'continuer' | 'resulted' | 'endedWith' | 'handedOff' | 'reportOf' | 'collected' | 'usageLimitedUntil' | 'atContextLine' | 'spendStopped' | 'publish'> {
  actor: string
  rules: Pick<LaunchRules, 'timeoutUnderLoadOutside' | 'machineOverloadedLine' | 'MACHINE_OVERLOADED' | 'LAUNCH_STOP_WITH_NO_PULL_REQUEST'>
  stops: Pick<SessionStops, 'faultStop' | 'stopFor' | 'supersedeStoppedLaunch'>
  continuation: Pick<SessionContinuation, 'usageLimitWaitOf' | 'relaunchAfterTheReset' | 'continueAfterOverspend' | 'waitForTheReset' | 'continueAtContextLine' | 'continueSession' | 'mayContinueAgain'>
  questions: Pick<EndedWithQuestions, 'askedIn' | 'gateIn' | 'gateIsGreen' | 'namesOnlyRedsOutside' | 'continuationStarts' | 'questionStartsWork' | 'returnedToItsSession' | 'widenOrStop'>
  publication: Pick<SessionPublication, 'closeProbeByReport' | 'publishWaits' | 'publishAtEddiesWarn' | 'publishACommit'>
}

export class EndedSession {
  private readonly launches: LaunchRepository
  private readonly stops: EndedSessionParts['stops']
  private readonly continuation: EndedSessionParts['continuation']
  private readonly questions: EndedSessionParts['questions']
  private readonly publication: EndedSessionParts['publication']

  constructor(private readonly parts: EndedSessionParts) {
    this.launches = parts.launches
    this.stops = parts.stops
    this.continuation = parts.continuation
    this.questions = parts.questions
    this.publication = parts.publication
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  stopEnded(start: LatestSessionStart, card: StartedCard, startsHeld: boolean): boolean {
    const session: SessionStart = { cardId: start.card_id, ts: start.ts }
    const usageReset = this.continuation.usageLimitWaitOf(start)
    const continuationHeld = startsHeld && this.questions.continuationStarts(start)
    if (usageReset !== null)
      return !continuationHeld && this.continuation.relaunchAfterTheReset(start, card, usageReset)
    if (card.contour === 'cheap' && (this.parts.spendStopped?.(card) ?? false))
      return asksNothing(this.questions.askedIn(start, card, session)) ? !continuationHeld && this.continuation.continueAfterOverspend(start, card) : this.stopAsking(start, card, session, startsHeld)
    const missing = card.contour === 'cheap' ? this.parts.collected?.(card, session) ?? null : null
    const atLine = card.contour === 'cheap' && (this.parts.atContextLine?.(card) ?? false)
    if (missing !== null && !atLine) {
      const limit = this.limitAtTheEnd(card, session)
      if (isLimitWait(limit))
        return this.continuation.waitForTheReset(start, card, limit)
      return this.stops.faultStop(this.ts(), start, { dedupeKey: `${CARD_STOPPED}:${REPORT_MISSING}:${start.dedupe_key}`, detail: `${missing}${unmeasuredNote('the usage limit', limit)}`, code: REPORT_MISSING })
    }
    const handedOff = this.parts.handedOff?.(card, session) ?? false
    if ((atLine || handedOff) && !asksNothing(this.questions.askedIn(start, card, session)))
      return this.stopAsking(start, card, session, startsHeld)
    if (atLine)
      return !continuationHeld && this.continuation.continueAtContextLine(start, card, handedOff)
    const limitBeforeTheNext = card.contour === 'cheap' && handedOff ? this.limitAtTheEnd(card, session) : null
    if (isLimitWait(limitBeforeTheNext))
      return this.continuation.waitForTheReset(start, card, limitBeforeTheNext)
    const amend = this.amendSince(start)
    if (card.contour === 'cheap' && this.parts.continuer !== undefined && amend !== null && (handedOff || (this.parts.resulted?.(card, session) ?? false)))
      return !continuationHeld && this.continuation.continueSession(start, card, this.parts.continuer, `card #${start.card_id} session ${card.session} ended on body ${shortSha(amend.started)}, amended since to ${shortSha(amend.amended)}`)
    if (card.contour === 'cheap' && this.parts.continuer !== undefined && handedOff)
      return !continuationHeld && this.continuation.continueSession(start, card, this.parts.continuer, `card #${start.card_id} session ${card.session} exited at a boundary with its handoff written`)
    const refusal = gitRefusalIn(this.reportBesideTheGateReds(session))
    const askedOnRedsOutside = refusal !== null && !asksNothing(this.questions.askedIn(start, card, session)) && this.questions.namesOnlyRedsOutside(start, card, session)
    if (refusal !== null && !(askedOnRedsOutside && this.questions.gateIsGreen(card, session)))
      return this.stopGitDenied(start, card, refusal)
    if (!(this.parts.resulted?.(card, session) ?? false))
      return this.stopDeadSession(start, card)
    if (card.contour === 'ladder')
      return this.waitForApproval(start, card)
    if (this.publication.closeProbeByReport(start, card, session))
      return false
    if (startsHeld)
      return !this.publication.publishWaits(card) && this.stopAsking(start, card, session, startsHeld)
    if (this.publication.publishAtEddiesWarn(start, card, session))
      return false
    const published = this.publication.publishACommit(start, card, session)
    if (published === true)
      return false
    return this.stopWithoutPullRequest(start, card, session, published === false ? null : published)
  }

  private limitAtTheEnd(card: StartedCard, session: SessionStart): Measured<LimitWait | null> {
    const limit = this.parts.usageLimitedUntil?.(card, session) ?? null
    const ofAnEarlierSession = typeof limit === 'string' && Date.parse(limit) <= Date.parse(session.ts)
    return ofAnEarlierSession ? null : limit
  }

  amendSince(start: LatestSessionStart): BodyAmend | null {
    const bodies = this.launches.admittedBodies(start.card_id)
    const amended = bodies[0]
    const started = bodies.find(body => body.id < start.id)
    if (amended === undefined || started === undefined || amended.id <= start.id || started.sha === amended.sha || onlyThePriorityMoved({ started_text: started.text, amended_text: amended.text }))
      return null
    return { started: started.sha, amended: amended.sha }
  }

  readmit(ts: string, cardId: number, admission: string): void {
    const again = readmission(this.launches, ts, this.parts.actor, cardId, admission)
    if (again !== null)
      this.launches.append(again)
  }

  private waitForApproval(start: LatestSessionStart, card: StartedCard): boolean {
    const detail = `card #${start.card_id} ladder step ${card.step ?? '-'} of session ${card.session} ended with a result and no ghost row; its next step waits for the approval of its brief`
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${start.dedupe_key}`, payload: { reason: LADDER_APPROVAL, step: card.step ?? null, session: card.session, detail }, legacy: false })
    return false
  }

  private stopAsking(start: LatestSessionStart, card: StartedCard, session: SessionStart, startsHeld: boolean): boolean {
    return !(startsHeld && this.questions.questionStartsWork(start, card, session)) && this.stopWithoutPullRequest(start, card, session, null)
  }

  private reportBesideTheGateReds(session: SessionStart): string | null {
    const isAGateRed = (line: string): boolean => this.parts.rules.timeoutUnderLoadOutside('', paths => paths, line)
    return this.parts.reportOf?.(session)?.split('\n').filter(line => !isAGateRed(line)).join('\n') ?? null
  }

  private stopWithoutPullRequest(start: LatestSessionStart, card: StartedCard, session: SessionStart, refusal: string | null): boolean {
    const asked = this.questions.askedIn(start, card, session)
    const asks = !asksNothing(asked)
    if ((asks || refusal === null) && this.questions.namesOnlyRedsOutside(start, card, session) && this.questions.gateIsGreen(card, session))
      return this.retryUnderLoad(start, card, session, asked.records.map(record => record.text), this.questions.gateIn(session))
    const returned = this.questions.returnedToItsSession(start, card, asked)
    if (returned !== null)
      return returned
    if (asks)
      return this.parts.continuer !== undefined && this.continuation.mayContinueAgain(start) && lacksItsPackages(card.worktree) ? this.continuation.continueSession(start, card, this.parts.continuer, `card #${start.card_id} session ${card.session} asked a question from ${card.worktree}, whose lockfile names packages the tree lacks; the bus prepares the tree for the next session`) : this.questions.widenOrStop(start, card, asked, refusal)
    const ended = noPullRequestDetail(start.card_id, card.session, this.parts.endedWith?.(session) ?? null)
    const detail = refusal === null ? ended : `${ended}; ${refusal}`
    return this.launches.inTransaction(() => this.stops.faultStop(this.ts(), start, { dedupeKey: `${this.parts.rules.LAUNCH_STOP_WITH_NO_PULL_REQUEST}${start.dedupe_key}`, detail }))
  }

  private retryUnderLoad(start: LatestSessionStart, card: StartedCard, session: SessionStart, questions: readonly string[], gate: string): boolean {
    const { rules, actor, continuer } = this.parts
    const detail = rules.machineOverloadedLine(start.card_id, questions.join('; '), gate)
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${rules.MACHINE_OVERLOADED}:${start.dedupe_key}`, payload: { reason: rules.MACHINE_OVERLOADED, code: rules.MACHINE_OVERLOADED, session: card.session, detail }, legacy: false })
    if (card.contour === 'cheap' && this.parts.publish !== undefined) {
      this.parts.publish(card, session)
      if (this.launches.pullRequestSince(start.card_id, start.id)) {
        this.launches.append({ ts: this.ts(), type: CARD_SESSION_ENDED, actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, published: true, detail: `${detail}; the bus ran tree-pr and it opened the pull request` }, legacy: false })
        return false
      }
      if (this.launches.stoppedSince(start.card_id, start.id))
        return false
    }
    if (continuer === undefined)
      return stopsWithCode(this.launches, start.card_id, PREPUSH_TIMEOUT) < SESSION_DEATH_CAP ? this.relaunchOnItsTree(start, card, detail) : this.stops.stopFor(start, 'continuation-refused', `${detail}; no continuer is wired, so the session is not retried`)
    return this.continuation.continueSession(start, card, continuer, detail)
  }

  private relaunchOnItsTree(start: LatestSessionStart, card: StartedCard, why: string): boolean {
    const detail = `${PREPUSH_TIMEOUT}: card #${start.card_id} session ${card.session} ended with every red outside the change (D-441(2)), and the bus opened no pull request from its tree; its launch task is queued again on ${card.worktree} as it stands, relaunch ${stopsWithCode(this.launches, start.card_id, PREPUSH_TIMEOUT) + 1} of ${SESSION_DEATH_CAP}: ${why}`
    const admission = `${PREPUSH_TIMEOUT}:${start.dedupe_key}`
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const stopped = this.stops.faultStop(ts, start, { dedupeKey: `${CARD_STOPPED}:${admission}`, detail, code: PREPUSH_TIMEOUT, silent: true })
      if (stopped)
        this.readmit(ts, start.card_id, admission)
      return stopped
    })
  }

  private stopGitDenied(start: LatestSessionStart, card: StartedCard, refusal: string): boolean {
    const detail = `${GIT_DENIED}: card #${start.card_id} session ${card.session} ended with no pull request because git refused it in ${card.worktree}: ${refusal}; the card is not queued again until the refusal is lifted`
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const recorded = this.launches.append({ ts, type: CARD_STOPPED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${GIT_DENIED}:${start.dedupe_key}`, payload: { reason: GIT_DENIED, code: GIT_DENIED, blocker: refusal, detail }, legacy: false })
      if (recorded)
        this.stops.supersedeStoppedLaunch(ts, start.card_id)
      return recorded
    })
  }

  private stopDeadSession(start: LatestSessionStart, card: StartedCard): boolean {
    const deaths = this.launches.events({ card: start.card_id, types: [CARD_STOPPED] }).filter(stop => stop.dedupe_key.startsWith(SESSION_DEATH_KEY)).length + 1
    const final = deaths >= SESSION_DEATH_CAP
    const ended = `session-end: card #${start.card_id} session ${card.session} ended with no pull request, commit or handoff`
    const detail = final ? `${ended}; session death ${deaths} of ${SESSION_DEATH_CAP} (D-104), the card is not queued again` : ended
    const ts = this.ts()
    const recorded = this.stops.faultStop(ts, start, { dedupeKey: `${SESSION_DEATH_KEY}${start.dedupe_key}`, detail })
    if (recorded && !final)
      this.readmit(ts, start.card_id, `session-end:${start.dedupe_key}`)
    return recorded
  }
}
