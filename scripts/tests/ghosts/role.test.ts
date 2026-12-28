import type { SQLInputValue } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { REJECTED, ROLE_RETURNED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { windowRolesAt } from '../../core/repositories/window-presence-repository.js'
import { replayDifferences } from '../../core/session/report.js'
import { roleRepositoryOf, rolesProjection, WINDOW_ENDS } from '../../core/session/roles.js'
import { cloudOn } from '../../ladder/cloud-key.js'
import { roleOutcome } from '../../ladder/role.js'
import { observeRoleStop, returnEndedRole, returnSilentRole, roleToOwner } from '../../nodes/restart/role.js'
import { THRESHOLDS } from '../../window/eddies-measure.js'
import { windowEndObserver } from '../../window/role-end.js'
import { recordWindowHeartbeat } from '../bus/bound-window.js'
import { busOnFakeStore, LEASE_MS, reportBusOnFakeStore, roleBusOnFakeStore, windowRequestBusOnFakeStore, windowSessionBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../bus/merge-bench.js'
import { requestFromWindow } from '../bus/window-requests-on.js'

const { reduceProjection } = BUS_CONTRACT
const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const WINDOW_SESSION_BUS = windowSessionBusOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const PROJECTIONS = projectionsOnTheFake()
const REPORTED_PROJECTIONS = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }
const { openBus, projectionDump, reduce } = busOnFakeStore(DatabaseSync, Rejection)

describe('ghosts:role', () => {
  it('ghosts:role with CONSTRUCT_CLOUD unset launches the role locally, as today', () => {
    expect(roleOutcome(['review', '--task', 't1'], {})).toEqual({ code: 0, out: ['local: launch the review agent for t1'], err: [] })
    expect(roleOutcome(['scan', '--task', 't1'], { CONSTRUCT_CLOUD: 'off' }).out).toEqual(['local: launch the scan agent for t1'])
  })

  it('names the branch, the files and the acceptance when CONSTRUCT_CLOUD is 1', () => {
    const outcome = roleOutcome(['review', '--task', 't1'], { CONSTRUCT_CLOUD: '1' })
    expect(outcome.code).toBe(0)
    expect(outcome.out).toEqual(['cloud: review for t1 runs as a cloud session; it pushes role/t1-review with role/t1/review.md (and, for review, role/t1/review.verdict.json); accept with pnpm ghosts:verdict --from <ref> ...'])
  })

  it.each([
    { name: 'an unknown role', argv: ['plan', '--task', 't1'] },
    { name: 'a missing task', argv: ['brief'] },
    { name: 'an unknown option', argv: ['review', '--task', 't1', '--bogus'] },
  ])('prints usage on stderr and exits 1 for $name', ({ argv }) => {
    const outcome = roleOutcome(argv, {})
    expect(outcome.code).toBe(1)
    expect(outcome.out).toEqual([])
    expect(outcome.err[0]).toContain('usage: role.ts')
  })

  it('reads only the value 1 as cloud; 0, unset and anything else stay local', () => {
    expect([{ CONSTRUCT_CLOUD: '1' }, { CONSTRUCT_CLOUD: '0' }, { CONSTRUCT_CLOUD: 'on' }, {}].map(cloudOn)).toEqual([true, false, false, false])
  })
})

const INCIDENT = path.join(import.meta.dirname, '../bus/fixtures/role-returned-incident.json')
const INCIDENT_COLUMNS = ['id', 'ts', 'type', 'actor', 'card_id', 'pr', 'head', 'dedupe_key', 'payload', 'legacy']

describe('the window role with the owner', () => {
  const HANDOFF = '/handoff/miko.md'
  const START = Date.parse('2026-10-20T10:00:00.000Z')
  const at = (ms: number): string => new Date(START + ms).toISOString()

  function ownerBus(): { db: DatabaseSync, file: string, close: () => void } {
    const root = mkdtempSync(path.join(tmpdir(), 'role-owner-'))
    const file = path.join(root, 'bus.db')
    const db = openBus(file)
    observeRoleStop(roleRepositoryOf(db, ROLE_BUS), at(0), 'worker:miko:7', { role: 'miko', handoff: HANDOFF, status: 'CONTINUE', reason: 'context', raised: false })
    reduce(db, 'pending', PROJECTIONS)
    expect(roleToOwner(roleRepositoryOf(db, ROLE_BUS), at(10), 'worker:restart:w', THRESHOLDS)).toMatchObject({ role: 'miko' })
    reduce(db, 'pending', PROJECTIONS)
    return { db, file, close: () => {
      db.close()
      rmSync(root, { recursive: true, force: true })
    } }
  }

  const roleRow = (db: DatabaseSync): unknown => db.prepare('SELECT state, raises, failures FROM roles WHERE role = ?').get('miko')

  it('an owner session that ended without miko:exit returns the role once its window is silent, and the bus sends it to the owner again', () => {
    const bus = ownerBus()
    requestFromWindow(WINDOW_REQUEST_BUS, bus.db, at(1000), 'owner-session', { kind: 'status' })
    expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), at(1000 + LEASE_MS - 1), 'worker:restart:w')).toBeNull()

    expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), at(1001 + LEASE_MS), 'worker:restart:w')).toEqual({ role: 'miko', handoff: HANDOFF, lastSign: at(1000) })
    expect(roleRow(bus.db)).toEqual({ state: 'stopped', raises: 0, failures: 0 })
    const live = projectionDump(bus.db)
    reduce(bus.db, 'pending', PROJECTIONS)
    expect(projectionDump(bus.db)).toBe(live)
    expect(roleToOwner(roleRepositoryOf(bus.db, ROLE_BUS), at(1002 + LEASE_MS), 'worker:restart:w', THRESHOLDS)).toMatchObject({ role: 'miko', handoff: HANDOFF })
    bus.close()
  })

  it('a role with the owner stays there while no owner session has shown itself, or while its window is live', () => {
    const bus = ownerBus()
    expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), at(10 * LEASE_MS), 'worker:restart:w')).toBeNull()
    requestFromWindow(WINDOW_REQUEST_BUS, bus.db, at(10 * LEASE_MS), 'owner-session', { kind: 'status' })
    requestFromWindow(WINDOW_REQUEST_BUS, bus.db, at(10.5 * LEASE_MS), 'owner-session', { kind: 'status' })
    expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), at(11.2 * LEASE_MS), 'worker:restart:w')).toBeNull()
    expect(roleRow(bus.db)).toEqual({ state: 'owner', raises: 0, failures: 0 })
    bus.close()
  })

  it('a live window with a heartbeat keeps its role', () => {
    const bus = ownerBus()
    requestFromWindow(WINDOW_REQUEST_BUS, bus.db, at(1000), 'owner-session', { kind: 'status' })
    const beats = [0.5, 1, 1.5, 2, 2.5, 3].map(lease => at(1000 + lease * LEASE_MS))
    for (const beat of beats) {
      expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), beat, 'worker:restart:w')).toBeNull()
      expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, beat, 'owner-session')).toBe(true)
    }
    expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), at(1000 + 3.9 * LEASE_MS), 'worker:restart:w')).toBeNull()
    expect(roleRow(bus.db)).toMatchObject({ state: 'owner' })

    expect(returnSilentRole(roleRepositoryOf(bus.db, ROLE_BUS), at(1001 + 4 * LEASE_MS), 'worker:restart:w')).toEqual({ role: 'miko', handoff: HANDOFF, lastSign: beats.at(-1) })
    bus.close()
  })

  it('a replay after role.returned matches the live roles row', () => {
    const incident = JSON.parse(readFileSync(INCIDENT, 'utf8')) as Record<string, SQLInputValue>[]
    const returnedAt = incident.find(row => row.type === ROLE_RETURNED)!.id as number
    const db = openBus(':memory:')
    const insert = db.prepare(`INSERT INTO events (${INCIDENT_COLUMNS.join(', ')}) VALUES (${INCIDENT_COLUMNS.map(() => '?').join(', ')})`)
    const append = (rows: Record<string, SQLInputValue>[]): void => rows.forEach(row => insert.run(...INCIDENT_COLUMNS.map(column => row[column]!)))
    append(incident.filter(row => (row.id as number) < returnedAt))
    reduce(db, 'pending', PROJECTIONS)
    append(incident.filter(row => (row.id as number) >= returnedAt))
    reduceProjection(db, rolesProjection(LEASE_MS))
    const liveRow = { state: 'stopped', lease_gen: 12, event_id: incident.at(-1)!.id }
    const rolesRow = (): unknown => db.prepare('SELECT state, lease_gen, event_id FROM roles WHERE role = ?').get('miko')
    expect(rolesRow()).toEqual(liveRow)

    expect(replayDifferences(db, REPORTED_PROJECTIONS).differences).toEqual([])
    const live = projectionDump(db)
    reduce(db, 'pending', PROJECTIONS)
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${REJECTED}' AND json_extract(payload, '$.type') LIKE 'role.%'`).get()).toEqual({ n: 0 })
    expect(rolesRow()).toEqual(liveRow)
    expect(projectionDump(db)).toBe(live)
    db.close()
  })

  it.each(WINDOW_ENDS)('the end of a window session by Eddies, miko:exit or close returns the role as an event (%s)', (end) => {
    const bus = ownerBus()
    requestFromWindow(WINDOW_REQUEST_BUS, bus.db, at(1000), 'owner-session', { kind: 'status' })
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, at(2000), 'owner-session')

    expect(returnEndedRole(roleRepositoryOf(bus.db, ROLE_BUS), at(3000), 'worker:miko:7', 'miko', end)).toEqual({ role: 'miko', handoff: HANDOFF, lastSign: at(3000) })
    const returned = bus.db.prepare('SELECT ts, payload FROM events WHERE type = ?').all(ROLE_RETURNED) as { ts: string, payload: string }[]
    expect(returned.map(row => ({ ts: row.ts, ended: (JSON.parse(row.payload) as { ended: string }).ended }))).toEqual([{ ts: at(3000), ended: end }])
    expect(roleRow(bus.db)).toEqual({ state: 'stopped', raises: 0, failures: 0 })
    expect(returnEndedRole(roleRepositoryOf(bus.db, ROLE_BUS), at(3001), 'worker:miko:7', 'miko', end)).toBeNull()

    const live = projectionDump(bus.db)
    reduce(bus.db, 'pending', PROJECTIONS)
    expect(projectionDump(bus.db)).toBe(live)
    expect(roleToOwner(roleRepositoryOf(bus.db, ROLE_BUS), at(3002), 'worker:restart:w', THRESHOLDS)).toMatchObject({ role: 'miko', handoff: HANDOFF })
    bus.close()
  })

  it('a window that ends while the role is not with the owner writes no event, and the observer the loop and miko:exit use writes it through the bus file', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'role-end-'))
    const db = openBus(path.join(root, 'bus.db'))
    observeRoleStop(roleRepositoryOf(db, ROLE_BUS), at(0), 'worker:miko:7', { role: 'miko', handoff: HANDOFF, status: 'CONTINUE', reason: 'context', raised: false })
    expect(returnEndedRole(roleRepositoryOf(db, ROLE_BUS), at(1), 'worker:miko:7', 'miko', 'close')).toBeNull()
    expect(db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(ROLE_RETURNED)).toEqual({ n: 0 })
    db.close()
    rmSync(root, { recursive: true, force: true })

    const bus = ownerBus()
    const lines: string[] = []
    windowEndObserver({ open: windowRolesAt({ ...ROLE_BUS, open: openBus }), busPath: bus.file, pid: 7, now: () => new Date(at(5000)), err: line => lines.push(line) })('close')
    expect(roleRow(bus.db)).toMatchObject({ state: 'stopped' })
    expect(lines).toEqual(['the window ended by close: role miko returned to the bus'])
    bus.close()
  })
})
