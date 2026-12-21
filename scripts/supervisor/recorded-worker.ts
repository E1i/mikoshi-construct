import type { DatabaseSync } from 'node:sqlite'
import type { BusChildStart, BusIdentityReader, BusLeaseHolders, BusProcessIdentity, BusWorkerIdentity } from '../core/bus-contract.js'
import type { ProcessRow, ProcessSnapshot, ProcessTable } from '../ports/process-table.js'
import type { ProcessList, RunningProcess, Starter, StartOptions } from './bg.js'
import type { BeatsBus } from './heartbeat.js'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { CHILD_ENDED, CHILD_STARTED, WORKER_STARTED } from '../core/events.js'
import { machineProcesses, machineProcessesWriter } from '../core/machine-sessions.js'
import { payloadOf } from '../core/stored-event.js'
import { GENERATION_VARIABLE, INSTANCE_VARIABLE, UNHANDED } from '../ports/bus-process-flags.js'
import { identityOf, lstartOf, OsProcessTable, rowOf, rowsOf, SampledProcessTable, spawnedIdentity, StoredProcessTable } from '../ports/process-table.js'
import { alive, carriesMarker, provenOnBus, servesBus, spawnedActor, startDetached, thisBus, withBuses } from './bg.js'
import { lastProcessBeatsOn } from './heartbeat.js'
import { beatsLive } from './liveness-sites.js'

export type WorkerRecords = Pick<BusLeaseHolders, 'matchingEvents' | 'executorModes'>

export type SpawnRecords = Pick<BusLeaseHolders, 'openBus' | 'recordWorkerIdentity'>

export type RecordedWorkerBus = WorkerRecords & SpawnRecords

export type BeatingBus = Pick<BusLeaseHolders, 'openBus'> & { heartbeats: BeatsBus }

export function processBeatsOn(bus: BeatingBus, busPath: string | undefined, name: string, nowMs: number): boolean {
  if (busPath === undefined || !existsSync(busPath))
    return false
  const db = bus.openBus(busPath)
  try {
    const beat = lastProcessBeatsOn(bus.heartbeats, db).find(each => each.process === name)
    return beat !== undefined && beatsLive(beat.ts, nowMs)
  }
  finally {
    db.close()
  }
}

export function recordSpawned(bus: SpawnRecords, env: NodeJS.ProcessEnv, script: string, handed: NodeJS.ProcessEnv, pid: number, table: ProcessTable = new OsProcessTable()): boolean {
  try {
    const busPath = thisBus(env)
    const identity = busPath === undefined || !existsSync(busPath) ? null : identityOf(table.snapshot(), pid)
    if (busPath === undefined || identity === null)
      return false
    const db = bus.openBus(busPath)
    try {
      const instance = handed[INSTANCE_VARIABLE] ?? UNHANDED
      return bus.recordWorkerIdentity(db, new Date().toISOString(), { worker: spawnedActor(script, instance), pid, started: identity.lstart, instance, generation: handed[GENERATION_VARIABLE] ?? UNHANDED, pgid: identity.pgid, lstart: identity.lstart })
    }
    finally {
      db.close()
    }
  }
  catch {
    return false
  }
}

export function recordingStart(bus: SpawnRecords, options: Omit<StartOptions, 'record'> = {}): Starter {
  return (launch, busDir, env, processes) => startDetached(launch, busDir, env, processes, { ...options, record: (spawnedEnv, script, handed, pid, table) => recordSpawned(bus, spawnedEnv, script, handed, pid, table) })
}

export type PidAlive = (pid: number) => boolean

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

export function recordedWorker(bus: BeatingBus, site: RecordedWorkerSite, processes: ProcessList, isAlive: PidAlive = alive, nowMs: number = Date.now()): RunningProcess | undefined {
  const pid = recordedPid(site.file)
  if (pid === null || pid === process.pid || !recordedPidLives(pid, isAlive) || !processBeatsOn(bus, site.bus, site.node, nowMs))
    return undefined
  const listed = processes().find(candidate => candidate.pid === pid)
  if (listed === undefined)
    return undefined
  return servesBus(listed, site.bus) && carriesMarker(listed.args, site.markers) ? listed : undefined
}

export function ownIdentity(table: ProcessTable = new OsProcessTable(), pid: number = process.pid): BusProcessIdentity | null {
  return identityOf(table.snapshot(), pid)
}

export function tableIdentity(table: ProcessTable = new OsProcessTable()): BusIdentityReader {
  return pid => identityOf(table.snapshot(), pid)
}

export function sampledMachineTable(): ProcessTable {
  return new SampledProcessTable(new OsProcessTable(), machineProcessesWriter())
}

export function sampledEveryTick(table: ProcessTable, pause: () => Promise<unknown>): () => Promise<unknown> {
  return async () => {
    table.snapshot()
    return pause()
  }
}

export function snapshotIdentities(table: ProcessTable = new StoredProcessTable(machineProcesses())): { ownIdentity: () => BusProcessIdentity | null, identityOf: BusIdentityReader } {
  return { ownIdentity: () => ownIdentity(table), identityOf: tableIdentity(table) }
}

export function detachedChildIdentity(table: ProcessTable = new StoredProcessTable(machineProcesses())): BusIdentityReader {
  return spawnedIdentity(table, 'leads-its-group')
}

export function generationEnv(code: { head: () => string }, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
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

const EVERY_EVENT = Number.MAX_SAFE_INTEGER

export const SAME_START_MS = 2_000

export function sameStart(recorded: string, running: string): boolean {
  return Math.abs(Date.parse(recorded) - Date.parse(running)) < SAME_START_MS
}

export function runningAs(snapshot: ProcessSnapshot, recorded: { pid: number, lstart: string }): ProcessRow | null {
  const row = rowOf(snapshot, recorded.pid)
  const lstart = row === null ? null : lstartOf(row)
  return row !== null && lstart !== null && sameStart(recorded.lstart, lstart) ? row : null
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function datable(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function textOr(value: unknown, otherwise: string): string {
  return typeof value === 'string' ? value : otherwise
}

function recordedOf(bus: WorkerRecords, db: DatabaseSync, type: string): { id: number, payload: Record<string, unknown> }[] {
  return bus.matchingEvents(db, [type], 0, EVERY_EVENT).flatMap((event) => {
    try {
      return [{ id: event.id, payload: payloadOf(event) }]
    }
    catch {
      return []
    }
  })
}

export function recordedWorkers(bus: WorkerRecords, db: DatabaseSync): BusWorkerIdentity[] {
  const latest = new Map<string, BusWorkerIdentity>()
  for (const { payload } of recordedOf(bus, db, WORKER_STARTED)) {
    if (typeof payload.worker !== 'string' || !positive(payload.pid) || !datable(payload.started))
      continue
    const lstart = datable(payload.lstart) ? payload.lstart : payload.started
    latest.set(payload.worker, { worker: payload.worker, pid: payload.pid, started: payload.started, instance: textOr(payload.instance, UNHANDED), generation: textOr(payload.generation, UNHANDED), pgid: positive(payload.pgid) ? payload.pgid : null, lstart })
  }
  return [...latest.values()]
}

const childKey = (instance: unknown, pid: unknown, taskKey: unknown): string => JSON.stringify([instance, pid, taskKey])

export function childrenNotEnded(bus: WorkerRecords, db: DatabaseSync): BusChildStart[] {
  const endedAt = new Map(recordedOf(bus, db, CHILD_ENDED).map(ended => [childKey(ended.payload.instance, ended.payload.pid, ended.payload.task_key), ended.id]))
  return recordedOf(bus, db, CHILD_STARTED).flatMap(({ id, payload }) => {
    const mode = bus.executorModes.find(each => each === payload.mode)
    const ended = endedAt.get(childKey(payload.instance, payload.pid, payload.task_key))
    if ((ended !== undefined && ended > id) || mode === undefined || !positive(payload.pid) || !positive(payload.pgid) || !datable(payload.lstart) || typeof payload.instance !== 'string' || typeof payload.task_key !== 'string')
      return []
    return [{ mode, instance: payload.instance, generation: textOr(payload.generation, UNHANDED), pid: payload.pid, pgid: payload.pgid, lstart: payload.lstart, kind: textOr(payload.kind, ''), taskKey: payload.task_key, tree: typeof payload.tree === 'string' ? payload.tree : null }]
  })
}

export interface Adoption {
  bus: string
  markers: readonly (readonly string[])[]
}

export const ADOPTED_KIND = 'adopted'

function adoptable(row: ProcessRow, adoption: Adoption): boolean {
  const [candidate] = withBuses<RunningProcess>([{ pid: row.pid, args: row.command }])
  const ofThisBus = candidate!.bus === undefined || provenOnBus(candidate!, adoption.bus)
  return row.pid !== process.pid && ofThisBus && adoption.markers.some(markers => carriesMarker(row.command, markers))
}

function adopt(bus: RecordedWorkerBus, db: DatabaseSync, snapshot: ProcessSnapshot, row: ProcessRow): ProcessRow | null {
  const identity = identityOf(snapshot, row.pid)
  if (identity === null)
    return null
  const worker = `worker:${ADOPTED_KIND}:${row.pid}-${Date.parse(identity.lstart)}`
  bus.recordWorkerIdentity(db, new Date().toISOString(), { worker, pid: row.pid, started: identity.lstart, instance: UNHANDED, generation: UNHANDED, pgid: identity.pgid, lstart: identity.lstart })
  return row
}

export function identifiedProcesses(bus: RecordedWorkerBus, table: ProcessTable, db: DatabaseSync, adoption?: Adoption): () => IdentifiedProcess[] {
  return () => {
    const snapshot = table.snapshot()
    const rows = rowsOf(snapshot)
    const children = new Set(childrenNotEnded(bus, db).flatMap(child => runningAs(snapshot, child) === null ? [] : [child.pid]))
    const workers = recordedWorkers(bus, db).flatMap((worker) => {
      const row = runningAs(snapshot, worker)
      return row === null || children.has(row.pid) ? [] : [row]
    })
    const recorded = new Set(workers.map(row => row.pid))
    const adopted = adoption === undefined ? [] : rows.filter(row => !recorded.has(row.pid) && !children.has(row.pid) && adoptable(row, adoption)).flatMap(row => adopt(bus, db, snapshot, row) ?? [])
    const unique = [...new Map([...workers, ...adopted].map(row => [row.pid, row])).values()]
    return withBuses(unique.map(row => ({ pid: row.pid, group: row.pgid, args: row.command })))
  }
}

export function identifiedOnBus(bus: RecordedWorkerBus, busPath: () => string, table: ProcessTable = new OsProcessTable(), markers?: Adoption['markers']): () => IdentifiedProcess[] {
  return () => {
    const file = busPath()
    const db = bus.openBus(file)
    try {
      return identifiedProcesses(bus, table, db, markers === undefined ? undefined : { bus: file, markers })()
    }
    finally {
      db.close()
    }
  }
}

export function readableRows(table: ProcessTable = new OsProcessTable()): () => RunningProcess[] {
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

export function startTable(stored: ProcessTable = new StoredProcessTable(machineProcesses())): ProcessTable {
  return liveThenStored(new OsProcessTable(), stored)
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
