import type { DatabaseSync } from 'node:sqlite'
import type { OpenSessionBeats, SessionBeatBus, SessionBeatPort, SessionBeatRepository } from '../../core/repositories/session-beat-repository.js'
import type { OpenWorkers, WorkerBus, WorkerPort, WorkerRepository } from '../../core/repositories/worker-repository.js'
import type { HeldLease } from '../../supervisor/heartbeat.js'
import type { SupervisorWatch } from '../../supervisor/worker-keeper.js'
import type { AppendToTheBus } from '../../window/window-subagents.js'
import { sessionBeatRepositoryOf, sessionBeatsAt } from '../../core/repositories/session-beat-repository.js'
import { workerRepositoryOf, workersAt } from '../../core/repositories/worker-repository.js'
import * as lease from '../../supervisor/executor-lease.js'
import * as handover from '../../supervisor/generation-handover.js'
import * as heartbeat from '../../supervisor/heartbeat.js'
import * as judge from '../../supervisor/liveness-judge.js'
import * as recorded from '../../supervisor/recorded-worker.js'
import * as signals from '../../supervisor/signal-sent.js'
import * as subagentTick from '../../supervisor/window-subagent-tick.js'
import * as keeper from '../../supervisor/worker-keeper.js'
import { recordWindowSubagent } from '../../window/window-subagents.js'

export type BeatsBus = Pick<SessionBeatPort, 'lastPer' | 'BY_CARD' | 'processBeats'>

type BeatPart = Partial<SessionBeatPort>
type WorkerPart = Partial<WorkerPort>

export const beatsOn = (bus: BeatPart, db: DatabaseSync): SessionBeatRepository => sessionBeatRepositoryOf(db, bus as SessionBeatPort)
export const workersOn = (bus: WorkerPart, db: DatabaseSync): WorkerRepository => workerRepositoryOf(db, bus as WorkerPort)

function withBeats<Args extends unknown[], Answer>(call: (beats: SessionBeatRepository, ...args: Args) => Answer): (bus: BeatPart, db: DatabaseSync, ...args: Args) => Answer {
  return (bus, db, ...args) => call(beatsOn(bus, db), ...args)
}

function withWorkers<Args extends unknown[], Answer>(call: (workers: WorkerRepository, ...args: Args) => Answer): (bus: WorkerPart, db: DatabaseSync, ...args: Args) => Answer {
  return (bus, db, ...args) => call(workersOn(bus, db), ...args)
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
export const recordRestarted = withWorkers(handover.recordRestarted)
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

export function signalLog(bus: WorkerPart & BeatPart, db: DatabaseSync, why: string, clock?: () => Date): signals.SignalSent {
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
  constructor(appendEvent: AppendToTheBus, db: DatabaseSync, root: string, now: () => number, prefix: string) {
    super((subagent, at) => recordWindowSubagent(appendEvent, db, subagent, at, root), root, now, prefix)
  }
}

type HandoverRest = ConstructorParameters<typeof handover.GenerationHandover> extends [unknown, ...infer Args] ? Args : never

export class GenerationHandover extends handover.GenerationHandover {
  constructor(bus: WorkerPart, db: DatabaseSync, ...rest: HandoverRest) {
    super(workersOn(bus, db), ...rest)
  }
}
