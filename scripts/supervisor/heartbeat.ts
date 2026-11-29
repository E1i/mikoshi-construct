import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../core/db.js'
import type { EventRow } from '../core/events-query.js'
import type { HolderStart, Lease } from '../core/lease.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { SessionGauges } from '../window/eddies-measure.js'
import type { HostVitals } from './host-vitals.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { appendEvent, defaultBusPath, inTransaction, openBus, recordBeat } from '../core/db.js'
import { BY_CARD, EITHER_JOURNAL, events, lastPer, processBeats } from '../core/events-query.js'
import { BOARD_ALARM, PROCESS_ENDED, PROCESS_HEARTBEAT, PROCESS_JUDGED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../core/events.js'
import { prOf } from '../core/identifiers.js'
import { LEASE_FOLDS } from '../core/lease.js'
import { machineVitalsWriter } from '../core/machine-sessions.js'
import { storedByKey } from '../core/stored.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { HOST_DEGRADED, hostAlarmKey, hostDegradedLine } from '../ports/host-fault.js'
import { isFullSha } from '../ports/identifier-shapes.js'
import { CARD_VARIABLE } from '../ports/session.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { projectRoot, sessionGauges } from '../window/eddies-measure.js'
import { crossedVitals, hostDegradedCause, MACHINE_PROBE, VitalsSampler } from './host-vitals.js'
import { beatsLive } from './liveness-sites.js'

export type { LastHeartbeat } from '../core/card-readings.js'
export { lastHeartbeat } from '../core/card-readings.js'
export { pidOfProcess, retirePreviousGeneration } from '../core/db.js'

export const PR_VARIABLE = 'CONSTRUCT_PR'
export const HEAD_VARIABLE = 'CONSTRUCT_HEAD'
export const STEP_VARIABLE = 'CONSTRUCT_STEP'
export const LEASE_VARIABLE = 'CONSTRUCT_LEASE'
export const LEASE_GEN_VARIABLE = 'CONSTRUCT_LEASE_GEN'

export const CARD_PROCESS = 'card:'
export const WINDOW_PROCESS = 'window:'
export const LOOP_PROCESS = 'miko:'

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
    appendEvent(db, { ts, type: BOARD_ALARM, actor: `worker:${SUPERVISOR_BEAT}:${process.pid}`, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(HOST_DEGRADED, VITALS_ALARM, ts)}`, payload: { reason: HOST_DEGRADED, cause: crossedVitals(vitals).join(','), detail: hostDegradedLine(cause) }, legacy: false })
}

export function recordProcessHeartbeat(db: DatabaseSync, ts: string, name: string, capacity?: QueueCapacity, vitalsOf: VitalsReading | null = null): boolean {
  const vitals = vitalsOf?.()
  const recorded = recordBeat(db, { process: name, type: PROCESS_HEARTBEAT, ts, payload: { process: name, ...capacity, ...(vitals === undefined ? {} : { vitals }) } })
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
  return lastPer(db, WINDOW_SESSION_KEY, { types: [WINDOW_HEARTBEAT] }).flatMap((row) => {
    const session = row.data?.session
    return session === undefined || session === null ? [] : [{ process: `${WINDOW_PROCESS}${String(session)}`, ts: row.ts }]
  })
}

export function lastProcessBeats(db: DatabaseSync): ProcessBeat[] {
  const cards = lastPer(db, BY_CARD, { types: [SESSION_HEARTBEAT], withCard: true }).map(row => ({ process: `${CARD_PROCESS}${row.card_id}`, ts: row.ts }))
  return latestOfEachProcess([...processBeats(db), ...cards, ...windowBeats(db)])
}

export function jsonText(text: string): string {
  return JSON.stringify(text).slice(1, -1)
}

export function newestFirst(a: { ts: string }, b: { ts: string }): number {
  return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0
}

function endedSince(db: DatabaseSync, name: string, ts: string): boolean {
  return events(db, { types: [PROCESS_ENDED], valid: true, legacy: EITHER_JOURNAL, from: ts, mentions: jsonText(name) }).some(ended => ended.data?.process === name)
}

export function lastLoopBeats(db: DatabaseSync): { name: string, ts: string }[] {
  return processBeats(db, LOOP_PROCESS).filter(beat => !endedSince(db, beat.process, beat.ts)).map(beat => ({ name: beat.process, ts: beat.ts })).sort(newestFirst)
}

export function windowLive(db: DatabaseSync, nowMs: number, windowEnded: string | null): boolean {
  const after = windowEnded ?? ''
  const lastBeat = events(db, { types: [WINDOW_HEARTBEAT], from: after, newestFirst: true, limit: 2 }).find(beat => beat.ts > after)?.ts ?? null
  return (lastBeat !== null && beatsLive(lastBeat, nowMs)) || lastLoopBeats(db).some(beat => beatsLive(beat.ts, nowMs))
}

export interface Judged {
  process: string
  lastBeat: string
}

function lastJudged(db: DatabaseSync): Map<string, string> {
  const judged = new Map<string, string>()
  for (const { data } of events(db, { types: [PROCESS_JUDGED], valid: true })) {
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
    const budget = client.readBudget({ session, cwd: root, stdoutPath: null })
    return { start_context: budget.startContext, read_before_edit: budget.readBeforeEdit }
  }
  catch {
    return {}
  }
}

function beatReading(client: ClientAdapter, home: string, root: string, session: string): BeatReading {
  const gauges = sessionGauges(home, root, session)
  return gauges.reason === undefined ? { ...gauges, ...budgetReading(client, root, session) } : gauges
}

export function measureSession(session: string): BeatReading {
  return sessionGauges(os.homedir(), projectRoot(process.env), session)
}

export function measureCardSession(client: ClientAdapter): SessionMeasure {
  return session => beatReading(client, os.homedir(), projectRoot(process.env), session)
}

export function heartbeatEnv(lease: Pick<Lease, 'cardId' | 'pr' | 'head' | 'queue'> & Partial<Pick<Lease, 'taskKey' | 'leaseGen'>>): Record<string, string> {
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

export function leaseHeartbeat(lease: Lease, session: string): Heartbeat {
  return { card: lease.cardId, pr: lease.pr, head: lease.head, step: lease.queue, session, lease: lease.leaseGen > 0 ? { taskKey: lease.taskKey, leaseGen: lease.leaseGen } : null }
}

export function recordHeartbeat(db: DatabaseSync, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  const gauges = measure(beat.session)
  const dedupeKey = `${SESSION_HEARTBEAT}:${beat.card}:${beat.session}:${ts}`
  const event: BusEvent = { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${beat.session}`, cardId: beat.card, pr: beat.pr, head: beat.head, dedupeKey, payload: JSON.stringify({ step: beat.step, session: beat.session, ...(beat.lease === null ? {} : { task_key: beat.lease.taskKey, lease_gen: beat.lease.leaseGen }), start_context: null, read_before_edit: null, ...gauges }), legacy: false }
  inTransaction(db, () => {
    if (appendEvent(db, event))
      LEASE_FOLDS[SESSION_HEARTBEAT]!(db, storedByKey(db, dedupeKey))
  })
}

export interface LeaseBeat {
  ts: string
  session: string | null
  context: number | null
}

export function heartbeatsOfLease(db: DatabaseSync, lease: HeldLease): EventRow[] {
  return events(db, { types: [SESSION_HEARTBEAT], task: lease.taskKey }).filter(row => row.data?.lease_gen === lease.leaseGen)
}

export function beatsOfLease(db: DatabaseSync, lease: HeldLease): LeaseBeat[] {
  return heartbeatsOfLease(db, lease).map(row => ({ ts: row.ts, session: (row.data?.session ?? null) as string | null, context: (row.data?.context ?? null) as number | null }))
}

export function busSessionPulse(busPath: string, clock: () => Date, measure: SessionMeasure): (lease: Lease, session: string) => string {
  return (lease, session) => {
    const ts = clock().toISOString()
    const db = openBus(busPath)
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
  const db = openBus(bus)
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
