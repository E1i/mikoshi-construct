import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../../core/db.js'
import type { FreedArtifact } from '../../../nodes/close/artifact-lifetimes.js'
import type { CloseNodeParts } from '../../../nodes/close/close-worker.js'
import type { NodeOnBothBuses } from './shared.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { appendEvent, openBus } from '../../../core/db.js'
import { events } from '../../../core/events-query.js'
import { ARTIFACT_REMOVED, BOARD_ALARM, GHOST_LINE, MERGE_DONE, PR_CLOSED, writtenBeforeHistoryEnds } from '../../../core/events/events.js'
import * as leaseModule from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import * as queueModule from '../../../core/queue.js'
import { keyOf } from '../../../core/queue.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { Rejection } from '../../../core/stored.js'
import { alarmOverBudget, HOME_OVER_BUDGET, recordFreedArtifacts } from '../../../nodes/close/artifact-lifetimes.js'
import { CloseExecutor } from '../../../nodes/close/close-executor.js'
import { closeScopeOf } from '../../../nodes/close/close-worker.js'
import { recordEndedTrees } from '../../../nodes/close/ended-card-trees.js'
import { CLOSE_NODE } from '../../../nodes/node-rows.js'
import { WORKTREE_HOME_VARIABLE, worktreeHome } from '../../../ports/worktree-home.js'
import { CLOSE_BUS } from '../../../supervisor/composition.js'
import { closeCandidates } from '../../../supervisor/derive-queues.js'
import { CloseNode } from '../../nodes/nodes-over-their-bus.js'
import * as fakeModule from '../bus-fake.js'
import { closeRepositoriesOnTheFake } from '../close-detection.js'
import { cardTransitionsOnTheFake, BUS_CONTRACT as FAKE_CONTRACT, mergeBench } from '../merge-bench.js'
import { candidatesOnTheFake } from '../merge-detection.js'
import { ACTOR, at, CARD, event, HEAD, onPr, onTheFixedTime, OTHER_HEAD, scratchHome, SILENT_MS } from './shared.js'

export function closeCandidatesOnTheFake(db: DatabaseSync, ts: string): ReturnType<typeof closeCandidates> {
  return closeCandidates(candidatesOnTheFake(db), ts)
}

export function closeNodes(): NodeOnBothBuses {
  return { real: CloseNode, fake: fakeModule.CloseNodeOnFakeStore }
}

export function closeCases(): void {
  describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-parts-')
    const MERGE_CARDS = cardTransitionsOnTheFake()
    const FAKE_CLOSE = fakeModule.closeBusOnFakeStore(Rejection, { contract: FAKE_CONTRACT, readOnlyPortAt: fakeModule.readOnlyPortOnFakeStore(existsSync, FAKE_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })

    type KeepingNode = (parts: CloseNodeParts) => Pick<CloseNode, 'run'>
    const FAKE_CLOSING: KeepingNode = parts => new fakeModule.CloseNodeOnFakeStore({
      rejection: Rejection,
      supply: fakeModule.nodeSupplyOnFakeStore(MERGE_CARDS, pullRequests),
      declared: CLOSE_NODE,
      scopeOf: closeScopeOf,
      candidates: (db, ts) => closeCandidates(candidatesOnTheFake(db), ts),
      repositoriesOf: db => closeRepositoriesOnTheFake(FAKE_CLOSE, db),
      executor: CloseExecutor,
      recordEndedTrees,
      keeping: { recordFreed: recordFreedArtifacts, alarmOver: alarmOverBudget },
    }, parts)

    it('the close node frees the ended artifacts on every pass and measures the home once in its period, as the real one does', async () => {
      const FREED = '/home/probes/7-a/copy'
      const LEFT = '/home/probes/7-a/locked'
      const EVERY_PASSES = 2
      const root = scratch()
      const keptBy = async (built: KeepingNode): Promise<{ written: unknown, measured: number[], said: string[] }> => {
        const said: string[] = []
        vi.spyOn(console, 'error').mockImplementation(line => void said.push(String(line)))
        const bench = mergeBench()
        const measured: number[] = []
        let pass = 0
        const artifacts = (): FreedArtifact[] => {
          if (pass === 1)
            throw new Error('the sweep fell')
          return [{ kind: 'probes', path: FREED, left: null }, { kind: 'probes', path: LEFT, left: 'busy' }]
        }
        const sizes = (): { path: string, bytes: number }[] => {
          measured.push(pass)
          if (measured.length === 2)
            throw new Error('the home cannot be read')
          return [{ path: '/home/probes', bytes: 2000 }]
        }
        const node = built({ silentMs: SILENT_MS, db: bench.db, reported: () => 'run', clock: bench.clock.now, session: 'node-1', parking: path.join(root, 'parking'), mode: 'live', env: {}, trees: { remove: () => null }, artifacts, home: { path: '/home', budget: 1000, everyMs: EVERY_PASSES * TICK_MS, sizes } })
        for (; pass < 2 * EVERY_PASSES; pass += 1) {
          await node.run({ pause: async () => {}, signal: AbortSignal.abort() })
          bench.clock.advance(TICK_MS)
        }
        const written = [ARTIFACT_REMOVED, BOARD_ALARM].map(type => events(bench.db, { types: [type] }).map(({ ts, actor, dedupe_key: key, data }) => ({ ts, actor, key, data })))
        bench.close()
        return { written, measured, said }
      }
      const real = await keptBy(parts => new CloseNode(parts))
      expect(await keptBy(FAKE_CLOSING)).toEqual(real)
      const removed = expect.objectContaining({ data: expect.objectContaining({ path: FREED }) })
      expect(real).toEqual({
        written: [[removed, removed, removed], [expect.objectContaining({ data: expect.objectContaining({ reason: 'artifact_left', path: LEFT }) }), expect.objectContaining({ data: expect.objectContaining({ reason: HOME_OVER_BUDGET }) })]],
        measured: [0, 2],
        said: [expect.stringContaining('the sweep fell'), expect.stringContaining('the home cannot be read')],
      })
    })

    it('the close bus reads the merges, the leases, the history and the ghost lines as the real one does', () => {
      const file = path.join(scratch(), 'bus.db')
      const absent = path.join(scratch(), 'absent.db')
      const close = onPr('close', CARD, 40)
      const closedPr = (pr: number, payload: object, dedupeKey: string, type: string = PR_CLOSED): BusEvent => event({ type, dedupeKey, actor: 'netwatch', pr, payload })
      const steps: readonly ((db: DatabaseSync) => unknown)[] = [
        () => null,
        db => appendEvent(db, closedPr(40, { merged: false }, 'closed unmerged')),
        db => appendEvent(db, closedPr(40, { merged: true, commit: HEAD }, 'closed merged')),
        db => appendEvent(db, closedPr(40, { commit: OTHER_HEAD }, 'merged by the bus', MERGE_DONE)),
        db => appendEvent(db, closedPr(41, { merged: true, commit: 7 }, 'a commit of no text')),
        db => queueModule.queueTask(db, at(1), close),
        db => leaseModule.leaseQueued(db, at(2), keyOf(close), ACTOR),
        db => appendEvent(db, event({ type: 'path', dedupeKey: 'history', legacy: true, actor: null, ts: null, payload: { event: 'path', task: '7', ts: '2026-01-01T00:00:00.000Z' } })),
        db => appendEvent(db, event({ type: GHOST_LINE, dedupeKey: 'ghost', payload: { event: 'fall', card: CARD } })),
      ]
      const read = (bus: typeof FAKE_CLOSE, db: DatabaseSync): unknown => [
        [40, 41, 42].map(pr => [bus.mergeRecordOf(db, pr), bus.mergeCommitOf(db, pr)]),
        bus.leasedTasksOfCard(db, CARD).map(task => task.lease_until),
        bus.legacyHistory(db),
        [file, absent].map(each => [bus.ghostLines(each), bus.readOnlyPortAt(each)<number | null>(null, reading => bus.eventsOf(reading, {}).length)]),
      ]
      const db = openBus(file)
      const answers = steps.map((step) => {
        step(db)
        const real = read(CLOSE_BUS, db)
        expect(read(FAKE_CLOSE, db)).toEqual(real)
        return real
      })
      db.close()
      expect(answers.at(-1)).toEqual([
        [[{ commit: OTHER_HEAD }, OTHER_HEAD], [{ merged: true, commit: 7 }, null], [null, null]],
        [expect.any(String)],
        [expect.objectContaining({ task: '7' })],
        [[[{ event: 'fall', card: CARD }], expect.any(Number)], [[], null]],
      ])
      expect(existsSync(absent)).toBe(false)
      expect(FAKE_CLOSE.treeLeft).toBe(CLOSE_BUS.treeLeft)
      for (const env of [{}, { [WORKTREE_HOME_VARIABLE]: '/homes/trees' }])
        expect(FAKE_CLOSE.cardTreeRoots(env, '/b/bus.db', '/work/repo')).toEqual(CLOSE_BUS.cardTreeRoots(env, '/b/bus.db', '/work/repo'))
    })
  })
}
