import type { BusIdentityReader, BusProcessIdentity } from '../core/ports/bus-contract.js'
import type { OpenSessionBeats } from '../core/repositories/session-beat-repository.js'
import type { OpenWorkers, WorkerRepository } from '../core/repositories/worker-repository.js'
import type { ProcessRow, ProcessSnapshot, ProcessTable } from '../ports/process-table.js'
import type { PidAlive } from '../quality/pid-alive.js'
import type { ProcessList, RunningProcess, Starter, StartOptions } from './bg.js'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { machineProcessesWriter } from '../core/quality/machine-sessions.js'
import { GENERATION_VARIABLE, INSTANCE_VARIABLE, UNHANDED } from '../ports/bus-process-flags.js'
import { identityOf, lstartOf, rowOf, rowsOf, SampledProcessTable, spawnedIdentity } from '../ports/process-table.js'
import { alive, carriesMarker, detachedStart, provenOnBus, servesBus, spawnedActor, thisBus, withBuses } from './bg.js'
import { beatsLive } from './liveness-sites.js'

export type IdentifiedWorkers = Pick<WorkerRepository, 'recordedWorkers' | 'childrenNotEnded' | 'recordIdentity'>

export function processBeatsOn(open: OpenSessionBeats, busPath: string | undefined, name: string, nowMs: number): boolean {
  if (busPath === undefined || !existsSync(busPath))
    return false
  const beats = open(busPath)
  try {
    const beat = beats.lastProcessBeats().find(each => each.process === name)
    return beat !== undefined && beatsLive(beat.ts, nowMs)
  }
  finally {
    beats.close()
  }
}

export function recordSpawned(open: OpenWorkers, env: NodeJS.ProcessEnv, script: string, handed: NodeJS.ProcessEnv, pid: number, table: ProcessTable, now: () => number): boolean {
  try {
    const busPath = thisBus(env)
    const identity = busPath === undefined || !existsSync(busPath) ? null : identityOf(table.snapshot(), pid)
    if (busPath === undefined || identity === null)
      return false
    const workers = open(busPath)
    try {
      const instance = handed[INSTANCE_VARIABLE] ?? UNHANDED
      return workers.recordIdentity(new Date(now()).toISOString(), { worker: spawnedActor(script, instance), pid, started: identity.lstart, instance, generation: handed[GENERATION_VARIABLE] ?? UNHANDED, pgid: identity.pgid, lstart: identity.lstart })
    }
    finally {
      workers.close()
    }
  }
  catch {
    return false
  }
}

export type RecordedStartOptions = Omit<StartOptions, 'record'> & { table: ProcessTable }

export function recordingStart(open: OpenWorkers, { table, ...options }: RecordedStartOptions): Starter {
  return detachedStart({ ...options, record: (env, script, handed, pid) => recordSpawned(open, env, script, handed, pid, table, options.now) })
}

export type SessionLife = 'live' | 'dead' | 'unknown'

export type LifeOf = (session: string) => SessionLife

export interface RecordedWorkerSite {
  file: string
  node: string
  markers: readonly string[]
  bus: string | undefined
}

export function recordedPidLives(pid: number, isAlive: PidAlive = alive): boolean {
  return Number.isInteger(pid) && pid > 0 && isAlive(pid)
}

export function recordedPid(file: string): number | null {
  if (!existsSync(file))
    return null
  const pid = Number(readFileSync(file, 'utf8').trim())
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

export function recordedWorker(open: OpenSessionBeats, site: RecordedWorkerSite, processes: ProcessList, nowMs: number, isAlive: PidAlive = alive): RunningProcess | undefined {
  const pid = recordedPid(site.file)
  if (pid === null || pid === process.pid || !recordedPidLives(pid, isAlive) || !processBeatsOn(open, site.bus, site.node, nowMs))
    return undefined
  const listed = processes().find(candidate => candidate.pid === pid)
  if (listed === undefined)
    return undefined
  return servesBus(listed, site.bus) && carriesMarker(listed.args, site.markers) ? listed : undefined
}

export function ownIdentity(table: ProcessTable, pid: number = process.pid): BusProcessIdentity | null {
  return identityOf(table.snapshot(), pid)
}

export function tableIdentity(table: ProcessTable): BusIdentityReader {
  return pid => identityOf(table.snapshot(), pid)
}

export function sampledMachineTable(live: ProcessTable): ProcessTable {
  return new SampledProcessTable(live, machineProcessesWriter())
}

export function sampledEveryTick(table: ProcessTable, pause: () => Promise<unknown>): () => Promise<unknown> {
  return async () => {
    table.snapshot()
    return pause()
  }
}

export function snapshotIdentities(table: ProcessTable): { ownIdentity: () => BusProcessIdentity | null, identityOf: BusIdentityReader } {
  return { ownIdentity: () => ownIdentity(table), identityOf: tableIdentity(table) }
}

export function detachedChildIdentity(table: ProcessTable): BusIdentityReader {
  return spawnedIdentity(table, 'leads-its-group')
}

export function generationEnv(code: { head: () => string }, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  try {
    return { ...env, [GENERATION_VARIABLE]: code.head() }
  }
  catch {
    return { ...env, [GENERATION_VARIABLE]: UNHANDED }
  }
}

export function handedGeneration(code: { head: () => string }): () => string {
  return () => generationEnv(code, {})[GENERATION_VARIABLE] ?? UNHANDED
}

export interface IdentifiedProcess extends RunningProcess {
  group: number
}

export const SAME_START_MS = 2_000

export function sameStart(recorded: string, running: string): boolean {
  return Math.abs(Date.parse(recorded) - Date.parse(running)) < SAME_START_MS
}

export function runningAs(snapshot: ProcessSnapshot, recorded: { pid: number, lstart: string }): ProcessRow | null {
  const row = rowOf(snapshot, recorded.pid)
  const lstart = row === null ? null : lstartOf(row)
  return row !== null && lstart !== null && sameStart(recorded.lstart, lstart) ? row : null
}

export interface Adoption {
  bus: string
  markers: readonly (readonly string[])[]
  clock: () => Date
}

export const ADOPTED_KIND = 'adopted'

function adoptable(row: ProcessRow, adoption: Adoption): boolean {
  const [candidate] = withBuses<RunningProcess>([{ pid: row.pid, args: row.command }])
  const ofThisBus = candidate!.bus === undefined || provenOnBus(candidate!, adoption.bus)
  return row.pid !== process.pid && ofThisBus && adoption.markers.some(markers => carriesMarker(row.command, markers))
}

function adopt(workers: Pick<WorkerRepository, 'recordIdentity'>, snapshot: ProcessSnapshot, row: ProcessRow, clock: () => Date): ProcessRow | null {
  const identity = identityOf(snapshot, row.pid)
  if (identity === null)
    return null
  const worker = `worker:${ADOPTED_KIND}:${row.pid}-${Date.parse(identity.lstart)}`
  workers.recordIdentity(clock().toISOString(), { worker, pid: row.pid, started: identity.lstart, instance: UNHANDED, generation: UNHANDED, pgid: identity.pgid, lstart: identity.lstart })
  return row
}

export function identifiedProcesses(workers: IdentifiedWorkers, table: ProcessTable, adoption?: Adoption): () => IdentifiedProcess[] {
  return () => {
    const snapshot = table.snapshot()
    const rows = rowsOf(snapshot)
    const children = new Set(workers.childrenNotEnded().flatMap(child => runningAs(snapshot, child) === null ? [] : [child.pid]))
    const running = workers.recordedWorkers().flatMap((worker) => {
      const row = runningAs(snapshot, worker)
      return row === null || children.has(row.pid) ? [] : [row]
    })
    const recorded = new Set(running.map(row => row.pid))
    const adopted = adoption === undefined ? [] : rows.filter(row => !recorded.has(row.pid) && !children.has(row.pid) && adoptable(row, adoption)).flatMap(row => adopt(workers, snapshot, row, adoption.clock) ?? [])
    const unique = [...new Map([...running, ...adopted].map(row => [row.pid, row])).values()]
    return withBuses(unique.map(row => ({ pid: row.pid, group: row.pgid, args: row.command })))
  }
}

export function identifiedOnBus(open: OpenWorkers, busPath: () => string, table: ProcessTable, adoption?: Omit<Adoption, 'bus'>): () => IdentifiedProcess[] {
  return () => {
    const file = busPath()
    const workers = open(file)
    try {
      return identifiedProcesses(workers, table, adoption === undefined ? undefined : { ...adoption, bus: file })()
    }
    finally {
      workers.close()
    }
  }
}

export function readableRows(table: ProcessTable): () => RunningProcess[] {
  return () => {
    const snapshot = table.snapshot()
    return snapshot.readable ? withBuses(snapshot.rows.map(row => ({ pid: row.pid, args: row.command }))) : []
  }
}

export function liveThenStored(live: ProcessTable, stored: ProcessTable): ProcessTable {
  return {
    snapshot: () => {
      const taken = live.snapshot()
      return taken.readable ? taken : stored.snapshot()
    },
    clientCwds: () => live.clientCwds(),
    cpuSample: () => live.cpuSample(),
  }
}

export function readAsNoneRunning(table: ProcessTable): ProcessTable {
  return {
    snapshot: () => {
      const taken = table.snapshot()
      return taken.readable ? taken : { readable: true, rows: [] }
    },
    clientCwds: () => table.clientCwds(),
    cpuSample: () => table.cpuSample(),
  }
}

export function unreadReason(table: ProcessTable): string | null {
  const taken = table.snapshot()
  return taken.readable ? null : taken.reason
}

export function unreadLines(prefix: string, reason: string | null): string[] {
  return reason === null ? [] : [`${prefix}no running instance could be read (${reason}); read as none running, so only the supervisor starts, under its start lock, and it starts what is wanted once it reads the process table itself`]
}

export function sessionLifeIn(table: ProcessTable): LifeOf {
  return (session) => {
    const snapshot = table.snapshot()
    if (!snapshot.readable)
      return 'unknown'
    return snapshot.rows.some(row => row.command.split(/\s+/).includes(session)) ? 'live' : 'dead'
  }
}
