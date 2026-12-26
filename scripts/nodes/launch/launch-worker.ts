import type { BusCardTransitions, BusLease } from '../../core/bus-contract.js'
import type { MachineClaimant, MachineSessions } from '../../core/machine-sessions.js'
import type { LaunchEventsQuery, LaunchRepository, LaunchRules } from '../../core/repositories/launch-repository.js'
import type { DiskReader } from '../../ports/disk.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { ProcessTable } from '../restart/chain-process.js'
import type { AskedPaths } from './asked-paths.js'
import type { BodyAmend } from './body-amend.js'
import type { Contour } from './card-lives.js'
import type { SlotFiller } from './filler.js'
import type { LaunchHost } from './host-gate.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { CardStarter, LaunchOutcome, Lease, QueuedLaunch, StartedCard } from './launch-executor.js'
import type { SessionContinuer } from './launch-starter.js'
import type { NextCardDecision } from './overlap.js'
import type { SessionStart } from './session-continuation.js'
import type { AskedQuestions } from './session-questions.js'
import type { PidAlive } from './session-stops.js'
import process from 'node:process'
import { parseParkingFile } from '../../../src/card/parking.js'
import { TICK_MS } from '../../core/cadence.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD, RUNNING_CARD } from '../../core/card-automaton.js'
import { cardHoldOn, HOLD_RECHECK_MS } from '../../core/card-hold.js'
import { messageOf } from '../../core/errors.js'
import { BOARD_ALARM, CARD_HELD, CARD_PULSE, CARD_SESSION_ENDED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, GHOST_ROW, LADDER_APPROVAL, SCOPE_WIDENED } from '../../core/events.js'
import { MACHINE_POLL_MS, machineProcesses, machineSessions } from '../../core/machine-sessions.js'
import { ownerMoveCommand } from '../../core/owner-commands.js'
import { objectOrEmpty } from '../../core/stored-event.js'
import { writeAgainLine } from '../../policy/session-question.js'
import { clientTranscript } from '../../ports/client/claude/transcript.js'
import { gitRefusalIn } from '../../ports/git.js'
import { hostAlarmKey } from '../../ports/host-fault.js'
import { thermalFree } from '../../ports/host-thermal.js'
import { lacksItsPackages } from '../../ports/prepare-tree.js'
import { launchDirOf } from '../../ports/tree-publish.js'
import { isAlive } from '../../quality/lock.js'
import { latestAdmission, readmission } from '../../supervisor/readmission.js'
import { snapshotProcesses } from '../restart/chain-process.js'
import { splitByRepository } from './asked-paths.js'
import { onlyThePriorityMoved, shortSha } from './body-amend.js'
import { cardLives } from './card-lives.js'
import { sessionWrittenPart } from './continuation.js'
import { FILLER_FAILED, launchesAboutToStart } from './filler.js'
import { HOST_FAULT_RETRY_MS, hostFaultAware, HostGate } from './host-gate.js'
import { laneOverlapRecorder, LAUNCH_LOG_PREFIX, layLanes, repositoryLanes, startOrder, withoutDerived } from './lane-assign.js'
import { commandRanSince, latestSessionStarts, launchLeaseOrder, launchTasks, startableCards, stopsWithCode } from './launch-candidates.js'
import { LaunchExecutor, launchLeaseOf } from './launch-executor.js'
import { heldSessionStop, heldStopLine, holdReason, ruledOnTheAsked, startHold } from './launch-holds.js'
import { nextCardDecision } from './overlap.js'
import { REPORT_MISSING, USAGE_LIMIT, usageLimitResetOf } from './report-collect.js'
import { OWNER_STOP_CAUSE, SessionContinuation } from './session-continuation.js'
import { askedPathsOf, asksNothing, leftAfterTheWidening, onlyLackAWiden, questionStop, questionWaits, sessionQuestions } from './session-questions.js'
import { SESSIONLESS_LADDER_STEP, SessionStops } from './session-stops.js'
import { reportClosingOf } from './tree-pr-format.js'
import { CONCEPT_WIDENING_REASON } from './tree-pr-widening.js'

export { heldSessionStop, LAUNCH_LOG_PREFIX, launchDirOf }
export type { SessionStart }
export const GIT_DENIED = 'git-denied'

const ownerMovedSince = (launches: LaunchRepository, cardId: number, move: 'stop' | 'launch', since?: number): boolean => commandRanSince(launches, cardId, ownerMoveCommand(move, cardId), since)

export interface WaitStep {
  kind: 'waiting'
  taskKey: string
  reason: string
  until: string
}

export type LaunchStep = LaunchOutcome | WaitStep
export const BODY_NOT_FOLDED = 'body_not_folded'

export interface LaunchDutyParts {
  silentMs: number
  launches: LaunchRepository
  starter: CardStarter
  ladder?: CardStarter
  clock: () => Date
  disk?: DiskReader
  session: string
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  processes?: ProcessTable
  pidAlive?: PidAlive
  resulted?: (card: StartedCard, start: SessionStart) => boolean
  endedWith?: (start: SessionStart) => string | null
  handedOff?: (card: StartedCard, start: SessionStart) => boolean
  reportOf?: (start: SessionStart) => string | null
  collected?: (card: StartedCard, start: SessionStart) => string | null
  usageLimitedUntil?: (card: StartedCard) => string | null
  warned?: (card: StartedCard) => boolean
  atContextLine?: (card: StartedCard) => boolean
  spendStopped?: (card: StartedCard) => boolean
  buildHandoff?: (card: StartedCard, start: SessionStart, body: string | null) => void
  publish?: (card: StartedCard, start: SessionStart) => void
  greenGate?: (card: StartedCard, start: SessionStart) => string | null
  committed?: (card: StartedCard) => boolean
  continuer?: SessionContinuer
  isolation: IsolationReader
  prompts?: string
  lanes?: () => number
  machine?: MachineSessions
  thermal?: LaunchHost['thermal']
  filler?: SlotFiller
}

type RunningStart = LatestSessionStart

const SESSION_CLOSES = [CARD_STOPPED, CARD_SESSION_ENDED]
const NOT_OUT_OF_RUNNING = new Set<string>([RUNNING_CARD, MERGED_CARD, CLOSED_CARD])

function anyEvent(launches: LaunchRepository, query: LaunchEventsQuery): boolean {
  return launches.events({ ...query, limit: 1 }).length > 0
}

const runningStarts = (launches: LaunchRepository): RunningStart[] => latestSessionStarts(launches, state => state === RUNNING_CARD)
const outOfRunningStarts = (launches: LaunchRepository): RunningStart[] => latestSessionStarts(launches, (state, start) => !NOT_OUT_OF_RUNNING.has(state) && !anyEvent(launches, { card: start.card_id!, since: start.id, types: SESSION_CLOSES }))

export const SESSION_DEATH_CAP = 3
const SESSION_DEATH_KEY = `${CARD_STOPPED}:session-end:`

export const PULSE_MINUTES = 5
const PULSE_MS = PULSE_MINUTES * 60_000

export function noPullRequestDetail(cardId: number, session: string, result: string | null): string {
  return `session-end: card #${cardId} session ${session} ended with no pull request; ${result ?? 'its shift report names no result'}`
}

export const PREPUSH_TIMEOUT = 'prepush-timeout'
export const AMENDED_AFTER_START = 'amended-after-start'
export const WITHDRAWN_TO_CHEAP = 'withdrawn-to-cheap'

function startedCardOf(payload: string): StartedCard | null {
  const { session, worktree, branch, base, pid, pgid, contour, step } = objectOrEmpty(payload)
  if (typeof session !== 'string' || typeof worktree !== 'string' || typeof branch !== 'string' || typeof base !== 'string' || typeof pid !== 'number' || typeof pgid !== 'number' || (contour !== 'cheap' && contour !== 'ladder'))
    return null
  return { session, worktree, branch, base, pid, pgid, contour, ...(typeof step === 'string' ? { step } : {}) }
}

export interface LaunchNodeSelf {
  actor: string
  cards: () => BusCardTransitions
  waitOn: (lease: Lease, reason: string, until: string) => WaitStep
}

export class LaunchDuty {
  private readonly launches: LaunchRepository
  private readonly actor: string
  private readonly executor: LaunchExecutor
  private readonly lanes: () => number
  private readonly machine: MachineSessions
  private readonly usageLimitedUntil: (card: StartedCard) => string | null
  private readonly host: HostGate
  private readonly stops: SessionStops
  private readonly continuation: SessionContinuation

  constructor(private readonly rules: LaunchRules, private readonly self: LaunchNodeSelf, private readonly launchParts: LaunchDutyParts) {
    this.launches = launchParts.launches
    this.actor = self.actor
    this.executor = new LaunchExecutor({ ...launchParts, starter: hostFaultAware(launchParts.starter), ...(launchParts.ladder === undefined ? {} : { ladder: hostFaultAware(launchParts.ladder) }), cards: { appendedOnCard: (db, event) => self.cards().appendedOnCard(db, event) } })
    this.lanes = launchParts.lanes ?? repositoryLanes(process.cwd())
    this.machine = launchParts.machine ?? machineSessions(isAlive)
    this.host = new HostGate(this.launches, this.machine, this.actor, () => this.ts(), launchParts.thermal)
    this.usageLimitedUntil = launchParts.usageLimitedUntil ?? (card => usageLimitResetOf(clientTranscript(launchParts.env, card.worktree, card.session)))
    const starters: Partial<Record<Contour, CardStarter>> = { cheap: launchParts.starter, ladder: launchParts.ladder }
    this.stops = new SessionStops({
      ...launchParts,
      completed: rules.COMPLETED,
      actor: this.actor,
      cards: () => self.cards(),
      starters,
      processes: launchParts.processes ?? snapshotProcesses(machineProcesses()),
      pidAlive: launchParts.pidAlive ?? (launchParts.processes === undefined ? isAlive : () => true),
    })
    this.continuation = new SessionContinuation({
      ...launchParts,
      actor: this.actor,
      starters,
      machine: this.machine,
      host: this.host,
      ownerStopped: start => this.ownerStopped(start),
      stopFor: (start, cause, why) => this.stops.stopFor(start, cause, why),
    })
  }

  private ts(): string {
    return this.launchParts.clock().toISOString()
  }

  private ownerStopped(start: RunningStart): boolean {
    return ownerMovedSince(this.launches, start.card_id, 'stop', start.id)
  }

  passDuty(): void {
    this.stopOverdue()
  }

  stopOverdue(): number[] {
    const stopped: number[] = []
    if (this.launchParts.mode !== 'live')
      return stopped
    this.host.releaseContinuations(this.launches.busName(), cardId => this.continuationWanted(cardId))
    const startsHeld = this.host.held() !== null
    this.stops.expireUnstartedLeases()
    for (const start of runningStarts(this.launches)) {
      const card = startedCardOf(start.payload)
      if (card === null)
        continue
      if (this.movedToCheap(start, card)) {
        if (this.withdrawFromLadder(start, card))
          stopped.push(start.card_id)
        continue
      }
      const gone = this.stops.processOf(card) === 'gone'
      if (gone && this.ownerStopped(start)) {
        if (!this.launches.stoppedSince(start.card_id, start.id) && this.stops.stopGone(start, card, OWNER_STOP_CAUSE, `card #${start.card_id} session ${card.session} had no process left (pid ${card.pid}); the owner stopped the card`))
          stopped.push(start.card_id)
        continue
      }
      if (this.endedWithoutPullRequest(start, card)) {
        if (!this.launches.stoppedSince(start.card_id, start.id) && this.stopEnded(start, card, startsHeld))
          stopped.push(start.card_id)
        continue
      }
      if (gone) {
        if (card.step !== SESSIONLESS_LADDER_STEP)
          this.stops.recordDeath(start, card)
        continue
      }
      this.waitOnAmend(start, card)
      this.pulse(start, card)
      if (this.ownerStopped(start)) {
        if (this.stops.stopLive(start, card, OWNER_STOP_CAUSE, `the owner stopped card #${start.card_id} session ${card.session} (pid ${card.pid})`))
          stopped.push(start.card_id)
        continue
      }
      this.stops.alarmStalls(start, card)
    }
    for (const start of outOfRunningStarts(this.launches)) {
      const card = startedCardOf(start.payload)
      if (card !== null && (start.state === DROPPED_CARD || this.ownerStopped(start)) && this.stops.endOutOfRunning(start, card))
        stopped.push(start.card_id)
    }
    return stopped
  }

  private continuationWanted(cardId: number): boolean {
    const mayStart = this.continuation.usageLimitResetPending() === null && cardHoldOn(this.launches.holds(), cardId) === null
    return mayStart && runningStarts(this.launches).some(start => start.card_id === cardId && !this.ownerStopped(start) && [startedCardOf(start.payload)].some(card => card !== null && this.endedWithoutPullRequest(start, card)))
  }

  private pulse(start: RunningStart, card: StartedCard): void {
    const last = this.launches.latest({ card: start.card_id, since: start.id, types: [CARD_PULSE] })
    const now = this.launchParts.clock().getTime()
    if (now - Date.parse(last?.ts ?? start.ts) < PULSE_MS)
      return
    const ts = this.ts()
    this.launches.append({ ts, type: CARD_PULSE, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_PULSE}:${start.dedupe_key}:${ts}`, payload: { session: card.session, pgid: card.pgid, since: start.ts }, legacy: false })
  }

  private endedWithoutPullRequest(start: RunningStart, card: StartedCard): boolean {
    if (card.step === SESSIONLESS_LADDER_STEP || this.stops.processOf(card) !== 'gone')
      return false
    return !anyEvent(this.launches, { card: start.card_id, since: start.id, types: [GHOST_ROW], legacy: 'either' })
      && !this.launches.pullRequestSince(start.card_id, start.id)
      && !anyEvent(this.launches, { card: start.card_id, since: start.id, types: [CARD_VERIFIED] })
  }

  private stopEnded(start: RunningStart, card: StartedCard, startsHeld: boolean): boolean {
    const session: SessionStart = { cardId: start.card_id, ts: start.ts }
    const usageReset = this.continuation.usageLimitWaitOf(start)
    const continuationHeld = startsHeld && this.continuationStarts(start)
    if (usageReset !== null)
      return !continuationHeld && this.continuation.relaunchAfterTheReset(start, card, usageReset)
    if (card.contour === 'cheap' && (this.launchParts.spendStopped?.(card) ?? false))
      return asksNothing(this.askedIn(start, card, session)) ? !continuationHeld && this.continuation.continueAfterOverspend(start, card) : this.stopAsking(start, card, session, startsHeld)
    const missing = card.contour === 'cheap' ? this.launchParts.collected?.(card, session) ?? null : null
    const atLine = card.contour === 'cheap' && (this.launchParts.atContextLine?.(card) ?? false)
    if (missing !== null && !atLine) {
      const reset = this.usageLimitedUntil(card)
      if (reset !== null)
        return this.continuation.waitForTheReset(start, card, reset)
      return this.stops.faultStop(this.ts(), start, { dedupeKey: `${CARD_STOPPED}:${REPORT_MISSING}:${start.dedupe_key}`, detail: missing, code: REPORT_MISSING })
    }
    const handedOff = this.launchParts.handedOff?.(card, session) ?? false
    if ((atLine || handedOff) && !asksNothing(this.askedIn(start, card, session)))
      return this.stopAsking(start, card, session, startsHeld)
    if (atLine)
      return !continuationHeld && this.continuation.continueAtContextLine(start, card, handedOff)
    const amend = this.amendSince(start)
    if (card.contour === 'cheap' && this.launchParts.continuer !== undefined && amend !== null && (handedOff || (this.launchParts.resulted?.(card, session) ?? false)))
      return !continuationHeld && this.continuation.continueSession(start, card, this.launchParts.continuer, `card #${start.card_id} session ${card.session} ended on body ${shortSha(amend.started)}, amended since to ${shortSha(amend.amended)}`)
    if (card.contour === 'cheap' && this.launchParts.continuer !== undefined && handedOff)
      return !continuationHeld && this.continuation.continueSession(start, card, this.launchParts.continuer, `card #${start.card_id} session ${card.session} exited at a boundary with its handoff written`)
    const refusal = gitRefusalIn(this.reportBesideTheGateReds(session))
    const askedOnRedsOutside = refusal !== null && !asksNothing(this.askedIn(start, card, session)) && this.namesOnlyRedsOutside(start, card, session)
    if (refusal !== null && !(askedOnRedsOutside && this.gateIsGreen(card, session)))
      return this.stopGitDenied(start, card, refusal)
    if (!(this.launchParts.resulted?.(card, session) ?? false))
      return this.stopDeadSession(start, card)
    if (card.contour === 'ladder')
      return this.waitForApproval(start, card)
    if (this.closeProbeByReport(start, card, session))
      return false
    if (startsHeld)
      return !this.publishWaits(card) && this.stopAsking(start, card, session, startsHeld)
    if (this.publishAtEddiesWarn(start, card, session))
      return false
    const published = this.publishACommit(start, card, session)
    if (published === true)
      return false
    return this.stopWithoutPullRequest(start, card, session, published === false ? null : published)
  }

  private askedIn(start: RunningStart, card: StartedCard, session: SessionStart): AskedQuestions {
    return sessionQuestions(this.launchParts.reportOf?.(session) ?? null, { role: card.contour === 'ladder' ? 'ladder' : 'launch', card: start.card_id, start: start.dedupe_key, worktree: card.worktree })
  }

  private kindOf(cardId: number): string | null {
    const text = this.launches.admittedBodyText(cardId)
    const parsed = text === null ? null : parseParkingFile(`${cardId}.md`, text)
    return parsed?.kind === 'parked' ? parsed.parked.task.card.kind : null
  }

  private closeProbeByReport(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    const closing = this.kindOf(start.card_id) === 'probe' ? reportClosingOf(this.launchParts.reportOf?.(session) ?? null) : null
    if (closing === null)
      return false
    const detail = `card #${start.card_id} probe session ${card.session} ended with its report ${closing.report} and no pull request, which a probe does not open`
    this.launches.append({ ts: this.ts(), type: CARD_VERIFIED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_VERIFIED}:${start.card_id}:${start.dedupe_key}`, payload: { ...closing, session: card.session, detail }, legacy: false })
    return true
  }

  private publishWaits(card: StartedCard): boolean {
    return this.launchParts.publish !== undefined && ((this.launchParts.warned?.(card) ?? false) || (this.launchParts.committed?.(card) ?? false))
  }

  private publishAtEddiesWarn(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    if (card.contour !== 'cheap' || this.launchParts.publish === undefined || !(this.launchParts.warned?.(card) ?? false))
      return false
    this.launchParts.publish(card, session)
    if (!this.launches.pullRequestSince(start.card_id, start.id))
      return this.launches.stoppedSince(start.card_id, start.id)
    const detail = `eddies-warn: card #${start.card_id} session ${card.session} ended at the Eddies warning; the shift committed, pushed and opened its pull request from ${card.worktree} before the stop`
    this.launches.append({ ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, detail }, legacy: false })
    return true
  }

  private publishACommit(start: RunningStart, card: StartedCard, session: SessionStart): boolean | string {
    if (card.contour !== 'cheap' || this.launchParts.publish === undefined || (this.launchParts.warned?.(card) ?? false) || !(this.launchParts.committed?.(card) ?? false))
      return false
    this.launchParts.publish(card, session)
    if (!this.launches.pullRequestSince(start.card_id, start.id))
      return this.launches.stoppedSince(start.card_id, start.id) || `the bus ran tree-pr over the commit in ${card.worktree} and it opened no pull request`
    const detail = `card #${start.card_id} session ${card.session} ended with no pull request and a commit in ${card.worktree}; the bus ran tree-pr and it opened the pull request`
    this.launches.append({ ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, published: true, detail }, legacy: false })
    return true
  }

  private movedToCheap(start: RunningStart, card: StartedCard): boolean {
    if (card.contour !== 'ladder')
      return false
    return latestAdmission(this.launches, start.card_id)?.contour === 'cheap'
  }

  private withdrawFromLadder(start: RunningStart, card: StartedCard): boolean {
    if (!this.stops.endProcess(start, card))
      return false
    const detail = `${WITHDRAWN_TO_CHEAP}: card #${start.card_id} was moved to cheap; its ladder session ${card.session} at step ${card.step ?? '-'} is withdrawn and the card queues again on the cheap path`
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const dedupe = `${WITHDRAWN_TO_CHEAP}:${start.dedupe_key}`
      if (!this.launches.append({ ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${dedupe}`, payload: { reason: 'fault', code: WITHDRAWN_TO_CHEAP, detail }, legacy: false }))
        return false
      this.stops.supersedeStoppedLaunch(ts, start.card_id)
      this.readmit(ts, start.card_id, dedupe)
      return true
    })
  }

  private waitForApproval(start: RunningStart, card: StartedCard): boolean {
    const detail = `card #${start.card_id} ladder step ${card.step ?? '-'} of session ${card.session} ended with a result and no ghost row; its next step waits for the approval of its brief`
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${start.dedupe_key}`, payload: { reason: LADDER_APPROVAL, step: card.step ?? null, session: card.session, detail }, legacy: false })
    return false
  }

  private amendSince(start: RunningStart): BodyAmend | null {
    const bodies = this.launches.admittedBodies(start.card_id)
    const amended = bodies[0]
    const started = bodies.find(body => body.id < start.id)
    if (amended === undefined || started === undefined || amended.id <= start.id || started.sha === amended.sha || onlyThePriorityMoved({ started_text: started.text, amended_text: amended.text }))
      return null
    return { started: started.sha, amended: amended.sha }
  }

  private waitOnAmend(start: RunningStart, card: StartedCard): void {
    const amend = this.amendSince(start)
    if (amend === null)
      return
    const restart = card.contour === 'cheap' && this.launchParts.continuer !== undefined ? 'then it is restarted on the amended text' : 'and the amended text reaches the next session the card starts'
    const detail = `card #${start.card_id} was amended from body ${shortSha(amend.started)} to ${shortSha(amend.amended)} after session ${card.session} started on the first; the session runs to its end, ${restart}`
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${AMENDED_AFTER_START}:${start.dedupe_key}:${amend.amended}`, payload: { reason: AMENDED_AFTER_START, session: card.session, started: amend.started, amended: amend.amended, detail }, legacy: false })
  }

  private readmit(ts: string, cardId: number, admission: string): void {
    const again = readmission(this.launches, ts, this.actor, cardId, admission)
    if (again !== null)
      this.launches.append(again)
  }

  private gateIn(session: SessionStart): string {
    return sessionWrittenPart(this.launchParts.reportOf?.(session) ?? '')
  }

  private redsAreOutside(start: RunningStart, session: SessionStart, question: string): boolean {
    return this.rules.timeoutUnderLoadOutside(question, paths => this.launches.pathsOutsideTheBody(start.card_id, paths.join('\n')), this.gateIn(session))
  }

  private namesOnlyRedsOutside(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    const reason = this.continuation.reportedStopReason(start)
    const { records, refused } = this.askedIn(start, card, session)
    const said = [...records.map(record => record.text), ...(reason === null ? [] : [reason])]
    return refused.length === 0 && this.redsAreOutside(start, session, '') && said.every(each => this.redsAreOutside(start, session, each))
  }

  private gateIsGreen(card: StartedCard, session: SessionStart): boolean {
    return (this.launchParts.greenGate?.(card, session) ?? null) !== null
  }

  private stopAsking(start: RunningStart, card: StartedCard, session: SessionStart, startsHeld: boolean): boolean {
    return !(startsHeld && this.questionStartsWork(start, card, session)) && this.stopWithoutPullRequest(start, card, session, null)
  }

  private continuationStarts(start: RunningStart): boolean {
    return this.launchParts.continuer !== undefined && this.continuation.mayContinueAgain(start) && cardHoldOn(this.launches.holds(), start.card_id) === null
  }

  private questionStartsWork(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    if (this.namesOnlyRedsOutside(start, card, session) && this.gateIsGreen(card, session))
      return (card.contour === 'cheap' && this.launchParts.publish !== undefined) || this.continuationStarts(start)
    const asked = this.askedIn(start, card, session)
    if (asksNothing(asked) || !this.continuationStarts(start))
      return false
    if (lacksItsPackages(card.worktree))
      return true
    return card.contour === 'cheap' && (onlyLackAWiden(asked) || asksNothing(leftAfterTheWidening(asked, paths => this.ruledPaths(start, card, paths))))
  }

  private ruledPaths(start: RunningStart, card: StartedCard, paths: readonly string[]): ReturnType<typeof ruledOnTheAsked> {
    return ruledOnTheAsked(this.launches, start.card_id, card.worktree, splitByRepository(card.worktree, this.launches.pathsOutsideTheBody(start.card_id, paths)))
  }

  private reportBesideTheGateReds(session: SessionStart): string | null {
    const isAGateRed = (line: string): boolean => this.rules.timeoutUnderLoadOutside('', paths => paths, line)
    return this.launchParts.reportOf?.(session)?.split('\n').filter(line => !isAGateRed(line)).join('\n') ?? null
  }

  private stopWithoutPullRequest(start: RunningStart, card: StartedCard, session: SessionStart, refusal: string | null): boolean {
    const asked = this.askedIn(start, card, session)
    const asks = !asksNothing(asked)
    if ((asks || refusal === null) && this.namesOnlyRedsOutside(start, card, session) && this.gateIsGreen(card, session))
      return this.retryUnderLoad(start, card, session, asked.records.map(record => record.text), this.gateIn(session))
    const returned = this.returnedToItsSession(start, card, asked)
    if (returned !== null)
      return returned
    if (asks)
      return this.launchParts.continuer !== undefined && this.continuation.mayContinueAgain(start) && lacksItsPackages(card.worktree) ? this.continuation.continueSession(start, card, this.launchParts.continuer, `card #${start.card_id} session ${card.session} asked a question from ${card.worktree}, whose lockfile names packages the tree lacks; the bus prepares the tree for the next session`) : this.widenOrStop(start, card, asked, refusal)
    const ended = noPullRequestDetail(start.card_id, card.session, this.launchParts.endedWith?.(session) ?? null)
    const detail = refusal === null ? ended : `${ended}; ${refusal}`
    return this.launches.inTransaction(() => this.stops.faultStop(this.ts(), start, { dedupeKey: `${this.rules.LAUNCH_STOP_WITH_NO_PULL_REQUEST}${start.dedupe_key}`, detail }))
  }

  private returnedToItsSession(start: RunningStart, card: StartedCard, asked: AskedQuestions): boolean | null {
    const { continuer } = this.launchParts
    if (!onlyLackAWiden(asked) || continuer === undefined || card.contour !== 'cheap' || !this.continuation.mayContinueAgain(start))
      return null
    this.continuation.handoffBuilt(start, card)
    return this.continuation.continueSession(start, card, continuer, `card #${start.card_id} session ${card.session} asked about paths with no option that widens the card, so its question goes back to it`, undefined, asked.refused.map(writeAgainLine).join('\n'))
  }

  private widenOrStop(start: RunningStart, card: StartedCard, asked: AskedQuestions, refusal: string | null): boolean {
    const ruled = (paths: readonly string[]): ReturnType<typeof ruledOnTheAsked> => this.ruledPaths(start, card, paths)
    const { widened, outside, dropped, admission } = ruled(askedPathsOf(asked))
    const { continuer } = this.launchParts
    const left = leftAfterTheWidening(asked, ruled)
    const settled = asksNothing(left)
    if (!settled || continuer === undefined || card.contour !== 'cheap')
      return this.stopOnQuestions(start, card, settled ? asked : left, { widen: settled ? widened : outside, dropped }, refusal, this.continuation.reportedStopReason(start))
    this.launches.append({ ts: this.ts(), type: SCOPE_WIDENED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${SCOPE_WIDENED}:question:${start.dedupe_key}`, payload: { paths: widened, admission, detail: CONCEPT_WIDENING_REASON }, legacy: false })
    this.continuation.handoffBuilt(start, card)
    return this.continuation.continueSession(start, card, continuer, `card #${start.card_id} session ${card.session} asked only about ${widened.join(', ')}, ${CONCEPT_WIDENING_REASON}`)
  }

  private retryUnderLoad(start: RunningStart, card: StartedCard, session: SessionStart, questions: readonly string[], gate: string): boolean {
    const detail = this.rules.machineOverloadedLine(start.card_id, questions.join('; '), gate)
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${this.rules.MACHINE_OVERLOADED}:${start.dedupe_key}`, payload: { reason: this.rules.MACHINE_OVERLOADED, code: this.rules.MACHINE_OVERLOADED, session: card.session, detail }, legacy: false })
    if (card.contour === 'cheap' && this.launchParts.publish !== undefined) {
      this.launchParts.publish(card, session)
      if (this.launches.pullRequestSince(start.card_id, start.id)) {
        this.launches.append({ ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, published: true, detail: `${detail}; the bus ran tree-pr and it opened the pull request` }, legacy: false })
        return false
      }
      if (this.launches.stoppedSince(start.card_id, start.id))
        return false
    }
    const { continuer } = this.launchParts
    if (continuer === undefined)
      return stopsWithCode(this.launches, start.card_id, PREPUSH_TIMEOUT) < SESSION_DEATH_CAP ? this.relaunchOnItsTree(start, card, detail) : this.stops.stopFor(start, 'continuation-refused', `${detail}; no continuer is wired, so the session is not retried`)
    return this.continuation.continueSession(start, card, continuer, detail)
  }

  private relaunchOnItsTree(start: RunningStart, card: StartedCard, why: string): boolean {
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

  private stopOnQuestions(start: RunningStart, card: StartedCard, asked: AskedQuestions, paths: AskedPaths, refusal: string | null, reported: string | null): boolean {
    const { payload, opensWaits } = questionStop({ ended: `card #${start.card_id} session ${card.session} ended with no pull request`, asked, paths, refusal, reported })
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const recorded = this.launches.append({ ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${this.rules.LAUNCH_STOP_WITH_NO_PULL_REQUEST}${start.dedupe_key}`, payload: { ...payload }, legacy: false })
      if (recorded)
        this.stops.supersedeStoppedLaunch(ts, start.card_id)
      if (recorded && opensWaits)
        questionWaits(start.card_id, card.session, asked).forEach(wait => this.launches.ownerWait(ts, this.actor, wait))
      return recorded
    })
  }

  private stopGitDenied(start: RunningStart, card: StartedCard, refusal: string): boolean {
    const detail = `${GIT_DENIED}: card #${start.card_id} session ${card.session} ended with no pull request because git refused it in ${card.worktree}: ${refusal}; the card is not queued again until the refusal is lifted`
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const recorded = this.launches.append({ ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${GIT_DENIED}:${start.dedupe_key}`, payload: { reason: GIT_DENIED, code: GIT_DENIED, blocker: refusal, detail }, legacy: false })
      if (recorded)
        this.stops.supersedeStoppedLaunch(ts, start.card_id)
      return recorded
    })
  }

  private stopDeadSession(start: RunningStart, card: StartedCard): boolean {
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

  expireUnstartedLeases(): string[] { return this.stops.expireUnstartedLeases() }
  executes(): boolean { return this.launchParts.mode === 'live' }
  leaseOrder(): ReturnType<typeof launchLeaseOrder> { return launchLeaseOrder(this.launches) }
  nextCard(ending: StartedCard, cardId: number): NextCardDecision { return nextCardDecision({ ending: cardId, lives: cardLives(this.launches), queued: startableCards(this.launches, undefined, undefined, undefined, this.lanes, this.machine), order: startOrder, atContextLine: this.launchParts.atContextLine?.(ending) ?? false, narrow: withoutDerived }) }

  candidates(): QueuedLaunch[] {
    if (!this.executes())
      return launchTasks(this.launches)
    this.withFiller('settle', filler => filler.settle())
    if (this.host.held() !== null)
      return []
    const ts = this.ts()
    layLanes(this.launches, this.lanes(), ts, this.actor)
    const host = this.host.launchHost(this.lanes)
    const tasks = launchTasks(this.launches, laneOverlapRecorder(this.launches, ts, this.actor), host)
    if (tasks.length === 0 && thermalFree(host.machine.free(), host.thermal.level()) > launchesAboutToStart(this.launches))
      this.withFiller('fill', filler => filler.fill())
    return tasks
  }

  private withFiller(step: keyof SlotFiller, act: (filler: SlotFiller) => unknown): void {
    const { filler } = this.launchParts
    if (filler === undefined)
      return
    try {
      act(filler)
    }
    catch (error) {
      const ts = this.ts()
      this.launches.append({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(FILLER_FAILED, step, ts)}`, payload: { reason: FILLER_FAILED, cause: step, detail: `the filler of a free slot failed at its step ${step}, and the launch goes on without it: ${messageOf(error)}` }, legacy: false })
    }
  }

  derivedCandidates(): QueuedLaunch[] {
    if (!this.executes())
      return launchTasks(this.launches)
    return this.host.blocks() ? [] : launchTasks(this.launches, undefined, this.host.launchHost(this.lanes))
  }

  handle(held: BusLease): LaunchStep {
    const lease = launchLeaseOf(held)
    if (this.launches.bodyNotFoldedYet(lease.cardId))
      return this.self.waitOn(lease, BODY_NOT_FOLDED, new Date(this.launchParts.clock().getTime() + TICK_MS).toISOString())
    const ownerSaid = ownerMovedSince(this.launches, lease.cardId, 'launch')
    if (!ownerSaid && cardHoldOn(this.launches.holds(), lease.cardId) !== null)
      return this.self.waitOn(lease, CARD_HELD, new Date(this.launchParts.clock().getTime() + HOLD_RECHECK_MS).toISOString())
    const stop = ownerSaid ? null : heldSessionStop(this.launches, lease.cardId)
    if (stop !== null) {
      console.log(`${LAUNCH_LOG_PREFIX}${lease.taskKey}: ${heldStopLine(lease.cardId, stop)}`)
      return this.self.waitOn(lease, stop.code, new Date(this.launchParts.clock().getTime() + HOLD_RECHECK_MS).toISOString())
    }
    const usageReset = ownerSaid ? null : this.continuation.usageLimitResetPending()
    if (usageReset !== null)
      return this.self.waitOn(lease, USAGE_LIMIT, usageReset)
    const hostWait = this.host.waitLine()
    if (hostWait !== null)
      return this.self.waitOn(lease, hostWait, new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    if (!ownerSaid)
      this.stopOverdue()
    const hold = ownerSaid ? null : startHold(this.launches, lease.cardId, this.lanes(), this.machine, this.launchParts.clock().getTime())
    if (hold !== null)
      return this.self.waitOn(lease, holdReason(hold), new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    const claimant: MachineClaimant = { bus: this.launches.busName(), role: 'launch', cardId: lease.cardId }
    const claim = this.machine.claim(claimant)
    if (claim.kind === 'refused' && !ownerSaid)
      return this.self.waitOn(lease, holdReason({ kind: 'machine', ...claim.hold }), new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    return this.launchClaimed(lease, claimant)
  }

  private launchClaimed(lease: Lease, claimant: MachineClaimant): LaunchStep {
    try {
      const step = this.executor.launch(lease)
      if (step.kind === 'started')
        this.machine.started(claimant, step.card)
      else
        this.machine.release(claimant)
      return step
    }
    catch (error) {
      this.machine.release(claimant)
      const degraded = this.host.degraded(lease.cardId, error)
      if (degraded === null)
        throw error
      return this.self.waitOn(lease, degraded, new Date(this.launchParts.clock().getTime() + HOST_FAULT_RETRY_MS).toISOString())
    }
  }

  stepLine(step: LaunchStep): string | null {
    if (step.kind === 'started')
      return `${step.taskKey}: started session ${step.card.session} as pid ${step.card.pid} (its own process group) in ${step.card.worktree} on ${step.card.branch} from ${step.card.base}`
    if (step.kind === 'fenced')
      return `${step.taskKey}: the lease moved on or the card is no longer queued; nothing written`
    return null
  }
}
