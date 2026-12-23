import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions, BusLease } from '../../core/bus-contract.js'
import type { SessionStop } from '../../core/card-hold.js'
import type { MachineClaimant, MachineSessions } from '../../core/machine-sessions.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { DiskReader } from '../../ports/disk.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { ProcessTable } from '../restart/chain-process.js'
import type { AskedPaths } from './asked-paths.js'
import type { BodyAmend } from './body-amend.js'
import type { LaunchHost } from './host-gate.js'
import type { Contour, LatestSessionStart, WindowQuestion } from './launch-candidates.js'
import type { CardStarter, LaunchBus, LaunchEventsQuery, LaunchOutcome, LaunchTask, Lease, QueuedLaunch, StartedCard } from './launch-executor.js'
import type { SessionContinuer } from './launch-starter.js'
import type { NextCardDecision } from './overlap.js'
import process from 'node:process'
import { parseParkingFile } from '../../../src/card/parking.js'
import { riskOf } from '../../../src/card/risk.js'
import { TICK_MS } from '../../core/cadence.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD, RUNNING_CARD } from '../../core/card-automaton.js'
import { admittedBodies, admittedBodyText, bodyNotFoldedYet, pathsOutsideTheBody } from '../../core/card-bodies.js'
import { cardHoldOn, HOLD_RECHECK_MS, sessionStopOf } from '../../core/card-hold.js'
import { BOARD_ALARM, CARD_CONTINUED, CARD_HELD, CARD_PULSE, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, GHOST_ROW, LADDER_APPROVAL, OPEN_QUESTION, OUTSIDE_TOUCHES, PR_OBSERVED, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, SCOPE_WIDENED, SESSION_STALLED, TASK_LEASED, TASK_SUPERSEDED } from '../../core/events.js'
import { busNameOfDb, MACHINE_POLL_MS, machineProcesses, machineSessions } from '../../core/machine-sessions.js'
import { ownerMoveCommand } from '../../core/owner-commands.js'
import { cardDecisionCommand, ownerDecisionAsked } from '../../policy/shards.js'
import { clientTranscript } from '../../ports/client/claude/adapter.js'
import { gitRefusalIn } from '../../ports/git.js'
import { lacksItsPackages } from '../../ports/prepare-tree.js'
import { storedInput } from '../../ports/prompt-store.js'
import { launchDirOf } from '../../ports/tree-publish.js'
import { isAlive } from '../../quality/lock.js'
import { lastHeartbeatOn } from '../../supervisor/heartbeat.js'
import { latestAdmission, readmission } from '../../supervisor/readmission.js'
import { launchStillRuns, snapshotProcesses } from '../restart/chain-process.js'
import { NOT_A_REPOSITORY_PATH, splitByRepository } from './asked-paths.js'
import { onlyThePriorityMoved, shortSha } from './body-amend.js'
import { MAX_RESTARTS, reportedQuestions, reportedStopReason, sessionWrittenPart } from './continuation.js'
import { HOST_FAULT_RETRY_MS, hostFaultAware, HostGate } from './host-gate.js'
import { laneOverlapRecorder, LAUNCH_LOG_PREFIX, layLanes, repositoryLanes, startOrder, withoutDerived } from './lane-assign.js'
import { cardLives, commandRanSince, heldSessionStop, heldStopLine, holdReason, holdsOfTheLaunch, latestSessionStarts, launchLeaseOrder, launchTasks, reportedWindowQuestions, ruledOnTheAsked, startableCards, startHold, stillAsks, stopsWithCode, waitHeldAtTheExit } from './launch-candidates.js'
import { cardEventReader, continuedAndRecorded, LaunchExecutor, launchLeaseOf } from './launch-executor.js'
import { nextCardDecision } from './overlap.js'
import { REPORT_MISSING, USAGE_LIMIT, usageLimitDetail, usageLimitResetIn, usageLimitResetOf } from './report-collect.js'
import { CONCEPT_WIDENING_REASON, reportClosingOf } from './tree-pr.js'

export { heldSessionStop, LAUNCH_LOG_PREFIX, launchDirOf }
export const LAUNCH_LIMIT_MINUTES = 600
const LAUNCH_LIMIT_MS = LAUNCH_LIMIT_MINUTES * 60_000
export const HEARTBEAT_SILENCE_MINUTES = 20
const HEARTBEAT_SILENCE_MS = HEARTBEAT_SILENCE_MINUTES * 60_000
export const OWNER_STOP_CAUSE = 'owner-stop'
export const GIT_DENIED = 'git-denied'
export const TIME_LIMIT_CAUSE = 'time-limit'
export const NO_HEARTBEAT_CAUSE = 'no-heartbeat'
interface Stall { cause: string, since: string, why: string }

const runsOnUntilTheOwnerStops = (cardId: number): string => `the session runs on and is not stopped; only the owner's stop ends it: ${ownerMoveCommand('stop', cardId)}`
export type PidAlive = (pid: number) => boolean

const recordedPidLivesIn = (pid: number, pidAlive: PidAlive): boolean => Number.isInteger(pid) && pid > 0 && pidAlive(pid)
const ownerMovedSince = (bus: LaunchBus, db: DatabaseSync, cardId: number, move: 'stop' | 'launch', since?: number): boolean => commandRanSince(bus, db, cardId, ownerMoveCommand(move, cardId), since)

export interface WaitStep {
  kind: 'waiting'
  taskKey: string
  reason: string
  until: string
}

export type LaunchStep = LaunchOutcome | WaitStep
export const BODY_NOT_FOLDED = 'body_not_folded'

export interface LaunchNodeParts {
  silentMs: number
  db: DatabaseSync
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
  handedOff?: (start: SessionStart) => boolean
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
}

export interface SessionStart { cardId: number, ts: string }

type RunningStart = LatestSessionStart

const SESSION_STARTS = [CARD_STARTED, CARD_CONTINUED]
const SESSION_CLOSES = [CARD_STOPPED, CARD_SESSION_ENDED]
const NOT_OUT_OF_RUNNING = new Set<string>([RUNNING_CARD, MERGED_CARD, CLOSED_CARD])

function anyEvent(bus: LaunchBus, db: DatabaseSync, query: LaunchEventsQuery): boolean {
  return bus.events(db, { ...query, limit: 1 }).length > 0
}

const runningStarts = (bus: LaunchBus, db: DatabaseSync): RunningStart[] => latestSessionStarts(bus, db, state => state === RUNNING_CARD)
const outOfRunningStarts = (bus: LaunchBus, db: DatabaseSync): RunningStart[] => latestSessionStarts(bus, db, (state, start) => !NOT_OUT_OF_RUNNING.has(state) && !anyEvent(bus, db, { card: start.card_id!, since: start.id, types: SESSION_CLOSES }))

export const LAUNCH_START_MINUTES = 10
const LAUNCH_START_MS = LAUNCH_START_MINUTES * 60_000
export const LAUNCH_UNSTARTED = 'launch_unstarted'

type UnstartedLease = Pick<LaunchTask, 'task_key' | 'card_id' | 'lease_gen'> & { leased_at: string }

function unstartedLaunchLeases(bus: LaunchBus, db: DatabaseSync): UnstartedLease[] {
  return bus.tasksOfQueue(db, 'launch').filter(task => task.state === bus.LEASED).sort((a, b) => a.id - b.id).flatMap((task) => {
    const leased = bus.events(db, { keys: [`${TASK_LEASED}:${task.task_key}:${task.lease_gen}`], legacy: bus.EITHER_JOURNAL })[0]
    return leased === undefined || anyEvent(bus, db, { card: task.card_id, since: leased.id, types: SESSION_STARTS }) ? [] : [{ task_key: task.task_key, card_id: task.card_id, lease_gen: task.lease_gen, leased_at: leased.ts }]
  })
}

type LaunchTaskRow = Pick<LaunchTask, 'task_key' | 'state' | 'event_id'>

function launchTaskOfCard(bus: LaunchBus, db: DatabaseSync, cardId: number): LaunchTaskRow | undefined {
  return bus.tasksOfCard(db, cardId, { queue: 'launch' }).sort((a, b) => b.id - a.id)[0]
}

const stoppedSince = (bus: LaunchBus, db: DatabaseSync, start: RunningStart): boolean => anyEvent(bus, db, { card: start.card_id, since: start.id, types: [CARD_STOPPED] })

export const SESSION_DEATH_CAP = 3
const SESSION_DEATH_KEY = `${CARD_STOPPED}:session-end:`
const USAGE_LIMIT_WAIT_PREFIX = `${CARD_WAITING}:${USAGE_LIMIT}:`

function continuationsOf(bus: LaunchBus, db: DatabaseSync, cardId: number): number {
  const lastStart = bus.latest(db, { card: cardId, types: [CARD_STARTED] })?.id ?? 0
  const waits = new Set(bus.events(db, { card: cardId, types: [CARD_WAITING], legacy: bus.EITHER_JOURNAL }).map(wait => wait.dedupe_key))
  return bus.events(db, { card: cardId, types: [CARD_CONTINUED], since: lastStart }).filter(continued => !waits.has(`${USAGE_LIMIT_WAIT_PREFIX}${continued.dedupe_key.slice(CARD_CONTINUED.length + 1)}`)).length
}

const pullRequestSince = (bus: LaunchBus, db: DatabaseSync, start: RunningStart): boolean => anyEvent(bus, db, { card: start.card_id, since: start.id, types: [PR_OPENED, PR_OBSERVED], legacy: bus.EITHER_JOURNAL })
export const PULSE_MINUTES = 5
const PULSE_MS = PULSE_MINUTES * 60_000
export const SESSIONLESS_LADDER_STEP = 'launch'

export function noPullRequestDetail(cardId: number, session: string, result: string | null): string {
  return `session-end: card #${cardId} session ${session} ended with no pull request; ${result ?? 'its shift report names no result'}`
}

export const PREPUSH_TIMEOUT = 'prepush-timeout'
export const AMENDED_AFTER_START = 'amended-after-start'
export const WITHDRAWN_TO_CHEAP = 'withdrawn-to-cheap'

function startedCardOf(payload: string): StartedCard | null {
  try {
    const parsed = JSON.parse(payload) as Record<string, unknown>
    const { session, worktree, branch, base, pid, pgid, contour, step } = parsed
    if (typeof session !== 'string' || typeof worktree !== 'string' || typeof branch !== 'string' || typeof base !== 'string' || typeof pid !== 'number' || typeof pgid !== 'number' || (contour !== 'cheap' && contour !== 'ladder'))
      return null
    return { session, worktree, branch, base, pid, pgid, contour, ...(typeof step === 'string' ? { step } : {}) }
  }
  catch {
    return null
  }
}

export interface LaunchNodeSelf {
  actor: string
  cards: () => BusCardTransitions
  waitOn: (lease: Lease, reason: string, until: string) => WaitStep
}

export class LaunchDuty {
  private readonly db: DatabaseSync
  private readonly actor: string
  private readonly executor: LaunchExecutor
  private readonly starters: Partial<Record<Contour, CardStarter>>
  private readonly processes: ProcessTable
  private readonly pidAlive: PidAlive
  private readonly lanes: () => number
  private readonly machine: MachineSessions
  private readonly usageLimitedUntil: (card: StartedCard) => string | null
  private readonly host: HostGate

  constructor(private readonly bus: LaunchBus & { heartbeats: Parameters<typeof lastHeartbeatOn>[0] }, private readonly self: LaunchNodeSelf, private readonly launchParts: LaunchNodeParts) {
    this.db = launchParts.db
    this.actor = self.actor
    this.executor = new LaunchExecutor({ ...launchParts, bus, starter: hostFaultAware(launchParts.starter), ...(launchParts.ladder === undefined ? {} : { ladder: hostFaultAware(launchParts.ladder) }), cards: { appendedOnCard: (db, event) => self.cards().appendedOnCard(db, event) } })
    this.starters = { cheap: launchParts.starter, ladder: launchParts.ladder }
    this.processes = launchParts.processes ?? snapshotProcesses(machineProcesses())
    this.pidAlive = launchParts.pidAlive ?? (launchParts.processes === undefined ? isAlive : () => true)
    this.lanes = launchParts.lanes ?? repositoryLanes(process.cwd())
    this.machine = launchParts.machine ?? machineSessions(isAlive)
    this.host = new HostGate(bus, this.db, this.machine, this.actor, () => this.ts(), launchParts.thermal)
    this.usageLimitedUntil = launchParts.usageLimitedUntil ?? (card => usageLimitResetOf(clientTranscript(launchParts.env, card.worktree, card.session)))
  }

  private ts(): string {
    return this.launchParts.clock().toISOString()
  }

  private machineClaimant(cardId: number): MachineClaimant {
    return { bus: busNameOfDb(this.db), role: 'launch', cardId }
  }

  stopOverdue(): number[] {
    const stopped: number[] = []
    if (this.launchParts.mode !== 'live')
      return stopped
    this.host.releaseContinuations(busNameOfDb(this.db), cardId => this.continuationWanted(cardId))
    if (this.host.held() !== null)
      return stopped
    this.expireUnstartedLeases()
    for (const start of runningStarts(this.bus, this.db)) {
      const card = startedCardOf(start.payload)
      if (card === null)
        continue
      if (this.movedToCheap(start, card)) {
        if (this.withdrawFromLadder(start, card))
          stopped.push(start.card_id)
        continue
      }
      if (this.endedWithoutPullRequest(start, card)) {
        if (!stoppedSince(this.bus, this.db, start) && this.stopEnded(start, card))
          stopped.push(start.card_id)
        continue
      }
      if (this.sessionProcess(card) !== 'live')
        continue
      this.waitOnAmend(start, card)
      this.pulse(start, card)
      const now = this.launchParts.clock().getTime()
      if (ownerMovedSince(this.bus, this.db, start.card_id, 'stop', start.id)) {
        if (this.stopLive(start, card, OWNER_STOP_CAUSE, `the owner stopped card #${start.card_id} session ${card.session} (pid ${card.pid})`))
          stopped.push(start.card_id)
        continue
      }
      if (now - Date.parse(start.ts) >= LAUNCH_LIMIT_MS)
        this.alarmStall(start, card, { cause: TIME_LIMIT_CAUSE, since: start.ts, why: `card #${start.card_id} session ${card.session} ran past ${LAUNCH_LIMIT_MINUTES} minutes since ${start.ts}` })
      const sign = this.lastSignOf(start)
      if (card.step !== SESSIONLESS_LADDER_STEP && now - Date.parse(sign) >= HEARTBEAT_SILENCE_MS && !pullRequestSince(this.bus, this.db, start))
        this.alarmStall(start, card, { cause: NO_HEARTBEAT_CAUSE, since: sign, why: `card #${start.card_id} session ${card.session} has no pull request and no heartbeat for ${HEARTBEAT_SILENCE_MINUTES} minutes since ${sign}` })
    }
    for (const start of outOfRunningStarts(this.bus, this.db)) {
      const card = startedCardOf(start.payload)
      if (card !== null && (start.state === DROPPED_CARD || ownerMovedSince(this.bus, this.db, start.card_id, 'stop', start.id)) && this.endOutOfRunning(start, card))
        stopped.push(start.card_id)
    }
    return stopped
  }

  private continuationWanted(cardId: number): boolean {
    const mayStart = this.usageLimitResetPending() === null && cardHoldOn(holdsOfTheLaunch(this.bus, this.db), cardId) === null
    return mayStart && runningStarts(this.bus, this.db).some(start => start.card_id === cardId && !ownerMovedSince(this.bus, this.db, cardId, 'stop', start.id) && [startedCardOf(start.payload)].some(card => card !== null && this.endedWithoutPullRequest(start, card)))
  }

  expireUnstartedLeases(): string[] {
    const now = this.launchParts.clock().getTime()
    const lapsed = unstartedLaunchLeases(this.bus, this.db).filter(row => now - Date.parse(row.leased_at) >= LAUNCH_START_MS)
    for (const row of lapsed)
      this.bus.failTask(this.db, this.self.cards(), this.ts(), { taskKey: row.task_key, queue: 'launch', cardId: row.card_id, pr: null, head: null, leaseGen: row.lease_gen, actor: this.actor }, { reason: LAUNCH_UNSTARTED, withdraw: false }, this.launchParts.silentMs)
    return lapsed.map(row => row.task_key)
  }

  private endOutOfRunning(start: RunningStart, card: StartedCard): boolean {
    const live = this.sessionProcess(card) === 'live'
    if (live)
      this.starters[card.contour]?.stop(card)
    if (this.sessionProcess(card) !== 'gone')
      return false
    this.launchParts.collected?.(card, { cardId: start.card_id, ts: start.ts })
    const [moved, at, gone] = start.state === DROPPED_CARD ? ['is dropped', 'the drop', 'ended on its own'] : [`was stopped by the owner while ${start.state}`, 'the owner stop', 'had no process left, so the bus records its end']
    return this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: live, detail: `card #${start.card_id} ${moved}; its session ${card.session} ${live ? `was stopped at ${at}` : gone}` }, legacy: false })
  }

  private pulse(start: RunningStart, card: StartedCard): void {
    const last = this.bus.latest(this.db, { card: start.card_id, since: start.id, types: [CARD_PULSE] })
    const now = this.launchParts.clock().getTime()
    if (now - Date.parse(last?.ts ?? start.ts) < PULSE_MS)
      return
    const ts = this.ts()
    this.bus.appendEvent(this.db, { ts, type: CARD_PULSE, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_PULSE}:${start.dedupe_key}:${ts}`, payload: { session: card.session, pgid: card.pgid, since: start.ts }, legacy: false })
  }

  private lastSignOf(start: RunningStart): string {
    const beat = lastHeartbeatOn(this.bus.heartbeats, this.db, start.card_id)
    return beat !== null && Date.parse(beat.ts) > Date.parse(start.ts) ? beat.ts : start.ts
  }

  private sessionProcess(card: StartedCard): 'live' | 'gone' {
    if (!recordedPidLivesIn(card.pid, this.pidAlive))
      return 'gone'
    return launchStillRuns({ pgid: card.pgid, session: card.session }, this.processes) ? 'live' : 'gone'
  }

  private alarmStall(start: RunningStart, card: StartedCard, stall: Stall): void {
    const ts = this.ts()
    const task = launchTaskOfCard(this.bus, this.db, start.card_id)
    const mark = `${stall.cause}:${start.dedupe_key}:${stall.since}`
    const detail = `${stall.cause}: ${stall.why}; ${runsOnUntilTheOwnerStops(start.card_id)}`
    this.bus.inTransaction(this.db, () => {
      this.bus.appendEvent(this.db, { ts, type: SESSION_STALLED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${SESSION_STALLED}:${mark}`, payload: { task_key: task?.task_key ?? null, queue: 'launch', session: card.session, life: 'live', since: stall.since, reason: detail }, legacy: false })
      this.bus.appendEvent(this.db, { ts, type: BOARD_ALARM, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${mark}`, payload: { task_key: task?.task_key ?? null, reason: stall.cause, detail }, legacy: false })
    })
  }

  private stopLive(start: RunningStart, card: StartedCard, cause: string, why: string): boolean {
    if (this.sessionProcess(card) !== 'live')
      return false
    this.starters[card.contour]?.stop(card)
    if (this.sessionProcess(card) !== 'gone')
      return false
    this.launchParts.collected?.(card, { cardId: start.card_id, ts: start.ts })
    return this.faultStop(this.ts(), start, `${CARD_STOPPED}:${cause}:${start.dedupe_key}`, `${cause}: ${why}`)
  }

  private endedWithoutPullRequest(start: RunningStart, card: StartedCard): boolean {
    if (card.step === SESSIONLESS_LADDER_STEP || this.sessionProcess(card) !== 'gone')
      return false
    return !anyEvent(this.bus, this.db, { card: start.card_id, since: start.id, types: [GHOST_ROW], legacy: this.bus.EITHER_JOURNAL })
      && !pullRequestSince(this.bus, this.db, start)
      && !anyEvent(this.bus, this.db, { card: start.card_id, since: start.id, types: [CARD_VERIFIED] })
  }

  private stopEnded(start: RunningStart, card: StartedCard): boolean {
    const session: SessionStart = { cardId: start.card_id, ts: start.ts }
    const usageReset = this.usageLimitWaitOf(start)
    if (usageReset !== null)
      return this.relaunchAfterTheReset(start, card, session, usageReset)
    if (card.contour === 'cheap' && (this.launchParts.spendStopped?.(card) ?? false))
      return this.continueAfterOverspend(start, card, session)
    const missing = card.contour === 'cheap' ? this.launchParts.collected?.(card, session) ?? null : null
    const atLine = card.contour === 'cheap' && (this.launchParts.atContextLine?.(card) ?? false)
    if (missing !== null && !atLine) {
      const reset = this.usageLimitedUntil(card)
      if (reset !== null)
        return this.waitForTheReset(start, card, reset)
      return this.faultStop(this.ts(), start, `${CARD_STOPPED}:${REPORT_MISSING}:${start.dedupe_key}`, missing, REPORT_MISSING)
    }
    const handedOff = this.launchParts.handedOff?.(session) ?? false
    if ((atLine || handedOff) && this.sessionStopOf(start, session) !== null)
      return this.stopWithoutPullRequest(start, card, session, null)
    if (atLine)
      return this.continueAtContextLine(start, card, session, handedOff)
    const amend = this.amendSince(start)
    if (card.contour === 'cheap' && this.launchParts.continuer !== undefined && amend !== null && (handedOff || (this.launchParts.resulted?.(card, session) ?? false)))
      return this.continueSession(start, card, this.launchParts.continuer, `card #${start.card_id} session ${card.session} ended on body ${shortSha(amend.started)}, amended since to ${shortSha(amend.amended)}`)
    if (card.contour === 'cheap' && this.launchParts.continuer !== undefined && handedOff)
      return this.continueSession(start, card, this.launchParts.continuer, `card #${start.card_id} session ${card.session} exited at a boundary with its handoff written`)
    const refusal = gitRefusalIn(this.reportBesideTheGateReds(session))
    if (refusal !== null && !(this.askedIn(session).questions.length > 0 && this.endedOnRedsOutside(start, card, session)))
      return this.stopGitDenied(start, card, refusal)
    if (!(this.launchParts.resulted?.(card, session) ?? false))
      return this.stopDeadSession(start, card)
    if (card.contour === 'ladder')
      return this.waitForApproval(start, card)
    if (this.closeProbeByReport(start, card, session) || this.publishAtEddiesWarn(start, card, session))
      return false
    const published = this.publishACommit(start, card, session)
    if (published === true)
      return false
    return this.stopWithoutPullRequest(start, card, session, published === false ? null : published)
  }

  private usageLimitWaitOf(start: RunningStart): string | null {
    const detail = this.bus.events(this.db, { card: start.card_id, types: [CARD_WAITING], keys: [`${USAGE_LIMIT_WAIT_PREFIX}${start.dedupe_key}`], legacy: this.bus.EITHER_JOURNAL })[0]?.data?.detail
    return typeof detail === 'string' ? usageLimitResetIn(detail) : null
  }

  private waitForTheReset(start: RunningStart, card: StartedCard, reset: string): boolean {
    const detail = usageLimitDetail(start.card_id, card.session, reset)
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${USAGE_LIMIT_WAIT_PREFIX}${start.dedupe_key}`, payload: { reason: USAGE_LIMIT, code: USAGE_LIMIT, session: card.session, detail }, legacy: false })
    return false
  }

  private relaunchAfterTheReset(start: RunningStart, card: StartedCard, session: SessionStart, reset: string): boolean {
    if (this.launchParts.clock().getTime() < Date.parse(reset))
      return false
    const exited = `card #${start.card_id} session ${card.session} ended on the account's usage limit, which reset at ${reset}`
    const { continuer } = this.launchParts
    if (continuer === undefined)
      return this.stopContinuation(start, 'continuation-refused', `${exited}; no continuer is wired, so no session continues from it`)
    this.handoffBuilt(start, card, session)
    return this.continueSession(start, card, continuer, exited)
  }

  private handoffBuilt(start: RunningStart, card: StartedCard, session: SessionStart): void {
    if (!(this.launchParts.handedOff?.(session) ?? false))
      this.launchParts.buildHandoff?.(card, session, admittedBodyText(this.bus, this.db, start.card_id))
  }

  private usageLimitResetPending(): string | null {
    const detail = this.bus.events(this.db, { types: [CARD_WAITING], newestFirst: true }).find(wait => wait.dedupe_key.startsWith(USAGE_LIMIT_WAIT_PREFIX))?.data?.detail
    const reset = typeof detail === 'string' ? usageLimitResetIn(detail) : null
    return reset !== null && this.launchParts.clock().getTime() < Date.parse(reset) ? reset : null
  }

  private continueAtContextLine(start: RunningStart, card: StartedCard, session: SessionStart, handedOff: boolean): boolean {
    const exited = `card #${start.card_id} session ${card.session} stopped at the context warn and the bus pushed nothing from it`
    const { continuer } = this.launchParts
    if (continuer === undefined)
      return this.stopContinuation(start, 'continuation-refused', `${exited}; no continuer is wired, so no session continues from it`)
    if (handedOff)
      return this.continueSession(start, card, continuer, exited)
    const reported = this.reportedStopReason(start)
    if (this.continuationsUsed(start) < MAX_RESTARTS)
      this.launchParts.buildHandoff?.(card, session, admittedBodyText(this.bus, this.db, start.card_id))
    return this.continueSession(start, card, continuer, exited, reported)
  }

  private continueAfterOverspend(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    if (this.sessionStopOf(start, session) !== null)
      return this.stopWithoutPullRequest(start, card, session, null)
    const exited = `card #${start.card_id} session ${card.session} was stopped at the Eddies spend limit with its tree saved, and the bus pushed nothing from it`
    const { continuer } = this.launchParts
    if (continuer === undefined)
      return this.stopContinuation(start, 'eddies-stop', `${exited}; no continuer is wired, so no session continues from it`)
    if (this.continuationsUsed(start) < MAX_RESTARTS)
      this.handoffBuilt(start, card, session)
    return this.continueSession(start, card, continuer, exited)
  }

  private sessionStopOf(start: RunningStart, session: SessionStart): SessionStop | null {
    return sessionStopOf(this.askedIn(session).questions, text => pathsOutsideTheBody(this.db, start.card_id, text))
  }

  private askedIn(session: SessionStart): { questions: string[], windowQuestions: WindowQuestion[] } {
    const report = this.launchParts.reportOf?.(session) ?? null
    const windowQuestions = reportedWindowQuestions(report)
    return { questions: [...reportedQuestions(report), ...windowQuestions.map(asked => asked.question)], windowQuestions }
  }

  private reportedStopReason(start: RunningStart): string | null {
    return reportedStopReason(this.launchParts.reportOf?.({ cardId: start.card_id, ts: start.ts }) ?? null)
  }

  private continuationsUsed(start: RunningStart): number {
    return continuationsOf(this.bus, this.db, start.card_id)
  }

  private kindOf(cardId: number): string | null {
    const text = admittedBodyText(this.bus, this.db, cardId)
    const parsed = text === null ? null : parseParkingFile(`${cardId}.md`, text)
    return parsed?.kind === 'parked' ? parsed.parked.task.card.kind : null
  }

  private closeProbeByReport(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    const closing = this.kindOf(start.card_id) === 'probe' ? reportClosingOf(this.launchParts.reportOf?.(session) ?? null) : null
    if (closing === null)
      return false
    const detail = `card #${start.card_id} probe session ${card.session} ended with its report ${closing.report} and no pull request, which a probe does not open`
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_VERIFIED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_VERIFIED}:${start.card_id}:${start.dedupe_key}`, payload: { ...closing, session: card.session, detail }, legacy: false })
    return true
  }

  private publishAtEddiesWarn(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    if (card.contour !== 'cheap' || this.launchParts.publish === undefined || !(this.launchParts.warned?.(card) ?? false))
      return false
    this.launchParts.publish(card, session)
    if (!pullRequestSince(this.bus, this.db, start))
      return stoppedSince(this.bus, this.db, start)
    const detail = `eddies-warn: card #${start.card_id} session ${card.session} ended at the Eddies warning; the shift committed, pushed and opened its pull request from ${card.worktree} before the stop`
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, detail }, legacy: false })
    return true
  }

  private publishACommit(start: RunningStart, card: StartedCard, session: SessionStart): boolean | string {
    if (card.contour !== 'cheap' || this.launchParts.publish === undefined || (this.launchParts.warned?.(card) ?? false) || !(this.launchParts.committed?.(card) ?? false))
      return false
    this.launchParts.publish(card, session)
    if (!pullRequestSince(this.bus, this.db, start))
      return stoppedSince(this.bus, this.db, start) || `the bus ran tree-pr over the commit in ${card.worktree} and it opened no pull request`
    const detail = `card #${start.card_id} session ${card.session} ended with no pull request and a commit in ${card.worktree}; the bus ran tree-pr and it opened the pull request`
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, published: true, detail }, legacy: false })
    return true
  }

  private movedToCheap(start: RunningStart, card: StartedCard): boolean {
    if (card.contour !== 'ladder')
      return false
    return latestAdmission(cardEventReader(this.bus, this.db), start.card_id)?.contour === 'cheap'
  }

  private withdrawFromLadder(start: RunningStart, card: StartedCard): boolean {
    if (this.sessionProcess(card) === 'live')
      this.starters.ladder?.stop(card)
    if (this.sessionProcess(card) !== 'gone')
      return false
    const detail = `${WITHDRAWN_TO_CHEAP}: card #${start.card_id} was moved to cheap; its ladder session ${card.session} at step ${card.step ?? '-'} is withdrawn and the card queues again on the cheap path`
    return this.bus.inTransaction(this.db, () => {
      const ts = this.ts()
      const dedupe = `${WITHDRAWN_TO_CHEAP}:${start.dedupe_key}`
      if (!this.bus.appendEvent(this.db, { ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${dedupe}`, payload: { reason: 'fault', code: WITHDRAWN_TO_CHEAP, detail }, legacy: false }))
        return false
      const task = launchTaskOfCard(this.bus, this.db, start.card_id)
      if (task?.state === this.bus.COMPLETED)
        this.supersedeTheStoppedLaunch(ts, start.card_id, task)
      this.readmit(ts, start.card_id, dedupe)
      return true
    })
  }

  private waitForApproval(start: RunningStart, card: StartedCard): boolean {
    const detail = `card #${start.card_id} ladder step ${card.step ?? '-'} of session ${card.session} ended with a result and no ghost row; its next step waits for the approval of its brief`
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${start.dedupe_key}`, payload: { reason: LADDER_APPROVAL, step: card.step ?? null, session: card.session, detail }, legacy: false })
    return false
  }

  private amendSince(start: RunningStart): BodyAmend | null {
    const bodies = admittedBodies(this.bus, this.db, start.card_id)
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
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${AMENDED_AFTER_START}:${start.dedupe_key}:${amend.amended}`, payload: { reason: AMENDED_AFTER_START, session: card.session, started: amend.started, amended: amend.amended, detail }, legacy: false })
  }

  private continueSession(start: RunningStart, card: StartedCard, continuer: SessionContinuer, exited: string, reported: string | null = this.reportedStopReason(start)): boolean {
    if (waitHeldAtTheExit(this.bus, this.db, this.ts(), this.actor, { cardId: start.card_id, startKey: start.dedupe_key, session: card.session, exited }) || bodyNotFoldedYet(this.bus, this.db, start.card_id) || this.usageLimitResetPending() !== null)
      return false
    if (ownerMovedSince(this.bus, this.db, start.card_id, 'stop', start.id))
      return this.stopContinuation(start, OWNER_STOP_CAUSE, `${exited}; the owner stopped the card, so no session continues from it`)
    const used = this.continuationsUsed(start)
    if (used >= MAX_RESTARTS)
      return this.stopContinuation(start, 'continuation-limit', `${exited}; ${used} of ${MAX_RESTARTS} continuations used (D-104), the card is not continued again`)
    const lane = this.admittedLane(start.card_id) ?? this.bus.currentLane(this.db, start.card_id)
    const claimant: MachineClaimant = { ...this.machineClaimant(start.card_id), continues: true }
    const claim = this.machine.claim(claimant)
    if (claim.kind === 'refused')
      return this.host.waitForASlot(claimant, claim.hold, { startKey: start.dedupe_key, session: card.session, exited })
    const begun = continuedAndRecorded(this.bus, this.db, this.actor, start.dedupe_key, continuer, { cardId: start.card_id, lane }, card)
    if (begun.kind === 'refused') {
      this.machine.release(claimant)
      return this.stopContinuation(start, 'continuation-refused', `${exited}; the continuation was refused: ${begun.denial.detail}`)
    }
    const { input, ...launched } = begun.card
    const next: StartedCard = { ...launched, contour: card.contour }
    this.machine.started(claimant, next)
    const payload = { ...next, continuation: used + 1, from: card.session, ...(reported === null ? {} : { stop_reason: reported }), ...storedInput(this.launchParts.prompts, input) }
    if (!this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_CONTINUED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_CONTINUED}:${start.dedupe_key}`, payload, legacy: false }))
      this.starters[card.contour]?.stop(next)
    return false
  }

  private admittedLane(cardId: number): string | null {
    const lane = latestAdmission(cardEventReader(this.bus, this.db), cardId)?.lane
    return typeof lane === 'string' ? lane : null
  }

  private stopContinuation(start: RunningStart, cause: string, detail: string): boolean {
    return this.faultStop(this.ts(), start, `${CARD_STOPPED}:${cause}:${start.dedupe_key}`, `${cause}: ${detail}`)
  }

  private faultStop(ts: string, start: RunningStart, dedupeKey: string, detail: string, code?: string, alarm = true): boolean {
    const recorded = this.bus.appendEvent(this.db, { ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey, payload: { reason: 'fault', detail, ...(code === undefined ? {} : { code }) }, legacy: false })
    const task = launchTaskOfCard(this.bus, this.db, start.card_id)
    if (!recorded || task === undefined)
      return recorded
    if (task.state === this.bus.COMPLETED)
      this.supersedeTheStoppedLaunch(ts, start.card_id, task)
    if (alarm)
      this.bus.appendEvent(this.db, { ts, type: BOARD_ALARM, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${dedupeKey}`, payload: { task_key: task.task_key, reason: 'fault', detail }, legacy: false })
    return recorded
  }

  private readmit(ts: string, cardId: number, admission: string): void {
    const again = readmission(cardEventReader(this.bus, this.db), ts, this.actor, cardId, admission)
    if (again !== null)
      this.bus.appendEvent(this.db, again)
  }

  private supersedeTheStoppedLaunch(ts: string, cardId: number, task: LaunchTaskRow): void {
    const generation = this.bus.generationOfKey(task.task_key, { queue: 'launch', cardId })
    const event: BusEvent = { ts, type: TASK_SUPERSEDED, actor: this.actor, cardId, pr: null, head: null, dedupeKey: `${TASK_SUPERSEDED}:${task.task_key}:after-${task.event_id}`, payload: { task_key: task.task_key, queue: 'launch', ...(generation === undefined ? {} : { generation }) }, legacy: false }
    this.bus.appendTask(this.db, event)
  }

  private gateIn(session: SessionStart): string {
    return sessionWrittenPart(this.launchParts.reportOf?.(session) ?? '')
  }

  private redsAreOutside(start: RunningStart, session: SessionStart, question: string): boolean {
    return this.bus.timeoutUnderLoadOutside(question, paths => pathsOutsideTheBody(this.db, start.card_id, paths.join('\n')), this.gateIn(session))
  }

  private endedOnRedsOutside(start: RunningStart, card: StartedCard, session: SessionStart): boolean {
    const reason = this.reportedStopReason(start)
    const said = [...this.askedIn(session).questions, ...(reason === null ? [] : [reason])]
    return this.redsAreOutside(start, session, '') && said.every(each => this.redsAreOutside(start, session, each)) && (this.launchParts.greenGate?.(card, session) ?? null) !== null
  }

  private reportBesideTheGateReds(session: SessionStart): string | null {
    const isAGateRed = (line: string): boolean => this.bus.timeoutUnderLoadOutside('', paths => paths, line)
    return this.launchParts.reportOf?.(session)?.split('\n').filter(line => !isAGateRed(line)).join('\n') ?? null
  }

  private stopWithoutPullRequest(start: RunningStart, card: StartedCard, session: SessionStart, refusal: string | null): boolean {
    const { questions, windowQuestions } = this.askedIn(session)
    if ((questions.length > 0 || refusal === null) && this.endedOnRedsOutside(start, card, session))
      return this.retryUnderLoad(start, card, session, questions, this.gateIn(session))
    if (questions.length > 0)
      return this.launchParts.continuer !== undefined && this.continuationsUsed(start) < MAX_RESTARTS && lacksItsPackages(card.worktree) ? this.continueSession(start, card, this.launchParts.continuer, `card #${start.card_id} session ${card.session} asked a question from ${card.worktree}, whose lockfile names packages the tree lacks; the bus prepares the tree for the next session`) : this.widenOrStop(start, card, session, { questions, windowQuestions }, refusal)
    const ended = noPullRequestDetail(start.card_id, card.session, this.launchParts.endedWith?.(session) ?? null)
    const detail = refusal === null ? ended : `${ended}; ${refusal}`
    return this.bus.inTransaction(this.db, () => this.faultStop(this.ts(), start, `${this.bus.LAUNCH_STOP_WITH_NO_PULL_REQUEST}${start.dedupe_key}`, detail))
  }

  private widenOrStop(start: RunningStart, card: StartedCard, session: SessionStart, asked: { questions: readonly string[], windowQuestions: readonly WindowQuestion[] }, refusal: string | null): boolean {
    const ruled = ruledOnTheAsked(this.bus, this.db, start.card_id, card.worktree, splitByRepository(card.worktree, pathsOutsideTheBody(this.db, start.card_id, asked.questions.join('\n'))))
    const { widened, outside, dropped, admission } = ruled
    const { continuer } = this.launchParts
    const left = { questions: asked.questions.filter(each => stillAsks(each, ruled)), windowQuestions: asked.windowQuestions.filter(each => stillAsks(each.question, ruled)) }
    const freeOnly = outside.length === 0 && left.questions.length === 0
    if (!freeOnly || continuer === undefined || card.contour !== 'cheap')
      return this.stopOnQuestions(start, card, left.questions.length === 0 ? asked : left, { widen: freeOnly ? widened : outside, dropped }, refusal, this.reportedStopReason(start))
    this.bus.appendEvent(this.db, { ts: this.ts(), type: SCOPE_WIDENED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${SCOPE_WIDENED}:question:${start.dedupe_key}`, payload: { paths: widened, admission, detail: CONCEPT_WIDENING_REASON }, legacy: false })
    this.handoffBuilt(start, card, session)
    return this.continueSession(start, card, continuer, `card #${start.card_id} session ${card.session} asked only about ${widened.join(', ')}, ${CONCEPT_WIDENING_REASON}`)
  }

  private retryUnderLoad(start: RunningStart, card: StartedCard, session: SessionStart, questions: readonly string[], gate: string): boolean {
    const detail = this.bus.machineOverloadedLine(start.card_id, questions.join('; '), gate)
    this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${this.bus.MACHINE_OVERLOADED}:${start.dedupe_key}`, payload: { reason: this.bus.MACHINE_OVERLOADED, code: this.bus.MACHINE_OVERLOADED, session: card.session, detail }, legacy: false })
    if (card.contour === 'cheap' && this.launchParts.publish !== undefined) {
      this.launchParts.publish(card, session)
      if (pullRequestSince(this.bus, this.db, start)) {
        this.bus.appendEvent(this.db, { ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, published: true, detail: `${detail}; the bus ran tree-pr and it opened the pull request` }, legacy: false })
        return false
      }
      if (stoppedSince(this.bus, this.db, start))
        return false
    }
    const { continuer } = this.launchParts
    if (continuer === undefined)
      return stopsWithCode(this.bus, this.db, start.card_id, PREPUSH_TIMEOUT) < SESSION_DEATH_CAP ? this.relaunchOnItsTree(start, card, detail) : this.stopContinuation(start, 'continuation-refused', `${detail}; no continuer is wired, so the session is not retried`)
    return this.continueSession(start, card, continuer, detail)
  }

  private relaunchOnItsTree(start: RunningStart, card: StartedCard, why: string): boolean {
    const detail = `${PREPUSH_TIMEOUT}: card #${start.card_id} session ${card.session} ended with every red outside the change (D-441(2)), and the bus opened no pull request from its tree; its launch task is queued again on ${card.worktree} as it stands, relaunch ${stopsWithCode(this.bus, this.db, start.card_id, PREPUSH_TIMEOUT) + 1} of ${SESSION_DEATH_CAP}: ${why}`
    const admission = `${PREPUSH_TIMEOUT}:${start.dedupe_key}`
    return this.bus.inTransaction(this.db, () => {
      const ts = this.ts()
      const stopped = this.faultStop(ts, start, `${CARD_STOPPED}:${admission}`, detail, PREPUSH_TIMEOUT, false)
      if (stopped)
        this.readmit(ts, start.card_id, admission)
      return stopped
    })
  }

  private openQuestionWaits(ts: string, start: RunningStart, card: StartedCard, { questions, windowQuestions }: { questions: readonly string[], windowQuestions: readonly WindowQuestion[] }): void {
    const asks = `card #${start.card_id} session ${card.session} asks`
    for (const question of questions.filter(each => !windowQuestions.some(asked => asked.question === each)))
      this.bus.ownerWait(this.db, ts, this.actor, { need: 'decision', text: `${asks}: ${question}`, command: cardDecisionCommand(start.card_id), card: start.card_id, lift: { on: ['decision', 'amend'] } })
    for (const { question, decision } of windowQuestions)
      this.bus.ownerWait(this.db, ts, this.actor, { need: 'decision', text: `${asks} the window, under ${decision}: ${question}`, command: cardDecisionCommand(start.card_id), card: start.card_id, decision, lift: { on: ['decision', 'amend'] } })
  }

  private stopOnQuestions(start: RunningStart, card: StartedCard, asked: { questions: readonly string[], windowQuestions: readonly WindowQuestion[] }, paths: AskedPaths, refusal: string | null, reported: string | null): boolean {
    const { questions, windowQuestions } = asked
    const { widen, dropped } = paths
    const ended = `card #${start.card_id} session ${card.session} ended with no pull request`
    const asks = widen.length === 0 ? `${ended} and asks: ${questions.join('; ')}` : `${ended} and asks to widen its touches to ${widen.join(', ')}: ${questions.join('; ')}`
    const named = dropped.length === 0 ? asks : `${asks}; ${NOT_A_REPOSITORY_PATH}: ${dropped.join(', ')}`
    const detail = refusal === null ? named : `${named}; ${refusal}`
    const toTheOwner = questions.filter(each => !windowQuestions.some(window => window.question === each)).join('; ')
    const owners = ownerDecisionAsked(toTheOwner, widen.filter(file => toTheOwner.includes(file)), file => riskOf(file).level === 'R1') !== null
    return this.bus.inTransaction(this.db, () => {
      const ts = this.ts()
      const recorded = this.bus.appendEvent(this.db, { ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${this.bus.LAUNCH_STOP_WITH_NO_PULL_REQUEST}${start.dedupe_key}`, payload: { reason: owners ? QUESTION_OWNER : QUESTION_AGENT, code: widen.length === 0 ? OPEN_QUESTION : OUTSIDE_TOUCHES, blocker: questions.join('; '), paths: [...widen], detail, widen: [...widen], ...(dropped.length === 0 ? {} : { dropped: [...dropped] }), ...(reported === null ? {} : { stop_reason: reported }), ...(windowQuestions.length === 0 ? {} : { window: [...windowQuestions] }) }, legacy: false })
      const task = launchTaskOfCard(this.bus, this.db, start.card_id)
      if (recorded && task?.state === this.bus.COMPLETED)
        this.supersedeTheStoppedLaunch(ts, start.card_id, task)
      if (recorded && (owners || widen.length === 0))
        this.openQuestionWaits(ts, start, card, asked)
      return recorded
    })
  }

  private stopGitDenied(start: RunningStart, card: StartedCard, refusal: string): boolean {
    const detail = `${GIT_DENIED}: card #${start.card_id} session ${card.session} ended with no pull request because git refused it in ${card.worktree}: ${refusal}; the card is not queued again until the refusal is lifted`
    return this.bus.inTransaction(this.db, () => {
      const ts = this.ts()
      const recorded = this.bus.appendEvent(this.db, { ts, type: CARD_STOPPED, actor: this.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${GIT_DENIED}:${start.dedupe_key}`, payload: { reason: GIT_DENIED, code: GIT_DENIED, blocker: refusal, detail }, legacy: false })
      const task = launchTaskOfCard(this.bus, this.db, start.card_id)
      if (recorded && task?.state === this.bus.COMPLETED)
        this.supersedeTheStoppedLaunch(ts, start.card_id, task)
      return recorded
    })
  }

  private stopDeadSession(start: RunningStart, card: StartedCard): boolean {
    const deaths = this.bus.events(this.db, { card: start.card_id, types: [CARD_STOPPED] }).filter(stop => stop.dedupe_key.startsWith(SESSION_DEATH_KEY)).length + 1
    const final = deaths >= SESSION_DEATH_CAP
    const ended = `session-end: card #${start.card_id} session ${card.session} ended with no pull request, commit or handoff`
    const detail = final ? `${ended}; session death ${deaths} of ${SESSION_DEATH_CAP} (D-104), the card is not queued again` : ended
    const ts = this.ts()
    const recorded = this.faultStop(ts, start, `${CARD_STOPPED}:session-end:${start.dedupe_key}`, detail)
    if (recorded && !final)
      this.readmit(ts, start.card_id, `session-end:${start.dedupe_key}`)
    return recorded
  }

  executes(): boolean { return this.launchParts.mode === 'live' }
  leaseOrder(): ReturnType<typeof launchLeaseOrder> { return launchLeaseOrder(this.bus, this.db) }
  nextCard(ending: StartedCard, cardId: number): NextCardDecision { return nextCardDecision({ ending: cardId, lives: cardLives(this.bus, this.db), queued: startableCards(this.bus, this.db, undefined, undefined, undefined, this.lanes, this.machine), order: startOrder, atContextLine: this.launchParts.atContextLine?.(ending) ?? false, narrow: withoutDerived }) }

  candidates(): QueuedLaunch[] {
    if (!this.executes())
      return launchTasks(this.bus, this.db)
    if (this.host.held() !== null)
      return []
    const ts = this.ts()
    layLanes(this.bus, this.db, this.lanes(), ts, this.actor)
    return launchTasks(this.bus, this.db, laneOverlapRecorder(this.bus, this.db, ts, this.actor), this.host.launchHost(this.lanes))
  }

  derivedCandidates(): QueuedLaunch[] {
    if (!this.executes())
      return launchTasks(this.bus, this.db)
    return this.host.blocks() ? [] : launchTasks(this.bus, this.db, undefined, this.host.launchHost(this.lanes))
  }

  handle(held: BusLease): LaunchStep {
    const lease = launchLeaseOf(held)
    if (bodyNotFoldedYet(this.bus, this.db, lease.cardId))
      return this.self.waitOn(lease, BODY_NOT_FOLDED, new Date(this.launchParts.clock().getTime() + TICK_MS).toISOString())
    const ownerSaid = ownerMovedSince(this.bus, this.db, lease.cardId, 'launch')
    if (!ownerSaid && cardHoldOn(holdsOfTheLaunch(this.bus, this.db), lease.cardId) !== null)
      return this.self.waitOn(lease, CARD_HELD, new Date(this.launchParts.clock().getTime() + HOLD_RECHECK_MS).toISOString())
    const stop = ownerSaid ? null : heldSessionStop(this.bus, this.db, lease.cardId)
    if (stop !== null) {
      console.log(`${LAUNCH_LOG_PREFIX}${lease.taskKey}: ${heldStopLine(lease.cardId, stop)}`)
      return this.self.waitOn(lease, stop.code, new Date(this.launchParts.clock().getTime() + HOLD_RECHECK_MS).toISOString())
    }
    const usageReset = ownerSaid ? null : this.usageLimitResetPending()
    if (usageReset !== null)
      return this.self.waitOn(lease, USAGE_LIMIT, usageReset)
    const hostWait = this.host.waitLine()
    if (hostWait !== null)
      return this.self.waitOn(lease, hostWait, new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    if (!ownerSaid)
      this.stopOverdue()
    const hold = ownerSaid ? null : startHold(this.bus, this.db, lease.cardId, this.lanes(), this.machine, this.launchParts.clock().getTime())
    if (hold !== null)
      return this.self.waitOn(lease, holdReason(hold), new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    const claimant = this.machineClaimant(lease.cardId)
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
