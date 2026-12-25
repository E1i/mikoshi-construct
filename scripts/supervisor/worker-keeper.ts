import type { DatabaseSync } from 'node:sqlite'
import type { BusLeaseHolders } from '../core/bus-contract.js'
import type { BgResult, DetachedLaunch, ProcessList, RunningProcess } from './bg.js'
import type { BeatsBus } from './heartbeat.js'
import type { SignalSent } from './signal-sent.js'
import { statSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { CHECK_MS } from '../core/cadence.js'
import { PROCESS_JUDGED, WORKER_DOWN } from '../core/events.js'
import { FACTORY_RUNTIME } from '../core/factory-paths.js'
import { formerEntryOf, launchName, PREFIX, runningInstance } from './bg.js'
import { REDUCE_IN_PROCESS } from './bus-heal.js'
import { lastProcessBeatsOn } from './heartbeat.js'
import { processName, recordSupervisorSilent, SUPERVISOR_PROCESS, SUPERVISOR_SILENT_MS } from './liveness-judge.js'
import { NOTHING_RECORDED, recordedThenSent, signal, stopSending } from './signal-sent.js'

export type KeeperBus = Pick<BusLeaseHolders, 'appendEvent'>

export type SupervisorWatchBus = KeeperBus & Pick<BusLeaseHolders, 'openBus' | 'defaultBusPath'> & { heartbeats: BeatsBus }

export const SUPERVISE_FLAG = '--supervise'
export const SUPERVISOR_INSTANCE_FILE = 'bus-bg.pid'

export const SUPERVISOR_LAUNCH: DetachedLaunch = {
  prefix: PREFIX,
  script: 'bus:bg',
  args: [SUPERVISE_FLAG],
  markers: [`${FACTORY_RUNTIME.busSupervisor} ${SUPERVISE_FLAG}`, `${formerEntryOf(FACTORY_RUNTIME.busSupervisor)} ${SUPERVISE_FLAG}`, `--silent bus:bg ${SUPERVISE_FLAG}`],
  instanceFile: SUPERVISOR_INSTANCE_FILE,
  startLock: 'bus-bg-supervise.lock',
  log: 'supervisor.log',
}

export const KEEP_BASE_MS = CHECK_MS
export const KEEP_MAX_MS = 10 * 60_000
export const FAILURES_REPORTED = 3

export async function stopInstance(running: RunningProcess, processes: ProcessList, pause: (ms: number) => Promise<unknown> = sleep, recorded: SignalSent = NOTHING_RECORDED): Promise<void> {
  await stopSending(running, processes, pause, recordedThenSent(recorded, signal))
}

export function startedOrTechnical(start: (launch: DetachedLaunch) => BgResult, launch: DetachedLaunch): BgResult {
  try {
    return start(launch)
  }
  catch (error) {
    return { stdout: [], stderr: [`${PREFIX}${launchName(launch)} did not start, a technical failure: ${error instanceof Error ? error.message : String(error)}`], exitCode: 1 }
  }
}

export function causeOf(started: BgResult): string {
  return started.stderr.map(line => line.trim()).join(' ') || `exit ${started.exitCode} with nothing on stderr`
}

export interface WorkerDown {
  worker: string
  failures: number
  cause: string
  nextAttemptAt: number
}

export function recordWorkerDown(bus: KeeperBus, db: DatabaseSync, ts: string, down: WorkerDown): void {
  bus.appendEvent(db, { ts, type: WORKER_DOWN, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: `${WORKER_DOWN}:${down.worker}:${ts}`, payload: { worker: down.worker, failures: down.failures, cause: down.cause, next_attempt_at: new Date(down.nextAttemptAt).toISOString() }, legacy: false })
}

export interface KeeperParts {
  wanted: () => DetachedLaunch[]
  start: (launch: DetachedLaunch) => BgResult
  processes: ProcessList
  reduce: () => string[]
  journal: (entry: Record<string, unknown>) => void
  down?: (down: WorkerDown) => void
  held?: (launch: DetachedLaunch) => boolean
  now: () => number
}

interface Streak {
  causes: string[]
  retryAt: number
  awaitingSight: boolean
  refused: boolean
}

const EXITED_AFTER_START = 'exited after start'

export function backoffMs(failures: number): number {
  return Math.min(KEEP_BASE_MS * 2 ** (failures - 1), KEEP_MAX_MS)
}

function refusedByPreflight(launch: DetachedLaunch, started: BgResult): boolean {
  return launch.preflight !== undefined && started.stderr[0] === `${launch.prefix}refused to start ${launch.script}:`
}

export class WorkerKeeper {
  private readonly streaks = new Map<string, Streak>()

  constructor(private readonly parts: KeeperParts) {}

  step(): string[] {
    try {
      const processes = this.parts.processes()
      const wanted = this.parts.wanted()
      const wantedNames = new Set(wanted.map(launchName))
      for (const name of this.streaks.keys()) {
        if (!wantedNames.has(name))
          this.streaks.delete(name)
      }
      return wanted.flatMap(launch => runningInstance(processes, launch.markers) === undefined && this.parts.held?.(launch) !== true ? this.revive(launch) : this.seenRunning(launchName(launch)))
    }
    catch (error) {
      return [`${PREFIX}keeping the workers alive failed: ${error instanceof Error ? error.message : String(error)}; retried on the next tick`]
    }
  }

  private seenRunning(name: string): string[] {
    const streak = this.streaks.get(name)
    if (streak?.refused === true && streak.awaitingSight)
      this.streaks.set(name, { ...streak, retryAt: this.parts.now(), awaitingSight: false })
    else
      this.streaks.delete(name)
    return []
  }

  private revive(launch: DetachedLaunch): string[] {
    const name = launchName(launch)
    const streak = this.streaks.get(name)
    if (streak?.awaitingSight === true)
      return this.failed(name, streak, EXITED_AFTER_START, streak.refused)
    if (streak !== undefined && this.parts.now() < streak.retryAt)
      return []
    const lines = [`${PREFIX}${name} is switched on and not running; starting it`]
    let started = startedOrTechnical(this.parts.start, launch)
    const refusal = started.exitCode !== 0 && refusedByPreflight(launch, started) ? causeOf(started) : null
    if (refusal !== null) {
      lines.push(...started.stderr, `${PREFIX}${name} was refused by the projection preflight; running ${REDUCE_IN_PROCESS} once and starting it again`, ...this.parts.reduce())
      started = startedOrTechnical(this.parts.start, launch)
    }
    lines.push(...started.stdout, ...started.stderr)
    const up = started.exitCode === 0 || started.alreadyRunning !== undefined
    if (!up)
      return [...lines, ...this.failed(name, streak, causeOf(started), refusal !== null)]
    if (refusal !== null)
      return [...lines, ...this.counted(name, { causes: [...streak?.causes ?? [], refusal], retryAt: this.parts.now(), awaitingSight: true, refused: true })]
    if (started.alreadyRunning !== undefined)
      this.streaks.delete(name)
    else
      this.streaks.set(name, { causes: streak?.causes ?? [], retryAt: this.parts.now(), awaitingSight: true, refused: false })
    return lines
  }

  private failed(name: string, streak: Streak | undefined, cause: string, refused: boolean): string[] {
    const causes = [...streak?.causes ?? [], cause]
    const wait = backoffMs(causes.length)
    const retryAt = this.parts.now() + wait
    return [
      `${PREFIX}${name} failed to start ${causes.length} time(s) in a row; the next attempt in ${Math.round(wait / 1000)}s`,
      ...this.counted(name, { causes, retryAt, awaitingSight: false, refused }),
      ...causes.length > 1 ? this.downPastBackoff({ worker: name, failures: causes.length, cause, nextAttemptAt: retryAt }) : [],
    ]
  }

  private downPastBackoff(down: WorkerDown): string[] {
    try {
      this.parts.down?.(down)
      return []
    }
    catch (error) {
      return [`${PREFIX}recording ${WORKER_DOWN} for ${down.worker} failed: ${error instanceof Error ? error.message : String(error)}; written again on its next failed attempt`]
    }
  }

  private counted(name: string, streak: Streak): string[] {
    this.streaks.set(name, streak)
    const { causes } = streak
    if (causes.length !== FAILURES_REPORTED)
      return []
    this.parts.journal({ ts: new Date(this.parts.now()).toISOString(), event: 'worker.down', worker: name, failures: causes.slice(-FAILURES_REPORTED) })
    return [`${PREFIX}${name} failed ${FAILURES_REPORTED} starts in a row and needs the owner: ${causes.slice(-FAILURES_REPORTED).map((failure, index) => `${index + 1}) ${failure}`).join('; ')}; the supervisor keeps backing off and retrying`]
  }
}

export interface SwitchControl {
  processes: ProcessList
  start: (launch: DetachedLaunch) => BgResult
  stop: (running: RunningProcess, launch: DetachedLaunch) => Promise<void>
}

export async function restartSilent(name: string, wanted: readonly DetachedLaunch[], control: SwitchControl): Promise<string[]> {
  const launch = wanted.find(each => processName(each) === name)
  if (launch === undefined)
    return []
  const running = runningInstance(control.processes(), launch.markers)
  if (running !== undefined)
    await control.stop(running, launch)
  const started = control.start(launch)
  return [`${PREFIX}${name} was judged silent; restarting it`, ...started.stdout, ...started.stderr]
}

export interface SupervisorWatch {
  db: DatabaseSync
  now: () => number
  startedAt: () => number | null
  processes: ProcessList
  stop: (running: RunningProcess) => Promise<void>
}

export async function restartSilentSupervisor(bus: KeeperBus & { heartbeats: BeatsBus }, watch: SupervisorWatch): Promise<string[]> {
  const running = runningInstance(watch.processes(), SUPERVISOR_LAUNCH.markers)
  if (running === undefined)
    return []
  const beat = lastProcessBeatsOn(bus.heartbeats, watch.db).find(each => each.process === SUPERVISOR_PROCESS)?.ts
  const since = Math.max(beat === undefined ? Number.NEGATIVE_INFINITY : Date.parse(beat), watch.startedAt() ?? Number.NEGATIVE_INFINITY)
  const nowMs = watch.now()
  if (!Number.isFinite(since) || nowMs - since <= SUPERVISOR_SILENT_MS)
    return []
  const lastBeat = beat ?? new Date(since).toISOString()
  recordSupervisorSilent(bus, watch.db, nowMs, lastBeat, nowMs - since)
  await watch.stop(running)
  return [`${PREFIX}the supervisor (pid ${running.pid}) has not beaten for ${Math.round((nowMs - since) / 1000)}s (limit ${SUPERVISOR_SILENT_MS / 1000}s); judged silent as ${PROCESS_JUDGED}, stopped it, and a fresh one starts`]
}

function startedAtOf(file: string): number | null {
  try {
    return statSync(file).mtimeMs
  }
  catch {
    return null
  }
}

export async function restartSilentSupervisorOnBus(bus: SupervisorWatchBus, busDir: string, processes: ProcessList): Promise<string[]> {
  const db = bus.openBus(bus.defaultBusPath())
  try {
    return await restartSilentSupervisor(bus, { db, now: () => Date.now(), startedAt: () => startedAtOf(path.join(busDir, SUPERVISOR_INSTANCE_FILE)), processes, stop: running => stopInstance(running, processes) })
  }
  catch (error) {
    return [`${PREFIX}judging the supervisor heartbeat failed: ${error instanceof Error ? error.message : String(error)}; judged again on the next start`]
  }
  finally {
    db.close()
  }
}
