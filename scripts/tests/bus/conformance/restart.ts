import type { DatabaseSync } from 'node:sqlite'
import type { RestartRun, RestartStep } from '../../../nodes/restart/restart-worker.js'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CHECK_MS } from '../../../core/cadence.js'
import { cardReadsOf } from '../../../core/card-reads.js'
import { appendEvent, openBus } from '../../../core/db.js'
import { events } from '../../../core/events-query.js'
import { SESSION_HEARTBEAT, TASK_EXPIRED, WORKER_STARTED } from '../../../core/events.js'
import * as leaseModule from '../../../core/lease.js'
import * as prReadings from '../../../core/pr-readings.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import * as queueModule from '../../../core/queue.js'
import { keyOf } from '../../../core/queue.js'
import { chainRepositoryOf } from '../../../core/repositories/chain-repository.js'
import { roleRepositoryOf, rolesProjection } from '../../../core/roles.js'
import { Rejection } from '../../../core/stored.js'
import { RestartExecutor } from '../../../nodes/restart/restart-executor.js'
import { restartRepositoriesOf, restartStepLine, RestartWorker, runRestartWorker } from '../../../nodes/restart/restart-root.js'
import * as roleModule from '../../../nodes/restart/role.js'
import { SWITCH_FLAG } from '../../../ports/bus-process-flags.js'
import { openComposedBus } from '../../../supervisor/composition.js'
import { restartSource } from '../../../supervisor/derive-queues.js'
import { THRESHOLDS } from '../../../window/eddies-measure.js'
import * as fakeModule from '../bus-fake.js'
import { cardTransitionsOnTheFake, BUS_CONTRACT as FAKE_CONTRACT } from '../merge-bench.js'
import { RULES as FAKE_RULES } from '../merge-detection.js'
import { answerOf, at, CARD, event, FAKE_SUPPLY, FAKE_TASK_BUS, HEAD, NOW, onTheFixedTime, scratchHome, SILENT_MS, START, task } from './shared.js'

export function restartSourceOnTheFake(): ReturnType<typeof restartSource> {
  return restartSource(prReadings, FAKE_RULES)
}

export function restartCases(): void {
  describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-parts-')
    const FAKE_RESTART = { rejection: Rejection, contract: FAKE_CONTRACT, roles: fakeModule.roleBusOnFakeStore(Rejection, rolesProjection(leaseModule.LEASE_MS)), role: roleModule, repositories: { cardReadsOf, chainRepositoryOf, roleRepositoryOf }, executor: RestartExecutor, cards: cardTransitionsOnTheFake(), pullRequests, thresholds: THRESHOLDS }
    const NO_PROCESS = { commandLine: () => null, signalGroup: () => {} }

    it('the restart worker says every step in the words of the real one', () => {
      const steps: readonly RestartStep[] = [
        { kind: 'idle' },
        { kind: 'locked' },
        { kind: 'dead_chains', chains: [{ dir: '/shift/1', cardId: 7, state: 'stopped' }, { dir: '/shift/2', cardId: 8, state: 'fault' }] },
        { kind: 'returned', role: 'miko', handoff: '/handoff/miko.md', lastSign: NOW },
        { kind: 'to_owner', role: 'operator', handoff: '/handoff/operator.md', detail: 'stopped at a threshold', wait: null },
        { kind: 'to_owner', role: 'miko', handoff: '/handoff/miko.md', detail: 'stopped at a threshold', wait: 'Q1' },
        ...[true, false].map(cardStopped => ({ kind: 'handed' as const, taskKey: 'restart:7', dir: '/shift/1', cardId: 7, cardStopped })),
        { kind: 'waiting', taskKey: 'restart:7', dir: '/shift/1', why: 'not_at_boundary' },
        { kind: 'fenced', taskKey: 'restart:7' },
        { kind: 'denied', taskKey: 'restart:7', reason: 'stop_failed', detail: 'kill EPERM', next: 'queued' },
      ]
      const real = steps.map(restartStepLine)
      expect(steps.map(fakeModule.restartStepLineOnFakeStore(CHECK_MS))).toEqual(real)
      expect(real.map(line => line === null)).toEqual(steps.map(step => step.kind === 'idle'))
    })

    it('the restart worker records its start once, tells a lock and runs until it is stopped, as the real one does', async () => {
      interface Stepping { step: () => RestartStep }
      const stepped = (built: (parts: fakeModule.FakeRestartParts) => Stepping): unknown => {
        const file = path.join(scratch(), 'bus.db')
        const [db, holder] = [openComposedBus(file), openBus(file)]
        db.exec('PRAGMA busy_timeout = 0')
        const worker = built({ db, processes: NO_PROCESS, launchSwitchedOn: () => false, clock: () => new Date(NOW), session: 's1', silentMs: SILENT_MS, self: { pid: 21, started: at(-5) } })
        holder.exec('BEGIN IMMEDIATE')
        const locked = worker.step()
        holder.exec('COMMIT')
        const free = [worker.step(), worker.step()]
        const starts = events(db, { types: [WORKER_STARTED] }).map(({ actor, data }) => ({ actor, pid: data?.pid, started: data?.started }))
        db.close()
        holder.close()
        const broken = answerOf(() => worker.step())
        return { locked, free, starts, broken: (broken as { message: string }).message }
      }
      const real = stepped(({ db, silentMs, ...parts }) => new RestartWorker({ ...parts, ...restartRepositoriesOf(db, silentMs) }))
      expect(stepped(parts => new fakeModule.RestartWorkerOnFakeStore(FAKE_RESTART, parts))).toEqual(real)
      expect(real).toEqual({ locked: { kind: 'locked' }, free: [{ kind: 'idle' }, { kind: 'idle' }], starts: [{ actor: 'worker:restart:s1', pid: 21, started: at(-5) }], broken: expect.stringContaining('not open') })

      const ran = async (run: (argv: string[], parts: RestartRun) => Promise<number>): Promise<unknown> => {
        const busPath = path.join(scratch(), 'bus.db')
        openBus(busPath).close()
        const said = vi.spyOn(console, 'log').mockImplementation(() => {})
        const pauses: number[] = []
        const pause = async (ms: number): Promise<void> => {
          pauses.push(ms)
          if (pauses.length === 2)
            throw new Error('stopped')
        }
        const parts = { busPath, processes: NO_PROCESS, launchSwitchedOn: () => false, session: 's1', pause }
        const off = await run([], parts)
        const stopped = await run([SWITCH_FLAG], parts).catch((error: Error) => error.message)
        const lines = said.mock.calls.splice(0).map(([line]) => String(line).replace(busPath, 'BUS'))
        return { off, stopped, pauses, lines }
      }
      const realRun = await ran(runRestartWorker)
      expect(await ran((argv, parts) => fakeModule.runRestartOnFakeStore({ ...FAKE_RESTART, open: FAKE_TASK_BUS.openBus, silentMs: SILENT_MS, cadence: FAKE_SUPPLY.cadence }, argv, parts))).toEqual(realRun)
      expect(realRun).toMatchObject({ off: 0, stopped: 'stopped', pauses: [CHECK_MS, CHECK_MS], lines: [expect.stringContaining('switched off'), expect.stringContaining('worker:restart:s1')] })
    })

    const REAL_AND_FAKE_RESTART = [
      { side: 'real', repositoriesOf: restartRepositoriesOf, workerOf: ({ db, silentMs, ...parts }: fakeModule.FakeRestartParts) => new RestartWorker({ ...parts, ...restartRepositoriesOf(db, silentMs) }) },
      { side: 'fake', repositoriesOf: (db: DatabaseSync, silentMs: number) => fakeModule.restartRepositoriesOnFakeStore(FAKE_RESTART, db, silentMs), workerOf: (parts: fakeModule.FakeRestartParts) => new fakeModule.RestartWorkerOnFakeStore(FAKE_RESTART, parts) },
    ] as const
    const restartPartsAt = (db: DatabaseSync, ts: string): fakeModule.FakeRestartParts => ({ db, processes: NO_PROCESS, launchSwitchedOn: () => false, clock: () => new Date(ts), session: 's1', silentMs: SILENT_MS, self: { pid: 21, started: at(-5) } })

    it.each(REAL_AND_FAKE_RESTART)('the $side restart worker expires the lapsed lease of another worker and takes its task', ({ workerOf }) => {
      const db = openComposedBus(':memory:')
      const restart = task('restart', CARD, { head: HEAD })
      queueModule.queueTask(db, NOW, restart)
      const lost = leaseModule.leaseQueued(db, NOW, keyOf(restart), 'worker:restart:lost')!
      const inTheLease = new Date(START + leaseModule.LEASE_MS - 1).toISOString()
      const pastTheLease = new Date(START + leaseModule.LEASE_MS + 1).toISOString()

      expect(workerOf(restartPartsAt(db, inTheLease)).step()).toEqual({ kind: 'idle' })
      expect(workerOf(restartPartsAt(db, pastTheLease)).step()).toMatchObject({ kind: 'denied', taskKey: lost.taskKey, reason: 'no_chain' })
      expect(events(db, { types: [TASK_EXPIRED] }).map(({ ts, data }) => ({ ts, reason: data?.reason }))).toEqual([{ ts: pastTheLease, reason: leaseModule.LEASE_EXPIRED }])
      db.close()
    })

    it.each(REAL_AND_FAKE_RESTART.flatMap(sides => ['context', 'spend'].map(reason => ({ ...sides, reason }))))('the $side restart worker hands a role stopped at the $reason threshold to the owner', ({ repositoriesOf, workerOf, reason }) => {
      const db = openComposedBus(':memory:')
      roleModule.observeRoleStop(repositoriesOf(db, SILENT_MS).roles, NOW, 'worker:miko:7', { role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason, raised: false })
      expect(workerOf(restartPartsAt(db, at(1))).step()).toMatchObject({ kind: 'to_owner', role: 'miko', handoff: '/handoff/miko.md', wait: 'Q1' })
      db.close()
    })

    it.each(REAL_AND_FAKE_RESTART)('the last failure of a $side restart task waits while its holder beat within the silence and stops it after', ({ repositoriesOf }) => {
      const lastFailureAt = (minute: number): unknown => {
        const db = openComposedBus(':memory:')
        const restart = task('restart', CARD, { head: HEAD })
        const { tasks } = repositoriesOf(db, SILENT_MS)
        const failed = (ts: string): unknown => tasks.fail(ts, leaseModule.leaseQueued(db, ts, keyOf(restart), 'worker:restart:s1')!, { reason: 'stop_failed', withdraw: false }, [])
        queueModule.queueTask(db, NOW, restart)
        appendEvent(db, event({ type: SESSION_HEARTBEAT, dedupeKey: 'beat', ts: NOW, cardId: CARD, payload: { task_key: keyOf(restart), lease_gen: 1 } }))
        const answers = [...Array.from({ length: queueModule.FAILURES_TO_STOP - 1 }, () => failed(at(1))), failed(at(minute))]
        db.close()
        return answers.at(-1)
      }
      const silentMinutes = SILENT_MS / 60_000
      expect([lastFailureAt(silentMinutes - 1), lastFailureAt(silentMinutes + 1)]).toEqual(['queued', 'stopped'])
    })
  })
}
