import type { DatabaseSync } from 'node:sqlite'
import type { BusEventRow, BusLease } from '../core/bus-contract.js'
import type { LastHeartbeat } from '../core/card-reads.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import type { ClientAdapter, ReportedGauges } from '../ports/client/contract.js'
import type { SessionGauges } from '../window/eddies-measure.js'
import type { HolderStart } from './composition.js'
import type { HostVitals } from './host-vitals.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/bus-path.js'
import { cardReadsOf } from '../core/card-reads.js'
import { BOARD_ALARM, PROCESS_HEARTBEAT, PROCESS_JUDGED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../core/events.js'
import { machineVitalsWriter } from '../core/machine-sessions.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { reportedGauges } from '../ports/client/contract.js'
import { HOST_DEGRADED, hostAlarmKey, hostDegradedLine } from '../ports/host-fault.js'
import { isFullSha, prOf } from '../ports/identifier-shapes.js'
import { CARD_VARIABLE } from '../ports/session.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { projectRoot, sessionGauges } from '../window/eddies-measure.js'
import { SESSION_BUS } from './composition.js'
import { crossedVitals, hostDegradedCause, MACHINE_PROBE, VitalsSampler } from './host-vitals.js'

export type { LastHeartbeat } from '../core/card-reads.js'

function heartbeatOfTheCardOnTheBus(db: DatabaseSync, card: number): LastHeartbeat | null {
  return cardReadsOf(db, SESSION_BUS.busCardReads(db)).lastHeartbeat(card)
}

export { heartbeatOfTheCardOnTheBus as lastHeartbeat }

export const PR_VARIABLE = 'CONSTRUCT_PR'
export const HEAD_VARIABLE = 'CONSTRUCT_HEAD'
export const STEP_VARIABLE = 'CONSTRUCT_STEP'
export const LEASE_VARIABLE = 'CONSTRUCT_LEASE'
export const LEASE_GEN_VARIABLE = 'CONSTRUCT_LEASE_GEN'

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

export function ownStart(): HolderStart {
  return { pid: process.pid, started: new Date(Date.now() - process.uptime() * 1000).toISOString() }
}

export const SUPERVISOR_BEAT = 'supervisor'

export type VitalsReading = () => HostVitals

const MACHINE_VITALS = new VitalsSampler(MACHINE_PROBE, Date.now, machineVitalsWriter())

export const HOST_VITALS: VitalsReading = () => MACHINE_VITALS.sample()

const VITALS_ALARM = 'vitals'

function raiseHostDegraded(db: DatabaseSync, ts: string, vitals: HostVitals): void {
  const cause = hostDegradedCause(vitals)
  if (cause !== null)
    SESSION_BUS.appendEvent(db, { ts, type: BOARD_ALARM, actor: `worker:${SUPERVISOR_BEAT}:${process.pid}`, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(HOST_DEGRADED, VITALS_ALARM, ts)}`, payload: { reason: HOST_DEGRADED, cause: crossedVitals(vitals).join(','), detail: hostDegradedLine(cause) }, legacy: false })
}

export function recordProcessHeartbeat(db: DatabaseSync, ts: string, name: string, capacity?: QueueCapacity, vitalsOf: VitalsReading | null = null): boolean {
  const vitals = vitalsOf?.()
  const recorded = SESSION_BUS.recordBeat(db, { process: name, type: PROCESS_HEARTBEAT, ts, payload: { process: name, ...capacity, ...(vitals === undefined ? {} : { vitals }) } })
  if (vitals !== undefined)
    raiseHostDegraded(db, ts, vitals)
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

function windowBeats(db: DatabaseSync): ProcessBeat[] {
  return SESSION_BUS.lastPer(db, WINDOW_SESSION_KEY, { types: [WINDOW_HEARTBEAT] }).flatMap((row) => {
    const session = row.data?.session
    return session === undefined || session === null ? [] : [{ process: `${WINDOW_PROCESS}${String(session)}`, ts: row.ts }]
  })
}

export function lastProcessBeats(db: DatabaseSync): ProcessBeat[] {
  const cards = SESSION_BUS.lastPer(db, SESSION_BUS.BY_CARD, { types: [SESSION_HEARTBEAT], withCard: true }).map(row => ({ process: `${CARD_PROCESS}${row.card_id}`, ts: row.ts }))
  return latestOfEachProcess([...SESSION_BUS.processBeats(db), ...cards, ...windowBeats(db)])
}

export interface Judged {
  process: string
  lastBeat: string
}

function lastJudged(db: DatabaseSync): Map<string, string> {
  const judged = new Map<string, string>()
  for (const { data } of SESSION_BUS.events(db, { types: [PROCESS_JUDGED], valid: true })) {
    const [name, beat] = [data?.process, data?.last_beat]
    if (typeof name === 'string' && typeof beat === 'string' && beat > (judged.get(name) ?? ''))
      judged.set(name, beat)
  }
  return new Map([...judged].sort(([a], [b]) => a < b ? -1 : 1))
}

export function stillSilent(db: DatabaseSync): Judged[] {
  const beats = new Map(lastProcessBeats(db).map(beat => [beat.process, beat.ts]))
  return [...lastJudged(db)].filter(([name, lastBeat]) => (beats.get(name) ?? lastBeat) <= lastBeat).map(([name, lastBeat]) => ({ process: name, lastBeat }))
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

export function heartbeatEnv(lease: Pick<BusLease, 'cardId' | 'pr' | 'head' | 'queue'> & Partial<Pick<BusLease, 'taskKey' | 'leaseGen'>>): Record<string, string> {
  return {
    [CARD_VARIABLE]: String(lease.cardId),
    ...(lease.pr === null ? {} : { [PR_VARIABLE]: String(lease.pr) }),
    ...(lease.head === null ? {} : { [HEAD_VARIABLE]: lease.head }),
    [STEP_VARIABLE]: lease.queue,
    ...(lease.taskKey === undefined || lease.leaseGen === undefined ? {} : { [LEASE_VARIABLE]: lease.taskKey, [LEASE_GEN_VARIABLE]: String(lease.leaseGen) }),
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
  return {
    card: Number(card),
    pr: pr !== undefined && POSITIVE_NUMBER.test(pr) ? prOf(Number(pr)) : null,
    head: isFullSha(head) ? head : null,
    step: env[STEP_VARIABLE] || 'session',
    session,
    lease: heldLeaseOf(env),
  }
}

export function leaseHeartbeat(lease: BusLease, session: string): Heartbeat {
  return { card: lease.cardId, pr: lease.pr, head: lease.head, step: lease.queue, session, lease: lease.leaseGen > 0 ? { taskKey: lease.taskKey, leaseGen: lease.leaseGen } : null }
}

export function recordHeartbeat(db: DatabaseSync, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  const gauges = measure(beat.session)
  const dedupeKey = `${SESSION_HEARTBEAT}:${beat.card}:${beat.session}:${ts}`
  const event: BusEvent = { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${beat.session}`, cardId: beat.card, pr: beat.pr, head: beat.head, dedupeKey, payload: JSON.stringify({ step: beat.step, session: beat.session, ...(beat.lease === null ? {} : { task_key: beat.lease.taskKey, lease_gen: beat.lease.leaseGen }), start_context: null, read_before_edit: null, ...beatPayloadGauges(gauges) }), legacy: false }
  SESSION_BUS.inTransaction(db, () => {
    if (SESSION_BUS.appendEvent(db, event))
      SESSION_BUS.LEASE_FOLDS[SESSION_HEARTBEAT]!(db, SESSION_BUS.storedByKey(db, dedupeKey))
  })
}

export interface LeaseBeat {
  ts: string
  session: string | null
  context: number | null
}

export function heartbeatsOfLease(db: DatabaseSync, lease: HeldLease): BusEventRow[] {
  return SESSION_BUS.events(db, { types: [SESSION_HEARTBEAT], task: lease.taskKey }).filter(row => row.data?.lease_gen === lease.leaseGen)
}

export function beatsOfLease(db: DatabaseSync, lease: HeldLease): LeaseBeat[] {
  return heartbeatsOfLease(db, lease).map(row => ({ ts: row.ts, session: (row.data?.session ?? null) as string | null, context: (row.data?.context ?? null) as number | null }))
}

export function busSessionPulse(busPath: string, clock: () => Date, measure: SessionMeasure): (lease: BusLease, session: string) => string {
  return (lease, session) => {
    const ts = clock().toISOString()
    const db = SESSION_BUS.openBus(busPath)
    try {
      recordHeartbeat(db, ts, leaseHeartbeat(lease, session), measure)
    }
    finally {
      db.close()
    }
    return ts
  }
}

export function runHeartbeat(client: ClientAdapter, env: NodeJS.ProcessEnv, session: string | undefined, bus: string, now: () => Date, home = os.homedir(), root = process.cwd()): number {
  const beat = heartbeatOf(env, session)
  if (beat === null)
    return 0
  const db = SESSION_BUS.openBus(bus)
  try {
    recordHeartbeat(db, now().toISOString(), beat, session => beatReading(client, home, root, session))
  }
  finally {
    db.close()
  }
  return 0
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runHeartbeat(claudeAdapterWith({ shiftSettings, settingsFlag }), process.env, process.argv[2], defaultBusPath(), () => new Date())
