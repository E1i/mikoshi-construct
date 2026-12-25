import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { roleStartQuestion } from '../../core/bus-questions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { CARD_STOPPED, ROLE_LEASED, ROLE_RAISE_FAILED, ROLE_RAISED, ROLE_TO_OWNER } from '../../core/events.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { chainRepositoryOf } from '../../core/repositories/chain-repository.js'
import { roleRepositoryOf, rolesProjection } from '../../core/roles.js'
import { Rejection } from '../../core/stored-event.js'
import * as restartExecutor from '../../nodes/restart/restart-executor.js'
import * as restartWorker from '../../nodes/restart/restart-worker.js'
import * as role from '../../nodes/restart/role.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { THRESHOLDS } from '../../window/eddies-measure.js'
import { claimLoop, recordLoopEnded } from '../../window/loop.js'
import { recordWindowHeartbeat } from '../../window/window-heartbeat.js'
import { requestFromWindow } from '../../window/window-requests.js'
import { busOnFakeStore, LEASE_MS, RestartWorkerOnFakeStore, roleBusOnFakeStore, sessionBusOnFakeStore, watchBusOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS } from './merge-bench.js'

const { ownerWait: openOwnerWait } = LAUNCH_BUS
const { openBus, projectionDump, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const { recordBeat } = sessionBusOnFakeStore(DatabaseSync, Rejection, {})
const WINDOW_SESSION_BUS = { ...watchBusOnFakeStore(DatabaseSync, Rejection, existsSync), inTransaction: ROLE_BUS.inTransaction, recordBeat }
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const RESTART_ROOT = readFileSync(path.resolve(import.meta.dirname, '../../nodes/restart/restart-root.ts'), 'utf8')
const ROOT_LINE_OF_A_ROLE_GIVEN_TO_THE_OWNER = [
  '  if (step.kind === \'to_owner\')',
  // eslint-disable-next-line no-template-curly-in-string
  '    return `${PREFIX}${relaunchKey(step.role)}: to the owner${step.wait === null ? \' with no wait\' : ` as owner wait ${step.wait}`}: ${step.detail}`',
].join('\n')

const MIKO_HANDOFF = '/handoff/miko.md'
const START = Date.parse('2026-10-22T10:00:00.000Z')
const RAISE_EVENTS = [ROLE_LEASED, ROLE_RAISED, ROLE_RAISE_FAILED, CARD_STOPPED]

function roleBus() {
  const root = mkdtempSync(path.join(tmpdir(), 'role-wait-'))
  const db = openBus(path.join(root, 'bus.db'))
  let now = START
  const worker = new RestartWorkerOnFakeStore({ rejection: Rejection, contract: BUS_CONTRACT, roles: ROLE_BUS, role, repositories: { cardReadsOf, chainRepositoryOf, roleRepositoryOf }, executor: restartExecutor.RestartExecutor, cards: cardTransitionsOnTheFake(), pullRequests, thresholds: THRESHOLDS }, { silentMs: SILENT_MS, db, processes: { commandLine: () => null, signalGroup: () => {} }, launchSwitchedOn: () => false, clock: () => new Date(now), session: 'worker-1' })
  return {
    db,
    worker,
    at: (): string => new Date(now).toISOString(),
    advance: (ms: number): void => {
      now += ms
    },
    stopMiko: (): void => {
      role.observeRoleStop(roleRepositoryOf(db, ROLE_BUS), new Date(now).toISOString(), 'worker:miko:7', { role: 'miko', handoff: MIKO_HANDOFF, status: 'CONTINUE', reason: 'context', raised: false })
    },
    close: (): void => {
      db.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

function countOf(db: DatabaseSync, types: string[]): number {
  return (db.prepare(`SELECT count(*) AS n FROM events WHERE type IN (${types.map(() => '?').join(', ')})`).get(...types) as { n: number }).n
}

function waits(db: DatabaseSync): unknown[] {
  return db.prepare('SELECT id, need, command, state FROM owner_waits ORDER BY id').all()
}

describe('a role stopped at a threshold', () => {
  it('an owner question is a wait in the bus and nothing is raised into the handoff', () => {
    const bus = roleBus()
    bus.stopMiko()

    const step = bus.worker.step()
    expect(step).toMatchObject({ kind: 'to_owner', role: 'miko', handoff: MIKO_HANDOFF, wait: 'Q1' })
    expect(RESTART_ROOT).toContain(ROOT_LINE_OF_A_ROLE_GIVEN_TO_THE_OWNER)
    expect(bus.worker.step()).toEqual({ kind: 'idle' })
    reduce(bus.db, 'pending', busProjections())
    expect(waits(bus.db)).toEqual([{ id: 'Q1', need: 'command', command: 'miko', state: 'open' }])
    expect(countOf(bus.db, RAISE_EVENTS)).toBe(0)
    expect(bus.db.prepare(`SELECT count(*) AS n FROM events WHERE type = 'reducer.rejected'`).get()).toEqual({ n: 0 })
    const live = projectionDump(bus.db)
    reduce(bus.db, 'pending', busProjections())
    expect(projectionDump(bus.db)).toBe(live)
    bus.close()
  })

  it('no raise into handoff/miko.md is left in the bus', () => {
    for (const raise of ['leaseRole', 'raiseRole', 'failRaise', 'assertRoleHeld', 'RAISES_PER_HANDOFF'])
      expect(Object.keys(role)).not.toContain(raise)
    expect(Object.keys(restartWorker)).not.toContain('roleLauncher')
    expect(RESTART_ROOT).not.toContain('roleLauncher')
    expect(Object.getOwnPropertyNames(restartExecutor.RestartExecutor.prototype)).not.toContain('relaunch')

    const bus = roleBus()
    bus.stopMiko()
    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', wait: 'Q1' })
    requestFromWindow(WINDOW_REQUEST_BUS, bus.db, bus.at(), 'owner-session', { kind: 'status' })
    bus.advance(LEASE_MS + 1)
    expect(bus.worker.step()).toMatchObject({ kind: 'returned', role: 'miko' })
    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', role: 'miko', wait: 'Q2' })
    for (let tick = 0; tick < 5; tick += 1) {
      bus.advance(LEASE_MS + 1)
      bus.worker.step()
    }
    reduce(bus.db, 'pending', busProjections())
    expect(countOf(bus.db, RAISE_EVENTS)).toBe(0)
    expect(waits(bus.db)).toEqual([{ id: 'Q1', need: 'command', command: 'miko', state: 'closed' }, { id: 'Q2', need: 'command', command: 'miko', state: 'open' }])
    bus.close()
  })

  it('a window heartbeat after Q3 closes Q3', () => {
    const bus = roleBus()
    bus.stopMiko()
    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', role: 'miko', wait: 'Q1' })
    bus.advance(1_000)
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, bus.at(), 'tab-1', { mode: 'tab' })
    const beat = bus.at()
    bus.advance(1_000)

    expect(bus.worker.step()).toEqual({ kind: 'idle' })
    reduce(bus.db, 'pending', busProjections())
    expect(bus.db.prepare('SELECT id, state, answer FROM owner_waits').all()).toEqual([{ id: 'Q1', state: 'closed', answer: `the window beat again at ${beat}` }])
    expect(bus.worker.step()).toEqual({ kind: 'idle' })
    expect(countOf(bus.db, ['owner.wait.closed'])).toBe(1)
    bus.close()
  })

  it('a start wait opened before the cut-over with the checkout\'s pnpm miko closes on a window heartbeat like one that names the miko bin', () => {
    const bus = roleBus()
    const legacy = openOwnerWait(bus.db, bus.at(), 'policy', { need: 'command', question: roleStartQuestion('miko stopped at its context threshold'), command: 'pnpm miko' })
    reduce(bus.db, 'pending', busProjections())
    bus.advance(1_000)
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, bus.at(), 'tab-1', { mode: 'tab' })
    const beat = bus.at()
    bus.advance(1_000)

    bus.worker.step()
    reduce(bus.db, 'pending', busProjections())
    expect(bus.db.prepare('SELECT id, state, answer FROM owner_waits').all()).toEqual([{ id: legacy, state: 'closed', answer: `the window beat again at ${beat}` }])
    bus.close()
  })

  it('a stopped Operator goes to the owner with no wait, since the bus names no action for it', () => {
    const bus = roleBus()
    role.observeRoleStop(roleRepositoryOf(bus.db, ROLE_BUS), bus.at(), 'worker:operator:7', { role: 'operator', handoff: '/handoff/operator.md', status: 'CONTINUE', reason: 'spend', raised: false })

    const step = bus.worker.step()
    expect(step).toMatchObject({ kind: 'to_owner', role: 'operator', wait: null })
    expect(RESTART_ROOT).toContain(ROOT_LINE_OF_A_ROLE_GIVEN_TO_THE_OWNER)
    reduce(bus.db, 'pending', busProjections())
    expect(waits(bus.db)).toEqual([])
    expect(countOf(bus.db, RAISE_EVENTS)).toBe(0)
    bus.close()
  })

  it('a role that stopped for a reason other than context or spend never goes to the owner', () => {
    for (const reason of ['done', 'core']) {
      const bus = roleBus()
      role.observeRoleStop(roleRepositoryOf(bus.db, ROLE_BUS), bus.at(), 'worker:miko:7', { role: 'miko', handoff: MIKO_HANDOFF, status: 'CONTINUE', reason, raised: false })
      role.observeRoleStop(roleRepositoryOf(bus.db, ROLE_BUS), bus.at(), 'worker:operator:7', { role: 'operator', handoff: '/handoff/operator.md', status: 'CONTINUE', reason, raised: false })

      expect(bus.worker.step()).toEqual({ kind: 'idle' })
      expect(countOf(bus.db, [ROLE_TO_OWNER])).toBe(0)
      bus.close()
    }
  })

  it('a role stopped at its threshold under a live pnpm miko loop opens no Q3', () => {
    const bus = roleBus()
    claimLoop(WINDOW_SESSION_BUS, bus.db, 4242, new Date(bus.at()))
    bus.advance(60_000)
    bus.stopMiko()

    expect(bus.worker.step()).toEqual({ kind: 'idle' })
    reduce(bus.db, 'pending', busProjections())
    expect(waits(bus.db)).toEqual([])
    expect(countOf(bus.db, [ROLE_TO_OWNER])).toBe(0)
    bus.close()
  })

  it('a role stopped at its threshold with a live tab heartbeat opens no Q3', () => {
    const bus = roleBus()
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, bus.at(), 'tab-1', { mode: 'tab' })
    bus.advance(60_000)
    bus.stopMiko()

    expect(bus.worker.step()).toEqual({ kind: 'idle' })
    reduce(bus.db, 'pending', busProjections())
    expect(waits(bus.db)).toEqual([])
    expect(countOf(bus.db, [ROLE_TO_OWNER])).toBe(0)
    bus.close()
  })

  it('a role stopped at its threshold with no live window of either mode still opens the start question', () => {
    const bus = roleBus()
    claimLoop(WINDOW_SESSION_BUS, bus.db, 4242, new Date(bus.at()))
    recordLoopEnded(WINDOW_SESSION_BUS, bus.db, 4242, new Date(bus.at()))
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, bus.at(), 'tab-1', { mode: 'tab' })
    bus.advance(SILENT_MS + 1)
    bus.stopMiko()

    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', role: 'miko', wait: 'Q1' })
    reduce(bus.db, 'pending', busProjections())
    expect(waits(bus.db)).toEqual([{ id: 'Q1', need: 'command', command: 'miko', state: 'open' }])
    bus.close()
  })

  it('a fresh tab heartbeat from a window that ended before the stop holds back no start question', () => {
    const bus = roleBus()
    bus.stopMiko()
    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', role: 'miko' })
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, bus.at(), 'tab-1', { mode: 'tab' })
    bus.advance(1_000)
    expect(role.returnEndedRole(roleRepositoryOf(bus.db, ROLE_BUS), bus.at(), 'worker:miko:7', 'miko', 'close')).toMatchObject({ role: 'miko' })
    bus.advance(1_000)

    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', role: 'miko' })
    bus.close()
  })

  it('a live window holds back only the start question: a stopped Operator still goes to the owner', () => {
    const bus = roleBus()
    recordWindowHeartbeat(WINDOW_SESSION_BUS, bus.db, bus.at(), 'tab-1', { mode: 'tab' })
    bus.stopMiko()
    role.observeRoleStop(roleRepositoryOf(bus.db, ROLE_BUS), bus.at(), 'worker:operator:7', { role: 'operator', handoff: '/handoff/operator.md', status: 'CONTINUE', reason: 'spend', raised: false })

    expect(bus.worker.step()).toMatchObject({ kind: 'to_owner', role: 'operator', wait: null })
    expect(bus.worker.step()).toEqual({ kind: 'idle' })
    bus.close()
  })
})
