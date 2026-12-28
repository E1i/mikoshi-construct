import type { Role } from '../../../core/session/roles.js'
import type { SilentOwnerSession } from '../../../nodes/restart/role.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { worktreeHome } from '../../../../.claude/hooks/tab-window.mjs'
import { CARD_CLOSED, CARD_VERIFIED, PR_OPENED, REVIEW_RECORDED, ROLE_RETURNED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT, writtenBeforeHistoryEnds } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { closeBusFileOf, closeRepositoryOf } from '../../../core/repositories/close-repository.js'
import { reviewReadingsOf } from '../../../core/repositories/review-repository.js'
import { roleRepositoryOf, rolesProjection } from '../../../core/session/roles.js'
import { pullRequestOfCard } from '../../../nodes/close/task-close.js'
import { lastWindowEnd, observeRoleStop, returnSilentRole, roleToOwner, silentOwnerSession } from '../../../nodes/restart/role.js'
import { earlierChangesRounds } from '../../../nodes/review/review-executor.js'
import { THRESHOLDS } from '../../../window/eddies-measure.js'
import { recordWindowHeartbeat } from '../../bus/bound-window.js'
import { busOnFakeStore, closeBusOnFakeStore, keyOf, LEASE_MS, readOnlyPortOnFakeStore, reviewExecutorBusOnFakeStore, roleBusOnFakeStore, sessionsUnderLiveLeasesOnFakeStore, windowRequestBusOnFakeStore, windowSessionBusOnFakeStore } from '../../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from '../../bus/merge-bench.js'
import { requestFromWindow } from '../../bus/window-requests-on.js'

const { appendEvent, leaseQueued, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CLOSE_BUS = closeBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, readOnlyPortAt: readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })
const REVIEW_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const WINDOW_SESSION_BUS = windowSessionBusOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const sessionsUnderLiveLeases = sessionsUnderLiveLeasesOnFakeStore(Rejection)

type EventStamp = Parameters<typeof silentOwnerSession>[1][number]

const WINDOW_ACTOR = WINDOW_SESSION_BUS.windowActor

const SILENT_OWNER_SESSION_AT_BASE = `
  SELECT roles.role, roles.handoff, roles.event_id, max(signs.ts) AS last_sign FROM roles
  JOIN events AS signs ON signs.id > roles.event_id AND (signs.type = ? OR signs.actor LIKE ? || '%')
  WHERE roles.state = 'owner'
  GROUP BY roles.role HAVING max(signs.ts) < ?
  ORDER BY roles.role LIMIT 1
`
const OWNED_ROLES = `SELECT role, handoff, event_id FROM roles WHERE state = 'owner' ORDER BY role`
const WINDOW_SIGNS = { types: [WINDOW_HEARTBEAT], actorPrefix: WINDOW_ACTOR }

function signStampsSince(db: DatabaseSync, since: number, { types, actorPrefix }: typeof WINDOW_SIGNS): EventStamp[] {
  const { events, EITHER_JOURNAL } = WINDOW_SESSION_BUS
  const signs = [...events(db, { types, since, legacy: EITHER_JOURNAL }), ...events(db, { actorPrefix, since, legacy: EITHER_JOURNAL })]
  return [...new Map(signs.map(({ id, ts }) => [id, { id, ts }])).values()].sort((a, b) => a.id - b.id)
}

describe('a silent owner session is judged from the signs past the event of the role as values', () => {
  const HANDOFF = '/handoff/miko.md'
  const START = Date.parse('2026-11-20T10:00:00.000Z')
  const at = (ms: number): string => new Date(START + ms).toISOString()
  const ACTOR = 'worker:restart:w'

  function atBase(db: DatabaseSync, silentSince: string): SilentOwnerSession | null {
    return (db.prepare(SILENT_OWNER_SESSION_AT_BASE).get(WINDOW_HEARTBEAT, WINDOW_ACTOR, silentSince) as SilentOwnerSession | undefined) ?? null
  }

  function fromValues(db: DatabaseSync, silentSince: string): SilentOwnerSession | null {
    const owned = db.prepare(OWNED_ROLES).all() as unknown as { role: Role, handoff: string, event_id: number }[]
    const signs = owned.length === 0 ? [] : signStampsSince(db, Math.min(...owned.map(row => row.event_id)), WINDOW_SIGNS)
    return silentOwnerSession(owned, signs, silentSince)
  }

  it('a sign at or before the event of the role does not count, a later one does', () => {
    const owned = [{ role: 'miko' as const, handoff: HANDOFF, event_id: 5 }]
    const signs = [{ id: 4, ts: at(9000) }, { id: 6, ts: at(1000) }]
    expect(silentOwnerSession(owned, signs, at(5000))).toEqual({ role: 'miko', handoff: HANDOFF, event_id: 5, last_sign: at(1000) })
    expect(silentOwnerSession(owned, signs.slice(0, 1), at(5000))).toBeNull()
    expect(silentOwnerSession(owned, signs, at(1000))).toBeNull()
  })

  it('the bus gives the stamps of the window signs past an event, and node-restart finds the session the base reading found', () => {
    const db = openBus(':memory:')
    expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, db, at(-10 * LEASE_MS), 'owner-session')).toBe(true)
    observeRoleStop(roleRepositoryOf(db, ROLE_BUS), at(0), 'worker:miko:7', { role: 'miko', handoff: HANDOFF, status: 'CONTINUE', reason: 'context', raised: false })
    reduce(db, 'pending', busProjections())
    expect(roleToOwner(roleRepositoryOf(db, ROLE_BUS), at(10), ACTOR, THRESHOLDS)).toMatchObject({ role: 'miko' })
    reduce(db, 'pending', busProjections())
    const roleEvent = (db.prepare(OWNED_ROLES).get() as { event_id: number }).event_id
    expect(signStampsSince(db, roleEvent, WINDOW_SIGNS)).toEqual([])

    requestFromWindow(WINDOW_REQUEST_BUS, db, at(1000), 'owner-session', { kind: 'status' })
    for (const beat of [0.5, 1, 1.5].map(lease => at(1000 + lease * LEASE_MS)))
      expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, db, beat, 'owner-session')).toBe(true)
    const stamps = signStampsSince(db, roleEvent, WINDOW_SIGNS)
    expect(stamps.length).toBeGreaterThanOrEqual(4)
    expect(stamps.every(stamp => stamp.id > roleEvent)).toBe(true)

    const judged = [0, 1, 1.5, 2, 2.5, 2.6, 3, 4].map(lease => at(1000 + lease * LEASE_MS))
    for (const silentSince of judged)
      expect(fromValues(db, silentSince), silentSince).toEqual(atBase(db, silentSince))
    expect(judged.filter(silentSince => atBase(db, silentSince) !== null)).not.toEqual([])
    expect(judged.filter(silentSince => atBase(db, silentSince) === null)).not.toEqual([])

    const silent = atBase(db, at(1001 + 1.5 * LEASE_MS))!
    expect(returnSilentRole(roleRepositoryOf(db, ROLE_BUS), at(1001 + 2.5 * LEASE_MS), ACTOR)).toEqual({ role: 'miko', handoff: HANDOFF, lastSign: silent.last_sign })
    db.close()
  })
})

describe('the readings the nodes now take from the owners keep their filters', () => {
  const TS = '2026-11-20T10:00:00.000Z'
  const ACTOR = 'worker:test:1'
  const CARD = 4242
  const HEAD = 'a'.repeat(40)
  const OTHER_HEAD = 'b'.repeat(40)
  const made: string[] = []

  afterEach(() => {
    for (const dir of made.splice(0))
      rmSync(dir, { recursive: true, force: true })
  })

  function event(db: DatabaseSync, type: string, key: string, fields: { cardId?: number | null, pr?: number | null, head?: string | null, ts?: string, legacy?: boolean, payload?: object } = {}): void {
    appendEvent(db, { ts: fields.ts ?? TS, type, actor: ACTOR, cardId: fields.cardId ?? null, pr: fields.pr ?? null, head: fields.head ?? null, dedupeKey: key, payload: fields.payload ?? {}, legacy: fields.legacy ?? false })
  }

  it('a card closed only in the legacy journal is closed', () => {
    const db = openBus(':memory:')
    event(db, CARD_CLOSED, `${CARD_CLOSED}:legacy`, { cardId: CARD, legacy: true })
    const closes = closeRepositoryOf(db, CLOSE_BUS)
    expect(closes.cardClosed(CARD)).toBe(true)
    expect(closes.cardClosed(CARD + 1)).toBe(false)
    db.close()
  })

  it('a probe closes on a card.verified with no pull request, never on one that names a pull request', () => {
    const db = openBus(':memory:')
    event(db, CARD_VERIFIED, `${CARD_VERIFIED}:probe`, { cardId: CARD, payload: { report: 'reports/probe.md', verification: 'run' } })
    event(db, CARD_VERIFIED, `${CARD_VERIFIED}:pr`, { cardId: CARD + 1, pr: 77, payload: { report: 'reports/pr.md', verification: 'run' } })
    expect(closeRepositoryOf(db, CLOSE_BUS).probesToClose()).toEqual([CARD])
    db.close()
  })

  it('the pull request of a card is its newest one', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pr-of-card-'))
    made.push(dir)
    const busPath = path.join(dir, 'bus.db')
    const db = openBus(busPath)
    for (const pr of [23, 11]) {
      event(db, PR_OPENED, `${PR_OPENED}:${CARD}:${pr}`, { cardId: CARD, pr, payload: { pr } })
      db.prepare('INSERT INTO prs (pr, card_id, state, event_id) VALUES (?, ?, \'open\', (SELECT max(id) FROM events))').run(pr, CARD)
    }
    db.close()
    expect(pullRequestOfCard(closeBusFileOf(CLOSE_BUS, busPath), String(CARD))).toBe(23)
  })

  it('a lease holds a card only until its lease_until', () => {
    const db = openBus(':memory:')
    const task = { queue: 'close' as const, cardId: CARD }
    queueTask(db, TS, task)
    leaseQueued(db, TS, keyOf(task), 'worker:close:1')
    const closes = closeRepositoryOf(db, CLOSE_BUS)
    expect(closes.treeLeasedAt(CARD, TS)).toBe(true)
    expect(closes.treeLeasedAt(CARD, new Date(Date.parse(TS) + 10 * LEASE_MS).toISOString())).toBe(false)
    db.close()
  })

  it('a session under a live review lease is one whose beat carries the lease generation', () => {
    const db = openBus(':memory:')
    const task = { queue: 'review' as const, cardId: CARD, pr: 31, head: HEAD }
    queueTask(db, TS, task)
    const lease = leaseQueued(db, TS, keyOf(task), 'worker:review:1')!
    for (const [session, gen] of [['live', lease.leaseGen], ['stale', lease.leaseGen + 1]] as const)
      event(db, SESSION_HEARTBEAT, `${SESSION_HEARTBEAT}:${CARD}:${session}`, { cardId: CARD, payload: { session, task_key: lease.taskKey, lease_gen: gen } })
    expect(sessionsUnderLiveLeases(db)).toEqual(new Set(['live']))
    db.close()
  })

  it('the earlier changes rounds are the ones on other heads, newest first', () => {
    const db = openBus(':memory:')
    const PR = 41
    event(db, REVIEW_RECORDED, `${REVIEW_RECORDED}:other:1`, { cardId: CARD, pr: PR, head: OTHER_HEAD, payload: { head: OTHER_HEAD, verdict: 'changes', findings: ['older'] } })
    event(db, REVIEW_RECORDED, `${REVIEW_RECORDED}:other:2`, { cardId: CARD, pr: PR, head: OTHER_HEAD, payload: { head: OTHER_HEAD, verdict: 'pass', findings: [] } })
    event(db, REVIEW_RECORDED, `${REVIEW_RECORDED}:same:1`, { cardId: CARD, pr: PR, head: HEAD, payload: { head: HEAD, verdict: 'changes', findings: ['same head'] } })
    const task = { queue: 'review' as const, cardId: CARD, pr: PR, head: HEAD }
    queueTask(db, TS, task)
    const lease = leaseQueued(db, TS, keyOf(task), 'worker:review:1')!
    expect(earlierChangesRounds(reviewReadingsOf(db, REVIEW_BUS), lease)).toEqual([{ head: OTHER_HEAD, key: `${REVIEW_RECORDED}:other:1`, findings: ['older'] }])
    db.close()
  })

  it('the last end of the window is the latest role.returned that names an end', () => {
    const db = openBus(':memory:')
    const ends = ['2026-11-20T09:00:00.000Z', '2026-11-20T11:00:00.000Z', '2026-11-20T10:00:00.000Z']
    ends.forEach((ts, at) => event(db, ROLE_RETURNED, `${ROLE_RETURNED}:${at}`, { ts, payload: { role: 'miko', ended: 'close' } }))
    event(db, ROLE_RETURNED, `${ROLE_RETURNED}:no-end`, { ts: '2026-11-20T12:00:00.000Z', payload: { role: 'miko' } })
    expect(lastWindowEnd(roleRepositoryOf(db, ROLE_BUS))).toBe('2026-11-20T11:00:00.000Z')
    db.close()
  })

  it('a second owner session of the window is judged only from the signs past its own event', () => {
    const db = openBus(':memory:')
    const at = (ms: number): string => new Date(Date.parse(TS) + ms).toISOString()
    observeRoleStop(roleRepositoryOf(db, ROLE_BUS), at(0), 'worker:miko:1', { role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason: 'context', raised: false })
    reduce(db, 'pending', busProjections())
    expect(roleToOwner(roleRepositoryOf(db, ROLE_BUS), at(10), 'worker:restart:w', THRESHOLDS)).toMatchObject({ role: 'miko' })
    reduce(db, 'pending', busProjections())
    expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, db, at(20), 'owner-session')).toBe(true)
    observeRoleStop(roleRepositoryOf(db, ROLE_BUS), at(10 * LEASE_MS), 'worker:miko:1', { role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason: 'context', raised: false })
    reduce(db, 'pending', busProjections())
    expect(roleToOwner(roleRepositoryOf(db, ROLE_BUS), at(10 * LEASE_MS + 10), 'worker:restart:w', THRESHOLDS)).toMatchObject({ role: 'miko' })
    reduce(db, 'pending', busProjections())
    expect((db.prepare(OWNED_ROLES).all() as unknown[]).length).toBe(1)
    expect(returnSilentRole(roleRepositoryOf(db, ROLE_BUS), at(12 * LEASE_MS), 'worker:restart:w')).toBeNull()
    expect(recordWindowHeartbeat(WINDOW_SESSION_BUS, db, at(12 * LEASE_MS), 'owner-session')).toBe(true)
    expect(returnSilentRole(roleRepositoryOf(db, ROLE_BUS), at(14 * LEASE_MS), 'worker:restart:w')).toEqual({ role: 'miko', handoff: '/handoff/miko.md', lastSign: at(12 * LEASE_MS) })
    db.close()
  })
})
