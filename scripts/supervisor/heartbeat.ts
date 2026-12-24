import type { DatabaseSync } from 'node:sqlite'
import type { BusEventRow, BusEventsOf, BusFold, BusInTransaction, BusLease, BusStoredEvent } from '../core/bus-contract.js'
import type { CardEventReads, LastHeartbeat } from '../core/card-reads.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import type { ClientAdapter, ReportedGauges, Role, RoleStamp } from '../ports/client/contract.js'
import type { SessionGauges } from '../window/eddies-measure.js'
import type { HostVitals } from './host-vitals.js'
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { cardReadsOf } from '../core/card-reads.js'
import { BOARD_ALARM, PROCESS_HEARTBEAT, PROCESS_JUDGED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../core/events.js'
import { machineVitalsWriter } from '../core/machine-sessions.js'
import { ROLE_CONTRACTS, roleStampOf } from '../policy/role-contract.js'
import { reportedGauges } from '../ports/client/contract.js'
import { HOST_DEGRADED, hostAlarmKey, hostDegradedLine } from '../ports/host-fault.js'
import { isFullSha, prOf } from '../ports/identifier-shapes.js'
import { CARD_VARIABLE } from '../ports/session.js'
import { projectRoot, sessionGauges } from '../window/eddies-measure.js'
import { crossedVitals, hostDegradedCause, MACHINE_PROBE, VitalsSampler } from './host-vitals.js'

export type { LastHeartbeat } from '../core/card-reads.js'

export interface HeartbeatBus {
  openBus: (busPath: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  inTransaction: BusInTransaction
  recordBeat: (db: DatabaseSync, beat: { process: string, type: string, ts: string, payload: unknown }) => boolean
  storedByKey: (db: DatabaseSync, dedupeKey: string) => BusStoredEvent
  busCardReads: (db: DatabaseSync) => CardEventReads
  BY_CARD: 'card_id'
  events: BusEventsOf
  lastPer: (db: DatabaseSync, key: 'card_id' | `$.${string}`, query?: Parameters<BusEventsOf>[1] & { withCard?: boolean }) => BusEventRow[]
  processBeats: (db: DatabaseSync) => readonly ProcessBeat[]
  LEASE_FOLDS: Readonly<Record<string, BusFold>>
}

export function lastHeartbeatOn(bus: Pick<HeartbeatBus, 'busCardReads'>, db: DatabaseSync, card: number): LastHeartbeat | null {
  return cardReadsOf(db, bus.busCardReads(db)).lastHeartbeat(card)
}

export const PR_VARIABLE = 'CONSTRUCT_PR'
export const HEAD_VARIABLE = 'CONSTRUCT_HEAD'
export const STEP_VARIABLE = 'CONSTRUCT_STEP'
export const LEASE_VARIABLE = 'CONSTRUCT_LEASE'
export const LEASE_GEN_VARIABLE = 'CONSTRUCT_LEASE_GEN'
export const ROLE_STAMP_VARIABLE = 'CONSTRUCT_ROLE_STAMP'

export const CARD_PROCESS = 'card:'
export const WINDOW_PROCESS = 'window:'

const POSITIVE_NUMBER = /^[1-9]\d*$/
const SESSION_ID = /^[^:\s]+$/

const WINDOW_SESSION_KEY = '$.session'

export interface ProcessBeat {
  process: string
  ts: string
}

export interface QueueCapacity {
  queue: string
  slots: number
}

export function ownStart(): { pid: number, started: string } {
  return { pid: process.pid, started: new Date(Date.now() - process.uptime() * 1000).toISOString() }
}

export const SUPERVISOR_BEAT = 'supervisor'

export type VitalsReading = () => HostVitals

const MACHINE_VITALS = new VitalsSampler(MACHINE_PROBE, Date.now, machineVitalsWriter())

export const HOST_VITALS: VitalsReading = () => MACHINE_VITALS.sample()

const VITALS_ALARM = 'vitals'

function raiseHostDegraded(bus: Pick<HeartbeatBus, 'appendEvent'>, db: DatabaseSync, ts: string, vitals: HostVitals): void {
  const cause = hostDegradedCause(vitals)
  if (cause !== null)
    bus.appendEvent(db, { ts, type: BOARD_ALARM, actor: `worker:${SUPERVISOR_BEAT}:${process.pid}`, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(HOST_DEGRADED, VITALS_ALARM, ts)}`, payload: { reason: HOST_DEGRADED, cause: crossedVitals(vitals).join(','), detail: hostDegradedLine(cause) }, legacy: false })
}

export function recordProcessHeartbeatOn(bus: Pick<HeartbeatBus, 'appendEvent' | 'recordBeat'>, db: DatabaseSync, ts: string, name: string, capacity?: QueueCapacity, vitalsOf: VitalsReading | null = null): boolean {
  const vitals = vitalsOf?.()
  const recorded = bus.recordBeat(db, { process: name, type: PROCESS_HEARTBEAT, ts, payload: { process: name, ...capacity, ...(vitals === undefined ? {} : { vitals }) } })
  if (vitals !== undefined)
    raiseHostDegraded(bus, db, ts, vitals)
  return recorded
}

function latestOfEachProcess(beats: readonly ProcessBeat[]): ProcessBeat[] {
  const latest = new Map<string, string>()
  for (const beat of beats) {
    const held = latest.get(beat.process)
    if (held === undefined || beat.ts > held)
      latest.set(beat.process, beat.ts)
  }
  return [...latest.keys()].sort().map(name => ({ process: name, ts: latest.get(name)! }))
}

function windowBeats(bus: Pick<HeartbeatBus, 'lastPer'>, db: DatabaseSync): ProcessBeat[] {
  return bus.lastPer(db, WINDOW_SESSION_KEY, { types: [WINDOW_HEARTBEAT] }).flatMap((row) => {
    const session = row.data?.session
    return session === undefined || session === null ? [] : [{ process: `${WINDOW_PROCESS}${String(session)}`, ts: row.ts }]
  })
}

export type BeatsBus = Pick<HeartbeatBus, 'lastPer' | 'BY_CARD' | 'processBeats'>

export function lastProcessBeatsOn(bus: BeatsBus, db: DatabaseSync): ProcessBeat[] {
  const cards = bus.lastPer(db, bus.BY_CARD, { types: [SESSION_HEARTBEAT], withCard: true }).map(row => ({ process: `${CARD_PROCESS}${row.card_id}`, ts: row.ts }))
  return latestOfEachProcess([...bus.processBeats(db), ...cards, ...windowBeats(bus, db)])
}

export interface Judged {
  process: string
  lastBeat: string
}

function lastJudged(bus: Pick<HeartbeatBus, 'events'>, db: DatabaseSync): Map<string, string> {
  const judged = new Map<string, string>()
  for (const { data } of bus.events(db, { types: [PROCESS_JUDGED], valid: true })) {
    const [name, beat] = [data?.process, data?.last_beat]
    if (typeof name === 'string' && typeof beat === 'string' && beat > (judged.get(name) ?? ''))
      judged.set(name, beat)
  }
  return new Map([...judged].sort(([a], [b]) => a < b ? -1 : 1))
}

export function stillSilent(bus: BeatsBus & Pick<HeartbeatBus, 'events'>, db: DatabaseSync): Judged[] {
  const beats = new Map(lastProcessBeatsOn(bus, db).map(beat => [beat.process, beat.ts]))
  return [...lastJudged(bus, db)].filter(([name, lastBeat]) => (beats.get(name) ?? lastBeat) <= lastBeat).map(([name, lastBeat]) => ({ process: name, lastBeat }))
}

export function retiredRowsLines(prefix: string, retired: readonly string[]): string[] {
  return retired.length === 0 ? [] : [`${prefix}retired the heartbeat rows of a previous generation whose processes are gone: ${retired.join(', ')}; the board no longer counts them, and a fresh beat under the same name counts again`]
}

export interface HeldLease {
  taskKey: string
  leaseGen: number
}

export interface Heartbeat {
  card: number
  pr: number | null
  head: string | null
  step: string
  session: string
  lease: HeldLease | null
  stamp?: RoleStamp
}

export type BeatReading = SessionGauges & { start_context?: number | null, read_before_edit?: number | null }

export type SessionMeasure = (session: string) => BeatReading

function budgetReading(client: ClientAdapter, root: string, session: string): BeatReading {
  try {
    const { startContext, readBeforeEdit, model, spent } = client.readBudget({ session, cwd: root, stdoutPath: null })
    return { start_context: startContext, read_before_edit: readBeforeEdit, ...(model === undefined ? {} : { model }), ...(spent === undefined ? {} : { spent }) }
  }
  catch {
    return {}
  }
}

function beatReading(client: ClientAdapter, home: string, root: string, session: string): BeatReading {
  const { model: _measuredModel, spent: _measuredSpent, ...gauges } = sessionGauges(home, root, session)
  return gauges.reason === undefined ? { ...gauges, ...budgetReading(client, root, session) } : gauges
}

function beatPayloadGauges(reading: BeatReading): Omit<BeatReading, 'model' | 'spent'> & ReportedGauges {
  return { ...reading, ...reportedGauges(reading) }
}

export function measureSession(session: string): BeatReading {
  return sessionGauges(os.homedir(), projectRoot(process.env), session)
}

export function measureCardSession(client: ClientAdapter): SessionMeasure {
  return session => beatReading(client, os.homedir(), projectRoot(process.env), session)
}

export function roleStampEnv(stamp: RoleStamp): Record<string, string> {
  return { [ROLE_STAMP_VARIABLE]: JSON.stringify(stamp) }
}

function parsedObject(text: string): Record<string, unknown> {
  try {
    return { ...JSON.parse(text) as Record<string, unknown> | null }
  }
  catch {
    return {}
  }
}

function roleStampIn(env: NodeJS.ProcessEnv): RoleStamp | null {
  const { role, role_version, instruction_sha, instruction_unread } = parsedObject(env[ROLE_STAMP_VARIABLE] ?? '')
  if (typeof role !== 'string' || !Object.hasOwn(ROLE_CONTRACTS, role) || typeof role_version !== 'number')
    return null
  const versioned = { role: role as Role, role_version }
  if (typeof instruction_sha === 'string')
    return { ...versioned, instruction_sha }
  return typeof instruction_unread === 'string' ? { ...versioned, instruction_unread } : null
}

export function heartbeatEnv(lease: Pick<BusLease, 'cardId' | 'pr' | 'head' | 'queue'> & Partial<Pick<BusLease, 'taskKey' | 'leaseGen'>>, stamp?: RoleStamp): Record<string, string> {
  return {
    [CARD_VARIABLE]: String(lease.cardId),
    ...(lease.pr === null ? {} : { [PR_VARIABLE]: String(lease.pr) }),
    ...(lease.head === null ? {} : { [HEAD_VARIABLE]: lease.head }),
    [STEP_VARIABLE]: lease.queue,
    ...(lease.taskKey === undefined || lease.leaseGen === undefined ? {} : { [LEASE_VARIABLE]: lease.taskKey, [LEASE_GEN_VARIABLE]: String(lease.leaseGen) }),
    ...(stamp === undefined ? {} : roleStampEnv(stamp)),
  }
}

function heldLeaseOf(env: NodeJS.ProcessEnv): HeldLease | null {
  const taskKey = env[LEASE_VARIABLE]
  const leaseGen = env[LEASE_GEN_VARIABLE]
  return taskKey !== undefined && taskKey !== '' && leaseGen !== undefined && POSITIVE_NUMBER.test(leaseGen) ? { taskKey, leaseGen: Number(leaseGen) } : null
}

export function heartbeatOf(env: NodeJS.ProcessEnv, session: string | undefined): Heartbeat | null {
  const card = env[CARD_VARIABLE]
  if (card === undefined || !POSITIVE_NUMBER.test(card) || session === undefined || !SESSION_ID.test(session))
    return null
  const head = env[HEAD_VARIABLE]
  const pr = env[PR_VARIABLE]
  const stamp = roleStampIn(env)
  return {
    card: Number(card),
    pr: pr !== undefined && POSITIVE_NUMBER.test(pr) ? prOf(Number(pr)) : null,
    head: isFullSha(head) ? head : null,
    step: env[STEP_VARIABLE] || 'session',
    session,
    lease: heldLeaseOf(env),
    ...(stamp === null ? {} : { stamp }),
  }
}

export function leaseHeartbeat(lease: BusLease, session: string): Heartbeat {
  return { card: lease.cardId, pr: lease.pr, head: lease.head, step: lease.queue, session, lease: lease.leaseGen > 0 ? { taskKey: lease.taskKey, leaseGen: lease.leaseGen } : null }
}

export type RecordingBus = Pick<HeartbeatBus, 'inTransaction' | 'appendEvent' | 'LEASE_FOLDS' | 'storedByKey'>

export function recordHeartbeatOn(bus: RecordingBus, db: DatabaseSync, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  const gauges = measure(beat.session)
  const dedupeKey = `${SESSION_HEARTBEAT}:${beat.card}:${beat.session}:${ts}`
  const event: BusEvent = { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${beat.session}`, cardId: beat.card, pr: beat.pr, head: beat.head, dedupeKey, payload: JSON.stringify({ step: beat.step, session: beat.session, ...(beat.lease === null ? {} : { task_key: beat.lease.taskKey, lease_gen: beat.lease.leaseGen }), ...beat.stamp, start_context: null, read_before_edit: null, ...beatPayloadGauges(gauges) }), legacy: false }
  bus.inTransaction(db, () => {
    if (bus.appendEvent(db, event))
      bus.LEASE_FOLDS[SESSION_HEARTBEAT]!(db, bus.storedByKey(db, dedupeKey))
  })
}

export interface LeaseBeat {
  ts: string
  session: string | null
  context: number | null
}

export function heartbeatsOfLeaseOn(bus: Pick<HeartbeatBus, 'events'>, db: DatabaseSync, lease: HeldLease): BusEventRow[] {
  return bus.events(db, { types: [SESSION_HEARTBEAT], task: lease.taskKey }).filter(row => row.data?.lease_gen === lease.leaseGen)
}

export function beatsOfLeaseOn(bus: Pick<HeartbeatBus, 'events'>, db: DatabaseSync, lease: HeldLease): LeaseBeat[] {
  return heartbeatsOfLeaseOn(bus, db, lease).map(row => ({ ts: row.ts, session: (row.data?.session ?? null) as string | null, context: (row.data?.context ?? null) as number | null }))
}

const PULSED_ROLES: Readonly<Record<string, Role>> = { answer: 'answer', review: 'review' }

function firstStampOfEachSession(stampOf: (role: Role) => RoleStamp): (lease: BusLease, session: string) => { stamp?: RoleStamp } {
  const taken = new Map<string, RoleStamp>()
  return (lease, session) => {
    const role = PULSED_ROLES[lease.queue]
    if (role === undefined)
      return {}
    const life = JSON.stringify([lease.taskKey, lease.leaseGen, session])
    const stamp = taken.get(life) ?? stampOf(role)
    taken.set(life, stamp)
    return { stamp }
  }
}

export function busSessionPulseOn(bus: RecordingBus & Pick<HeartbeatBus, 'openBus'>, busPath: string, clock: () => Date, measure: SessionMeasure, stampOf: (role: Role) => RoleStamp = roleStampOf): (lease: BusLease, session: string) => string {
  const stampedBy = firstStampOfEachSession(stampOf)
  return (lease, session) => {
    const ts = clock().toISOString()
    const db = bus.openBus(busPath)
    try {
      recordHeartbeatOn(bus, db, ts, { ...leaseHeartbeat(lease, session), ...stampedBy(lease, session) }, measure)
    }
    finally {
      db.close()
    }
    return ts
  }
}

export function runHeartbeatOn(bus: RecordingBus & Pick<HeartbeatBus, 'openBus'>, client: ClientAdapter, env: NodeJS.ProcessEnv, session: string | undefined, busPath: string, now: () => Date, home = os.homedir(), root = process.cwd()): number {
  const beat = heartbeatOf(env, session)
  if (beat === null)
    return 0
  const db = bus.openBus(busPath)
  try {
    recordHeartbeatOn(bus, db, now().toISOString(), beat, session => beatReading(client, home, root, session))
  }
  finally {
    db.close()
  }
  return 0
}

export const HEARTBEAT_ROOT = 'heartbeat-process.ts'

export function heartbeatRootArgv(execArgv: readonly string[], args: readonly string[]): string[] {
  return [...execArgv, path.join(import.meta.dirname, HEARTBEAT_ROOT), ...args]
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = spawnSync(process.execPath, heartbeatRootArgv(process.execArgv, process.argv.slice(2)), { stdio: 'inherit', env: process.env }).status ?? 1
