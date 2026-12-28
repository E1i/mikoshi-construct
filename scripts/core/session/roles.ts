import type { DatabaseSync } from 'node:sqlite'
import type { EitherJournal } from '../card/card-reads.js'
import type { Fold, StoredEvent, WaitLift } from '../events/stored-event.js'
import type { BusContract, BusEventDraft, BusEventRow, BusEventsQuery, BusOwnerAsk, BusProjection } from '../ports/bus-contract.js'
import type { WindowSignQuery, WindowSigns } from './window-live.js'
import { closedWaitIds } from '../card/card-reads.js'
import { OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, ROLE_LEASED, ROLE_RAISE_FAILED, ROLE_RAISED, ROLE_RETURNED, ROLE_STOPPED, ROLE_TO_OWNER, WINDOW_HEARTBEAT } from '../events/events.js'
import { payloadOf, reject } from '../events/stored-event.js'
import { windowLive } from './window-live.js'

export const ROLES = ['miko'] as const
const RETIRED_ROLES: readonly unknown[] = ['operator']
export const RAISED_STATUS = 'CONTINUE'
export const RAISED_VARIABLE = 'CONSTRUCT_BUS_RAISED'
export const WINDOW_ENDS = ['eddies', 'miko:exit', 'close'] as const

export type Role = typeof ROLES[number]
export type WindowEnd = typeof WINDOW_ENDS[number]

export interface RoleEventsQuery extends Omit<BusEventsQuery, 'legacy'>, Partial<Pick<WindowSignQuery, 'from' | 'valid' | 'mentions'>> {
  legacy?: boolean | EitherJournal
}

export interface SignStamp {
  id: number
  ts: string
}

export interface Signs {
  types: readonly string[]
  actorPrefix: string
}

export interface RolePort extends Pick<BusContract, 'appendEvent'> {
  events: (db: DatabaseSync, query: RoleEventsQuery) => BusEventRow[]
  reduceRoles: (db: DatabaseSync) => void
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  leaseMs: number
  processBeats: WindowSigns['processBeats']
  signStampsSince: (db: DatabaseSync, since: number, signs: Signs) => SignStamp[]
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: BusOwnerAsk & { lift: WaitLift }) => string
  ownerAnswerLift: WaitLift
  windowActor: string
}

export interface RoleStop {
  role: Role
  handoff: string
  status: string
  reason: string
  raised: boolean
}

export interface RoleRow {
  role: Role
  handoff: string
  state: string
  lease_gen: number
  lease_until: string | null
  reason: string
  event_id: number
}

export type RoleEvent = Pick<BusEventRow, 'id' | 'ts' | 'data'>

export interface RoleRepository {
  leaseMs: number
  inTransaction: <T>(work: () => T) => T
  append: (event: BusEventDraft) => boolean
  record: (event: BusEventDraft) => boolean
  rowOf: (role: Role) => RoleRow | undefined
  stoppedAtAThreshold: (thresholds: readonly string[]) => RoleRow[]
  withTheOwner: () => RoleRow[]
  windowReturns: () => RoleEvent[]
  openedWaits: () => RoleEvent[]
  closedWaitIds: () => string[]
  waitIdsClosedByAnEvent: () => unknown[]
  windowSignsAfter: (eventId: number) => SignStamp[]
  windowBeatsAfter: (eventId: number) => SignStamp[]
  windowLive: (nowMs: number, windowEnded: string | null) => boolean
  openOwnerAnswerWait: (ts: string, actor: string, ask: BusOwnerAsk) => string
}

const EITHER_JOURNAL: EitherJournal = 'either'
const STOPPED = 'stopped'
const LEASED = 'leased'
const RAISED = 'raised'
export const OWNER = 'owner'

const ROLE_COLUMNS = 'role, handoff, state, lease_gen, lease_until, reason, event_id'
const OWNER_SESSIONS = `SELECT ${ROLE_COLUMNS} FROM roles WHERE state = '${OWNER}' ORDER BY role`
const WINDOW_SIGNS: readonly string[] = [WINDOW_HEARTBEAT]
const WINDOW_BEATS: readonly string[] = [WINDOW_HEARTBEAT, ROLE_RETURNED]

function stoppedAtAThreshold(db: DatabaseSync, thresholds: readonly string[]): RoleRow[] {
  return db.prepare(`
  SELECT ${ROLE_COLUMNS} FROM roles
  WHERE status = '${RAISED_STATUS}' AND reason IN (${thresholds.map(() => '?').join(', ')}) AND state = '${STOPPED}'
  ORDER BY role
`).all(...thresholds) as unknown as RoleRow[]
}

export interface RoleReading {
  role: Role
  state: string
  lease_until: string | null
  pid: number | null
  ts: string
}

export interface RoleStampReads {
  db: DatabaseSync
  events: (query: { ids: readonly number[], legacy: EitherJournal }) => SignStamp[]
}

export function roleReadings(bus: RoleStampReads): RoleReading[] {
  const rows = bus.db.prepare('SELECT role, state, lease_until, pid, event_id FROM roles ORDER BY role').all() as unknown as (Omit<RoleReading, 'ts'> & { event_id: number })[]
  const stamps = new Map(bus.events({ ids: rows.map(row => Number(row.event_id)), legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts]))
  return rows.flatMap(({ event_id, ...row }) => {
    const ts = stamps.get(Number(event_id))
    return ts === undefined ? [] : [{ ...row, ts }]
  })
}

export interface WindowRoleRow {
  role: string
  status: string
  state: string
}

export function windowRoleRows(db: DatabaseSync): WindowRoleRow[] {
  return db.prepare('SELECT role, status, state FROM roles ORDER BY role').all() as unknown as WindowRoleRow[]
}

export function raisedByTheBus(env: NodeJS.ProcessEnv): boolean {
  return env[RAISED_VARIABLE] === '1'
}

function text(payload: Record<string, unknown>, field: string): string {
  const value = payload[field]
  return typeof value === 'string' && value !== '' ? value : reject(`${field} is not a non-empty string`)
}

function roleOf(payload: Record<string, unknown>): Role {
  return ROLES.find(each => each === payload.role) ?? reject(`role is not one of ${ROLES.join(' | ')}`)
}

function generationOf(payload: Record<string, unknown>): number {
  const value = payload.lease_gen
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : reject('lease_gen is not a positive integer')
}

function rowOf(db: DatabaseSync, role: Role): RoleRow | undefined {
  return db.prepare(`SELECT ${ROLE_COLUMNS} FROM roles WHERE role = ?`).get(role) as RoleRow | undefined
}

function leaseUntil(ts: string, leaseMs: number): string {
  return new Date(Date.parse(ts) + leaseMs).toISOString()
}

function heldRow(db: DatabaseSync, payload: Record<string, unknown>): RoleRow {
  const role = roleOf(payload)
  const row = rowOf(db, role) ?? reject(`role ${role} never stopped`)
  if (row.state !== LEASED || row.lease_gen !== generationOf(payload))
    reject(`role ${role} is not leased under lease_gen ${String(payload.lease_gen)}`)
  return row
}

function foldStopped(db: DatabaseSync, event: StoredEvent): void {
  const payload = payloadOf(event)
  const raised = payload.raised
  if (typeof raised !== 'boolean')
    reject('raised is not a boolean')
  db.prepare(`
    INSERT INTO roles (role, handoff, status, reason, state, event_id) VALUES (?, ?, ?, ?, '${STOPPED}', ?)
    ON CONFLICT (role) DO UPDATE SET handoff = excluded.handoff, status = excluded.status, reason = excluded.reason,
      state = excluded.state, lease_until = NULL, pid = NULL, failures = 0,
      raises = CASE WHEN ? AND roles.handoff = excluded.handoff THEN roles.raises ELSE 0 END, event_id = excluded.event_id
  `).run(roleOf(payload), text(payload, 'handoff'), text(payload, 'status'), text(payload, 'reason'), event.id, raised ? 1 : 0)
}

function foldLeased(db: DatabaseSync, event: StoredEvent, leaseMs: number): void {
  const payload = payloadOf(event)
  const role = roleOf(payload)
  const row = rowOf(db, role) ?? reject(`role ${role} never stopped`)
  const lapsed = row.state === LEASED && row.lease_until !== null && row.lease_until < event.ts
  if (row.state !== STOPPED && !lapsed)
    reject(`role ${role} is ${row.state}, not stopped`)
  if (generationOf(payload) !== row.lease_gen + 1)
    reject(`lease_gen ${String(payload.lease_gen)} does not follow ${row.lease_gen}`)
  db.prepare('UPDATE roles SET state = ?, lease_gen = ?, lease_until = ?, event_id = ? WHERE role = ?').run(LEASED, row.lease_gen + 1, leaseUntil(event.ts, leaseMs), event.id, role)
}

function foldRaised(db: DatabaseSync, event: StoredEvent): void {
  const payload = payloadOf(event)
  const row = heldRow(db, payload)
  const pid = payload.pid
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0)
    reject('pid is not a positive integer')
  db.prepare('UPDATE roles SET state = ?, lease_until = NULL, pid = ?, raises = raises + 1, failures = 0, event_id = ? WHERE role = ?').run(RAISED, pid, event.id, row.role)
}

function foldRaiseFailed(db: DatabaseSync, event: StoredEvent): void {
  const row = heldRow(db, payloadOf(event))
  db.prepare('UPDATE roles SET state = ?, lease_until = NULL, failures = failures + 1, event_id = ? WHERE role = ?').run(STOPPED, event.id, row.role)
}

function foldToOwner(db: DatabaseSync, event: StoredEvent): void {
  const role = roleOf(payloadOf(event))
  const row = rowOf(db, role) ?? reject(`role ${role} never stopped`)
  if (row.state !== STOPPED)
    reject(`role ${role} is ${row.state}, not stopped`)
  db.prepare('UPDATE roles SET state = ?, event_id = ? WHERE role = ?').run(OWNER, event.id, role)
}

function foldReturned(db: DatabaseSync, event: StoredEvent): void {
  const role = roleOf(payloadOf(event))
  const row = rowOf(db, role) ?? reject(`role ${role} never stopped`)
  if (row.state !== OWNER)
    reject(`role ${role} is ${row.state}, not with the owner`)
  db.prepare('UPDATE roles SET state = ?, lease_until = NULL, pid = NULL, raises = 0, failures = 0, event_id = ? WHERE role = ?').run(STOPPED, event.id, role)
}

function skippingRetiredRoles(fold: Fold): Fold {
  return (db, event) => {
    if (!RETIRED_ROLES.includes(payloadOf(event).role))
      fold(db, event)
  }
}

function roleFolds(leaseMs: number): Record<string, Fold> {
  return {
    [ROLE_STOPPED]: skippingRetiredRoles(foldStopped),
    [ROLE_LEASED]: skippingRetiredRoles((db, event) => foldLeased(db, event, leaseMs)),
    [ROLE_RAISED]: skippingRetiredRoles(foldRaised),
    [ROLE_RAISE_FAILED]: skippingRetiredRoles(foldRaiseFailed),
    [ROLE_TO_OWNER]: skippingRetiredRoles(foldToOwner),
    [ROLE_RETURNED]: skippingRetiredRoles(foldReturned),
  }
}

export function rolesProjection(leaseMs: number): BusProjection {
  return { table: 'roles', folds: roleFolds(leaseMs) }
}

export function roleRepositoryOf(db: DatabaseSync, bus: RolePort): RoleRepository {
  const stampsAfter = (eventId: number, types: readonly string[]): SignStamp[] => bus.signStampsSince(db, eventId, { types, actorPrefix: bus.windowActor })
  return {
    leaseMs: bus.leaseMs,
    inTransaction: work => bus.inTransaction(db, work),
    append: event => bus.appendEvent(db, event),
    record: (event) => {
      const appended = bus.appendEvent(db, event)
      bus.reduceRoles(db)
      return appended
    },
    rowOf: role => rowOf(db, role),
    stoppedAtAThreshold: thresholds => stoppedAtAThreshold(db, thresholds),
    withTheOwner: () => db.prepare(OWNER_SESSIONS).all() as unknown as RoleRow[],
    windowReturns: () => bus.events(db, { types: [ROLE_RETURNED], valid: true, legacy: EITHER_JOURNAL }),
    openedWaits: () => bus.events(db, { types: [OWNER_WAIT_OPENED], valid: true }),
    closedWaitIds: () => closedWaitIds(db),
    waitIdsClosedByAnEvent: () => bus.events(db, { types: [OWNER_WAIT_CLOSED], legacy: EITHER_JOURNAL }).map(close => close.data?.id),
    windowSignsAfter: eventId => stampsAfter(eventId, WINDOW_SIGNS),
    windowBeatsAfter: eventId => stampsAfter(eventId, WINDOW_BEATS),
    windowLive: (nowMs, windowEnded) => windowLive(db, nowMs, windowEnded, bus),
    openOwnerAnswerWait: (ts, actor, ask) => bus.openOwnerWait(db, closedWaitIds(db), ts, actor, { ...ask, lift: bus.ownerAnswerLift }),
  }
}
