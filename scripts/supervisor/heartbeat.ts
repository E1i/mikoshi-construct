import type { BusEventDraft, BusEventRow, BusLease } from '../core/bus-contract.js'
import type { BeatRecorder, OpenSessionBeats, SessionBeatRepository } from '../core/repositories/session-beat-repository.js'
import type { Programs } from '../ports/child-process.js'
import type { ClientAdapter, ReportedGauges, Role, RoleStamp } from '../ports/client/contract.js'
import type { SessionGauges } from '../window/eddies-measure.js'
import type { HostVitals } from './host-vitals.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { BOARD_ALARM, PROCESS_HEARTBEAT, PROCESS_JUDGED, SESSION_HEARTBEAT } from '../core/events.js'
import { machineVitalsWriter } from '../core/machine-sessions.js'
import { ROLE_CONTRACTS } from '../policy/role-contract.js'
import { processPrograms } from '../ports/child-process.js'
import { reportedGauges } from '../ports/client/contract.js'
import { HOST_DEGRADED, hostAlarmKey, hostDegradedLine } from '../ports/host-fault.js'
import { isFullSha, prOf } from '../ports/identifier-shapes.js'
import { CARD_VARIABLE } from '../ports/session.js'
import { projectRoot, sessionGauges } from '../window/eddies-measure.js'
import { crossedVitals, hostDegradedCause, MACHINE_PROBE, VitalsSampler } from './host-vitals.js'

export type { LastHeartbeat } from '../core/card-reads.js'
export type { ProcessBeat } from '../core/repositories/session-beat-repository.js'
export { CARD_PROCESS, WINDOW_PROCESS } from '../core/repositories/session-beat-repository.js'

export const PR_VARIABLE = 'CONSTRUCT_PR'
export const HEAD_VARIABLE = 'CONSTRUCT_HEAD'
export const STEP_VARIABLE = 'CONSTRUCT_STEP'
export const LEASE_VARIABLE = 'CONSTRUCT_LEASE'
export const LEASE_GEN_VARIABLE = 'CONSTRUCT_LEASE_GEN'
export const ROLE_STAMP_VARIABLE = 'CONSTRUCT_ROLE_STAMP'

const POSITIVE_NUMBER = /^[1-9]\d*$/
const SESSION_ID = /^[^:\s]+$/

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

function raiseHostDegraded(beats: Pick<BeatRecorder, 'append'>, ts: string, vitals: HostVitals): void {
  const cause = hostDegradedCause(vitals)
  if (cause !== null)
    beats.append({ ts, type: BOARD_ALARM, actor: `worker:${SUPERVISOR_BEAT}:${process.pid}`, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(HOST_DEGRADED, VITALS_ALARM, ts)}`, payload: { reason: HOST_DEGRADED, cause: crossedVitals(vitals).join(','), detail: hostDegradedLine(cause) }, legacy: false })
}

export function recordProcessHeartbeatOn(beats: BeatRecorder, ts: string, name: string, capacity?: QueueCapacity, vitalsOf: VitalsReading | null = null): boolean {
  const vitals = vitalsOf?.()
  const recorded = beats.recordBeat({ process: name, type: PROCESS_HEARTBEAT, ts, payload: { process: name, ...capacity, ...(vitals === undefined ? {} : { vitals }) } })
  if (vitals !== undefined)
    raiseHostDegraded(beats, ts, vitals)
  return recorded
}

export interface Judged {
  process: string
  lastBeat: string
}

function lastJudged(beats: Pick<SessionBeatRepository, 'events'>): Map<string, string> {
  const judged = new Map<string, string>()
  for (const { data } of beats.events({ types: [PROCESS_JUDGED], valid: true })) {
    const [name, beat] = [data?.process, data?.last_beat]
    if (typeof name === 'string' && typeof beat === 'string' && beat > (judged.get(name) ?? ''))
      judged.set(name, beat)
  }
  return new Map([...judged].sort(([a], [b]) => a < b ? -1 : 1))
}

export function stillSilent(beats: Pick<SessionBeatRepository, 'events' | 'lastProcessBeats'>): Judged[] {
  const beatOf = new Map(beats.lastProcessBeats().map(beat => [beat.process, beat.ts]))
  return [...lastJudged(beats)].filter(([name, lastBeat]) => (beatOf.get(name) ?? lastBeat) <= lastBeat).map(([name, lastBeat]) => ({ process: name, lastBeat }))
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

export function recordHeartbeatOn(beats: Pick<SessionBeatRepository, 'recordSessionBeat'>, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  const gauges = measure(beat.session)
  const dedupeKey = `${SESSION_HEARTBEAT}:${beat.card}:${beat.session}:${ts}`
  const event: BusEventDraft = { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${beat.session}`, cardId: beat.card, pr: beat.pr, head: beat.head, dedupeKey, payload: JSON.stringify({ step: beat.step, session: beat.session, ...(beat.lease === null ? {} : { task_key: beat.lease.taskKey, lease_gen: beat.lease.leaseGen }), ...beat.stamp, start_context: null, read_before_edit: null, ...beatPayloadGauges(gauges) }), legacy: false }
  beats.recordSessionBeat(event)
}

export interface LeaseBeat {
  ts: string
  session: string | null
  context: number | null
}

export function heartbeatsOfLeaseOn(eventsOf: SessionBeatRepository['events'], lease: HeldLease): BusEventRow[] {
  return eventsOf({ types: [SESSION_HEARTBEAT], task: lease.taskKey }).filter(row => row.data?.lease_gen === lease.leaseGen)
}

export function beatsOfLeaseOn(eventsOf: SessionBeatRepository['events'], lease: HeldLease): LeaseBeat[] {
  return heartbeatsOfLeaseOn(eventsOf, lease).map(row => ({ ts: row.ts, session: (row.data?.session ?? null) as string | null, context: (row.data?.context ?? null) as number | null }))
}

export type SessionPulse = (lease: BusLease, session: string, stamp: RoleStamp) => string

export function busSessionPulseOn(open: OpenSessionBeats, busPath: string, clock: () => Date, measure: SessionMeasure): SessionPulse {
  return (lease, session, stamp) => {
    const ts = clock().toISOString()
    const beats = open(busPath)
    try {
      recordHeartbeatOn(beats, ts, { ...leaseHeartbeat(lease, session), stamp }, measure)
    }
    finally {
      beats.close()
    }
    return ts
  }
}

export function runHeartbeatOn(open: OpenSessionBeats, client: ClientAdapter, env: NodeJS.ProcessEnv, session: string | undefined, busPath: string, now: () => Date, home = os.homedir(), root = process.cwd()): number {
  const beat = heartbeatOf(env, session)
  if (beat === null)
    return 0
  const beats = open(busPath)
  try {
    recordHeartbeatOn(beats, now().toISOString(), beat, session => beatReading(client, home, root, session))
  }
  finally {
    beats.close()
  }
  return 0
}

export const HEARTBEAT_ROOT = 'heartbeat-process.ts'

export function heartbeatRootArgv(execArgv: readonly string[], args: readonly string[]): string[] {
  return [...execArgv, path.join(import.meta.dirname, HEARTBEAT_ROOT), ...args]
}

export function startHeartbeatRoot(execArgv: readonly string[], args: readonly string[], env: NodeJS.ProcessEnv, programs: Programs = processPrograms): number {
  return programs.runInTerminal(process.execPath, heartbeatRootArgv(execArgv, args), { env }).exitCode ?? 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = startHeartbeatRoot(process.execArgv, process.argv.slice(2), process.env)
