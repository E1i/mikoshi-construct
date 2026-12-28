import type { DatabaseSync } from 'node:sqlite'
import type { OpenSessionBeats, SessionBeatBus, SessionBeatPort, SessionBeatRepository } from '../../core/repositories/session-beat-repository.js'
import type { SupervisorPort, SupervisorRepository } from '../../core/repositories/supervisor-repository.js'
import type { OpenWorkers, WorkerBus, WorkerPort, WorkerRepository } from '../../core/repositories/worker-repository.js'
import type { HeldLease } from '../../supervisor/heartbeat.js'
import type { ReviewBgBus } from '../../supervisor/review-bg-process.js'
import type { SupervisorProcessBus } from '../../supervisor/supervisor-process.js'
import type { SupervisorWatch } from '../../supervisor/worker-keeper.js'
import type { SupervisorProcessBusOnFakeStore } from './fake/supervisor.js'
import { sessionBeatRepositoryOf, sessionBeatsAt } from '../../core/repositories/session-beat-repository.js'
import { supervisorOpenersOf, supervisorRepositoryOf, withOpened } from '../../core/repositories/supervisor-repository.js'
import { workerRepositoryOf, workersAt } from '../../core/repositories/worker-repository.js'
import { OsProcessTable } from '../../ports/process-table.js'
import * as lease from '../../supervisor/executor-lease.js'
import * as handover from '../../supervisor/generation-handover.js'
import * as heartbeat from '../../supervisor/heartbeat.js'
import * as judge from '../../supervisor/liveness-judge.js'
import * as recorded from '../../supervisor/recorded-worker.js'
import * as review from '../../supervisor/review-bg-process.js'
import * as signals from '../../supervisor/signal-sent.js'
import * as supervising from '../../supervisor/supervisor-process.js'
import * as subagentTick from '../../supervisor/window-subagent-tick.js'
import * as keeper from '../../supervisor/worker-keeper.js'
import { recordWindowSubagent } from './bound-window.js'
import { inForceDecisions } from './decisions-on.js'

export type BeatsBus = Pick<SessionBeatPort, 'lastPer' | 'BY_CARD' | 'processBeats'>

type BeatPart = Partial<SessionBeatPort>
type WorkerPart = Partial<WorkerPort>
type SupervisorPart = Partial<SupervisorPort>
type SupervisorBusParts = Parameters<typeof supervisorOpenersOf>[0]

export const supervisorOn = (bus: SupervisorPart, db: DatabaseSync): SupervisorRepository => supervisorRepositoryOf(db, bus as SupervisorPort)
export const beatsOn = (bus: BeatPart, db: DatabaseSync): SessionBeatRepository => sessionBeatRepositoryOf(db, bus as SessionBeatPort)
export const workersOn = (bus: WorkerPart, db: DatabaseSync): WorkerRepository => workerRepositoryOf(db, bus as WorkerPort)

function withBeats<Args extends unknown[], Answer>(call: (beats: SessionBeatRepository, ...args: Args) => Answer): (bus: BeatPart, db: DatabaseSync, ...args: Args) => Answer {
  return (bus, db, ...args) => call(beatsOn(bus, db), ...args)
}

function withWorkers<Args extends unknown[], Answer>(call: (workers: WorkerRepository, ...args: Args) => Answer): (bus: WorkerPart, db: DatabaseSync, ...args: Args) => Answer {
  return (bus, db, ...args) => call(workersOn(bus, db), ...args)
}

function withSupervisor<Args extends unknown[], Answer>(call: (supervisor: SupervisorRepository, ...args: Args) => Answer): (bus: SupervisorPart, db: DatabaseSync, ...args: Args) => Answer {
  return (bus, db, ...args) => call(supervisorOn(bus, db), ...args)
}

function openingBeats<Args extends unknown[], Answer>(call: (open: OpenSessionBeats, ...args: Args) => Answer): (bus: Partial<SessionBeatBus>, ...args: Args) => Answer {
  return (bus, ...args) => call(sessionBeatsAt(bus as SessionBeatBus), ...args)
}

function openingWorkers<Args extends unknown[], Answer>(call: (open: OpenWorkers, ...args: Args) => Answer): (bus: Partial<WorkerBus>, ...args: Args) => Answer {
  return (bus, ...args) => call(workersAt(bus as WorkerBus), ...args)
}

interface BeatingBus {
  openBus: SessionBeatBus['openBus']
  heartbeats: BeatPart
}

function openingHeartbeats<Args extends unknown[], Answer>(call: (open: OpenSessionBeats, ...args: Args) => Answer): (bus: BeatingBus, ...args: Args) => Answer {
  return ({ openBus, heartbeats }, ...args) => call(sessionBeatsAt({ ...heartbeats, openBus } as SessionBeatBus), ...args)
}

export const lastHeartbeatOn = withBeats((beats, card: number) => beats.lastHeartbeat(card))
export const lastProcessBeatsOn = withBeats(beats => beats.lastProcessBeats())
export const recordProcessHeartbeatOn = withBeats(heartbeat.recordProcessHeartbeatOn)
export const recordHeartbeatOn = withBeats(heartbeat.recordHeartbeatOn)
export const stillSilent = withBeats(heartbeat.stillSilent)
export const beatsOfLeaseOn = withBeats((beats, held: HeldLease) => heartbeat.beatsOfLeaseOn(beats.events, held))
export const recordJudged = withBeats(judge.recordJudged)
export const recordSignalSent = withBeats(signals.recordSignalSent)
export const busSessionPulseOn = openingBeats(heartbeat.busSessionPulseOn)
export const runHeartbeatOn = openingBeats(heartbeat.runHeartbeatOn)
export const processBeatsOn = openingHeartbeats(recorded.processBeatsOn)
export const recordedWorker = openingHeartbeats(recorded.recordedWorker)

export const recordWorkerDown = withWorkers(keeper.recordWorkerDown)
export const expectedRunning = withWorkers(judge.expectedRunning)
export const freeLeasesOf = withWorkers(lease.freeLeasesOf)
export const generationsEnded = withWorkers(handover.generationsEnded)
export const overdueInlineWorkers = withWorkers(handover.overdueInlineWorkers)
export const supersededProcesses = withWorkers(handover.supersededProcesses)
export const recordedWorkers = withWorkers(workers => workers.recordedWorkers())
export const childrenNotEnded = withWorkers(workers => workers.childrenNotEnded())
export const recordSpawned = openingWorkers(recorded.recordSpawned)
export const recordingStart = openingWorkers(recorded.recordingStart)
export const identifiedOnBus = openingWorkers(recorded.identifiedOnBus)

export function identifiedProcesses(bus: WorkerPart, table: Parameters<typeof recorded.identifiedProcesses>[1], db: DatabaseSync, adoption?: recorded.Adoption): ReturnType<typeof recorded.identifiedProcesses> {
  return recorded.identifiedProcesses(workersOn(bus, db), table, adoption)
}

export function signalLog(bus: WorkerPart & BeatPart, db: DatabaseSync, why: string, clock: () => Date): signals.SignalSent {
  return signals.signalLog(workersOn(bus, db), beatsOn(bus, db), why, clock)
}

export function restartSilentSupervisor(bus: { appendEvent: SessionBeatPort['appendEvent'], heartbeats: BeatPart }, { db, ...watch }: SupervisorWatch & { db: DatabaseSync }): Promise<string[]> {
  return keeper.restartSilentSupervisor(beatsOn({ ...bus.heartbeats, appendEvent: bus.appendEvent }, db), watch)
}

type JudgeRest = ConstructorParameters<typeof judge.LivenessJudge> extends [unknown, unknown, ...infer Args] ? Args : never

export class LivenessJudge extends judge.LivenessJudge {
  constructor(bus: WorkerPart & { heartbeats: BeatPart }, db: DatabaseSync, ...rest: JudgeRest) {
    super(workersOn(bus, db), beatsOn(bus.heartbeats, db), ...rest)
  }
}

export class WindowSubagentTick extends subagentTick.WindowSubagentTick {
  constructor(appendEvent: SessionBeatPort['appendEvent'], db: DatabaseSync, root: string, now: () => number, prefix: string) {
    super((subagent, at) => recordWindowSubagent(appendEvent, db, subagent, at, root), root, now, prefix)
  }
}

export const recordRestarted = withSupervisor((supervisor, ts: string, sha: string) => supervisor.recordStart(ts, sha))
export const recordRestartMissedOn = withSupervisor(supervising.recordRestartMissedOn)
export const startingBaselineOn = withSupervisor(supervising.startingBaselineOn)
export const lastMainAdvanceOn = withSupervisor(supervisor => supervisor.lastMainAdvance())
export const mainAdvancedSinceOn = withSupervisor((supervisor, afterId: number) => supervisor.mainAdvancedSince(afterId))
export const keeperHeldOn = withSupervisor(supervising.keeperHeldOn)

type Listing = Parameters<typeof supervising.withoutRetiringOn>
type Starting = Parameters<typeof supervising.recordStartedOn>
type Draining = Parameters<typeof supervising.busDrainOn>
type StartRest = Parameters<typeof supervising.startBusOn> extends [unknown, ...infer Args] ? Args : never

export function withoutRetiringOn(bus: SupervisorPart, processes: Listing[1], db: DatabaseSync, holding?: Listing[2]): ReturnType<typeof supervising.withoutRetiringOn> {
  return supervising.withoutRetiringOn(supervisorOn(bus, db), processes, holding)
}

export function recordStartedOn(bus: { supervisor: SupervisorPart }, db: DatabaseSync, ts: string, code: Starting[2], log: Starting[3]): void {
  supervising.recordStartedOn(supervisorOn(bus.supervisor, db), ts, code, log)
}

export function busDrainOn(bus: { supervisor: SupervisorPart & WorkerPart, cards: SupervisorProcessBus['cards'] }, db: DatabaseSync, ts: Draining[1], startOf?: Draining[2]): supervising.Drain {
  return supervising.busDrainOn({ supervisor: supervisorOn(bus.supervisor, db), workers: workersOn(bus.supervisor, db), cards: bus.cards }, ts, startOf)
}

function processBusOn({ supervisor, ...parts }: SupervisorProcessBusOnFakeStore): SupervisorProcessBus {
  const { openBus, defaultBusPath } = supervisor
  return {
    ...parts,
    ...supervisorOpenersOf(supervisor as unknown as SupervisorBusParts),
    busPath: defaultBusPath,
    table: new OsProcessTable(),
    now: Date.now,
    decisionsInForce: () => withOpened(openBus, defaultBusPath(), inForceDecisions),
  }
}

export function superviseUntilReplacedOn(bus: SupervisorProcessBusOnFakeStore, parts: supervising.SupervisingParts): Promise<void> {
  return supervising.superviseUntilReplacedOn(processBusOn(bus), parts)
}

export function startBusOn(bus: SupervisorProcessBusOnFakeStore, ...rest: StartRest): ReturnType<typeof supervising.startBusOn> {
  return supervising.startBusOn(processBusOn(bus), ...rest)
}

export function reviewBgBusOf(supervisor: { reviewProcess: string }, holders: WorkerBus & { heartbeats: SessionBeatBus }, instanceFile: string, markers: readonly string[], shadowProblems: SupervisorPort['shadowProblems']): ReviewBgBus {
  return review.reviewBgBusOf(supervisorOpenersOf({ ...holders, shadowProblems } as unknown as SupervisorBusParts), supervisor.reviewProcess, instanceFile, markers)
}

type HandoverRest = ConstructorParameters<typeof handover.GenerationHandover> extends [unknown, ...infer Args] ? Args : never

export class GenerationHandover extends handover.GenerationHandover {
  constructor(bus: WorkerPart, db: DatabaseSync, ...rest: HandoverRest) {
    super(workersOn(bus, db), ...rest)
  }
}
