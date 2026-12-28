import type { Board } from '../../window/board.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { roleRepositoryOf, rolesProjection } from '../../core/session/roles.js'
import { observeRoleStop } from '../../nodes/restart/role.js'
import { FRESH_MS, readBoard } from '../../window/board.js'
import { busOnFakeStore, LEASE_MS, reportBusOnFakeStore, roleBusOnFakeStore, windowBoardReadsOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake, WINDOW_BOARD_PARTS } from '../bus/merge-bench.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const boardReads = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: () => [] })
const PROJECTIONS = projectionsOnTheFake()
const REPORTED = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }
const NOW = Date.parse('2026-12-26T10:00:00.000Z')
const ago = (ms: number): string => new Date(NOW - ms).toISOString()
const STOPPED_AT = ago(2 * FRESH_MS)

let db: DatabaseSync

beforeEach(() => {
  db = openBus(':memory:')
})

afterEach(() => {
  db.close()
})

function boardNow(): Board {
  return readBoard({ bus: boardReads(db), now: new Date(NOW), watched: [], leaseOrders: {}, projections: REPORTED, pulls: [] })
}

function windowBeat(ts: string): void {
  appendEvent(db, { ts, type: WINDOW_HEARTBEAT, actor: 'worker:window:tab-1', cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:${ts}`, payload: { session: 'tab-1' }, legacy: false })
}

function mikoStopped(): void {
  observeRoleStop(roleRepositoryOf(db, ROLE_BUS), STOPPED_AT, 'worker:miko:7', { role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason: 'context', raised: false })
}

describe('the health of the window on the board', () => {
  it('names Miko and no Operator, and the window is the health of Miko', () => {
    const board = boardNow()
    expect(board.health.map(component => component.name)).toEqual(['Miko'])
    expect(board.window).toEqual(board.health[0])
  })

  it('a window whose last sign is as old as the freshness limit is alive, though the record of miko says stopped', () => {
    mikoStopped()
    windowBeat(ago(FRESH_MS))
    expect(boardNow().window).toEqual({ name: 'Miko', health: 'alive', lastSign: ago(FRESH_MS), why: 'a fresh event of the window' })
  })

  it('a window whose last sign is older than the limit is what the record of miko says', () => {
    mikoStopped()
    windowBeat(ago(FRESH_MS + 1))
    expect(boardNow().window).toEqual({ name: 'Miko', health: 'down', lastSign: STOPPED_AT, why: 'stopped' })
  })

  it('a window with no sign at all is what the record of miko says', () => {
    mikoStopped()
    expect(boardNow().window).toEqual({ name: 'Miko', health: 'down', lastSign: STOPPED_AT, why: 'stopped' })
  })

  it('a window with no sign and no record of miko is unknown', () => {
    expect(boardNow().window).toEqual({ name: 'Miko', health: 'unknown', lastSign: null, why: 'no role record in bus.db' })
  })
})
