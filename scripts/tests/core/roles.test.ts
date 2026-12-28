import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { ChainObservation } from '../../core/session/chain.js'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { OWNER_WAIT_CLOSED, REJECTED, ROLE_LEASED, ROLE_RAISE_FAILED, ROLE_RAISED, ROLE_RETURNED, ROLE_STOPPED, ROLE_TO_OWNER } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { roleStartQuestion } from '../../core/ports/bus-questions.js'
import { chainRepositoryOf } from '../../core/repositories/chain-repository.js'
import { roleRepositoryOf, rolesProjection, windowRoleRows } from '../../core/session/roles.js'
import { returnEndedRole, roleToOwner } from '../../nodes/restart/role.js'
import { busOnFakeStore, LEASE_MS, roleBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake } from '../bus/merge-bench.js'

const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const START = Date.parse('2026-12-23T10:00:00.000Z')
const at = (ms: number): string => new Date(START + ms).toISOString()

function roleEvent(ms: number, type: BusEventDraft['type'], payload: Record<string, unknown>): BusEventDraft {
  return { ts: at(ms), type, actor: 'worker:restart:w', cardId: null, pr: null, head: null, dedupeKey: `${type}:${ms}`, payload, legacy: false }
}

const stopped = (ms: number, role: string, reason: string): BusEventDraft => roleEvent(ms, ROLE_STOPPED, { role, handoff: `/handoff/${role}.md`, status: 'CONTINUE', reason, raised: false })

function rejectedTypes(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT json_extract(payload, '$.type') AS type FROM events WHERE type = ? ORDER BY id`).all(REJECTED).map(row => row.type)
}

describe('the role repository', () => {
  it('the role repository reads what the roles projection folded', () => {
    const db = openBus(':memory:')
    const roles = roleRepositoryOf(db, ROLE_BUS)
    expect(roles.rowOf('miko')).toBeUndefined()

    expect(roles.record(stopped(1, 'miko', 'context'))).toBe(true)
    expect(roles.record(stopped(1, 'miko', 'context'))).toBe(false)
    expect(roles.rowOf('miko')).toMatchObject({ role: 'miko', handoff: '/handoff/miko.md', state: 'stopped', reason: 'context', lease_gen: 0, lease_until: null })
    expect(roles.stoppedAtAThreshold(['context', 'spend']).map(row => row.role)).toEqual(['miko'])
    expect(roles.stoppedAtAThreshold(['spend'])).toEqual([])
    expect(roles.withTheOwner()).toEqual([])

    roles.record(roleEvent(2, ROLE_TO_OWNER, { role: 'miko', handoff: '/handoff/miko.md', detail: 'stopped', wait: null }))
    expect(roles.withTheOwner()).toEqual([roles.rowOf('miko')])
    expect(roles.stoppedAtAThreshold(['context', 'spend'])).toEqual([])

    roles.record(roleEvent(3, ROLE_RETURNED, { role: 'miko', handoff: '/handoff/miko.md', last_sign: at(3), ended: 'close' }))
    expect(roles.withTheOwner()).toEqual([])
    expect(roles.rowOf('miko')).toMatchObject({ state: 'stopped' })
    expect(roles.windowReturns().map(({ ts, data }) => ({ ts, ended: data?.ended }))).toEqual([{ ts: at(3), ended: 'close' }])

    roles.record(roleEvent(4, ROLE_LEASED, { role: 'miko', lease_gen: 1 }))
    expect(roles.rowOf('miko')).toMatchObject({ state: 'leased', lease_gen: 1, lease_until: at(4 + LEASE_MS) })
    roles.record(roleEvent(5, ROLE_RAISED, { role: 'miko', lease_gen: 1, pid: 42 }))
    expect(windowRoleRows(db)).toEqual([{ role: 'miko', status: 'CONTINUE', state: 'raised' }])
    db.close()
  })

  it('a role event of the retired Operator is skipped on a rebuild, with no row and no rejection', () => {
    const db = openBus(':memory:')
    const roles = roleRepositoryOf(db, ROLE_BUS)
    const ofTheOperator: [BusEventDraft['type'], Record<string, unknown>][] = [
      [ROLE_LEASED, { lease_gen: 1 }],
      [ROLE_RAISED, { lease_gen: 1, pid: 42 }],
      [ROLE_RAISE_FAILED, { lease_gen: 1 }],
      [ROLE_TO_OWNER, { handoff: '/handoff/operator.md', detail: 'stopped', wait: null }],
      [ROLE_RETURNED, { handoff: '/handoff/operator.md', last_sign: at(5) }],
    ]
    roles.append(stopped(0, 'operator', 'context'))
    ofTheOperator.forEach(([type, payload], index) => roles.append(roleEvent(index + 1, type, { role: 'operator', ...payload })))
    roles.append(stopped(10, 'miko', 'context'))
    reduce(db, 'pending', projectionsOnTheFake())
    expect(windowRoleRows(db)).toEqual([{ role: 'miko', status: 'CONTINUE', state: 'stopped' }])
    expect(rejectedTypes(db)).toEqual([])
    db.close()
  })

  it('a role event of a role that never existed is rejected', () => {
    const db = openBus(':memory:')
    roleRepositoryOf(db, ROLE_BUS).append(stopped(0, 'nobody', 'context'))
    reduce(db, 'pending', projectionsOnTheFake())
    expect(windowRoleRows(db)).toEqual([])
    expect(rejectedTypes(db)).toEqual([ROLE_STOPPED])
    db.close()
  })

  it('an appended event leaves the row as it was until the roles are reduced', () => {
    const db = openBus(':memory:')
    const roles = roleRepositoryOf(db, ROLE_BUS)
    expect(roles.append(stopped(0, 'miko', 'context'))).toBe(true)
    expect(roles.rowOf('miko')).toBeUndefined()
    ROLE_BUS.reduceRoles(db)
    expect(roles.rowOf('miko')).toMatchObject({ state: 'stopped' })
    db.close()
  })

  it('a returned window is a beat that answers a start wait, and is no sign of a live window', () => {
    const db = openBus(':memory:')
    const roles = roleRepositoryOf(db, ROLE_BUS)
    roles.record(stopped(0, 'miko', 'context'))
    expect(roleToOwner(roles, at(1), 'worker:restart:w', ['context'])).toMatchObject({ role: 'miko', wait: 'Q1' })
    const opened = roles.openedWaits()[0]!.id
    expect(roles.windowBeatsAfter(opened)).toEqual([])

    returnEndedRole(roles, at(2), 'worker:restart:w', 'miko', 'close')
    const [returned] = roles.windowReturns()
    expect(roles.windowBeatsAfter(opened)).toEqual([{ id: returned!.id, ts: at(2) }])
    expect(roles.windowSignsAfter(opened)).toEqual([])

    roleToOwner(roles, at(3), 'worker:restart:w', [])
    expect(roles.waitIdsClosedByAnEvent()).toEqual(['Q1'])
    db.close()
  })

  it('a wait is among the closed ones once its close is folded', () => {
    const db = openBus(':memory:')
    const roles = roleRepositoryOf(db, ROLE_BUS)
    const ask = { need: 'command', question: roleStartQuestion('miko stopped'), command: 'miko' } as const
    const [closed, open] = [roles.openOwnerAnswerWait(at(0), 'policy', ask), roles.openOwnerAnswerWait(at(1), 'policy', { ...ask, command: 'miko again' })]
    expect([closed, open]).toEqual(['Q1', 'Q2'])
    roles.append(roleEvent(2, OWNER_WAIT_CLOSED, { id: closed, answer: 'started' }))
    expect(roles.closedWaitIds()).toEqual([])
    reduce(db, 'pending', projectionsOnTheFake())
    expect(roles.closedWaitIds()).toEqual([closed])
    db.close()
  })
})

describe('the chain repository', () => {
  it('the chain repository names every observed directory once and in order, and reads its chain back', () => {
    const db = openBus(':memory:')
    const chains = chainRepositoryOf(db, { ...BUS_CONTRACT, ...ROLE_BUS })
    const chain = (lane: string, cardId: number): ChainObservation => ({ dir: `/shift/${lane}`, parking: `/parking/${lane}`, cardId, sha: 'a'.repeat(40), pid: 42, leader: null, boundary: false, state: 'running' })
    expect(chains.dirsOnTheBus()).toEqual([])
    chains.observe(at(0), 'worker:chain:s', chain('lane-2', 8))
    chains.observe(at(1), 'worker:chain:s', chain('lane-1', 7))
    chains.observe(at(2), 'worker:chain:s', { ...chain('lane-2', 8), boundary: true })
    expect(chains.dirsOnTheBus()).toEqual(['/shift/lane-1', '/shift/lane-2'])
    expect(chains.ofDir('/shift/lane-2')).toMatchObject({ card_id: 8, boundary: 1 })
    expect(chains.ofCard(7)).toMatchObject({ dir: '/shift/lane-1' })
    expect(chains.ofDir('/shift/lane-3')).toBeUndefined()
    db.close()
  })
})
