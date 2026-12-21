import type { MergeNodeParts } from '../../nodes/merge/merge-worker.js'
import type { DetectionMode, DetectionScope, QueuedTask } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { CARD_ADMITTED, MERGE_DONE, NODE_DETECTED, REVIEW_RECORDED, TASK_ENQUEUED } from '../../core/events.js'
import { FACTORY_WORKERS } from '../../core/factory-paths.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { mergeCandidates } from '../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { mergeScopeOf } from '../../nodes/merge/merge-worker.js'
import { MERGE_NODE } from '../../nodes/node-rows.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { prBodySha } from '../../ports/identifier-shapes.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { switchDetection, switchWorker, wantedLaunches } from '../../supervisor/workers.js'
import { busOnFakeStore, eventsStampOnFakeStore, fakeReviewLaunch, keyOf, MergeNodeOnFakeStore, nodeSupplyOnFakeStore, runSwitchedNodeOnFakeStore } from './bus-fake.js'
import { cardBody, sha } from './github-fake.js'
import { benchOrderTick, benchOverlaps, BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { RULES } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const MODE_READ = 'the mode of the launch was read'
const benches: MergeBench[] = []
const NO_PREFLIGHT = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)
const CARDS = cardTransitionsOnTheFake()
const MERGE_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(CARDS, pullRequests),
  verdict: { read: firstLiveVerdict, absent: noLiveVerdictLine },
  declared: MERGE_NODE,
  scopeOf: mergeScopeOf,
  candidates: (db: DatabaseSync, ts: string) => mergeCandidates(db, ts, RULES),
  executor: MergeExecutor,
  bus: BUS_CONTRACT,
  cards: CARDS,
  rules: RULES,
  overlaps: benchOverlaps,
  requiredCheck: () => requiredCheckOf(readAttachRecord),
  windowDecision: windowDecisionOfTheCard,
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
})

class ProbedMergeNode extends MergeNodeOnFakeStore {
  private calls = 0
  private failOnCall: number | null = null

  failOnNextCall(after: number): void {
    this.failOnCall = this.calls + after
  }

  protected override candidates(scope?: DetectionScope): QueuedTask[] {
    this.calls += 1
    if (this.calls === this.failOnCall)
      throw new Error('injected in the middle of a batch')
    return super.candidates(scope)
  }
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return made
}

function nodeOf(made: MergeBench, mode: DetectionMode = 'live'): ProbedMergeNode {
  const parts: MergeNodeParts = { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode, env: {} }
  return new ProbedMergeNode(MERGE_WIRING, parts)
}

async function once(node: MergeNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

async function modeOfTheMergeLaunch(root: string): Promise<DetectionMode> {
  const { args } = wantedLaunches(root, NO_PREFLIGHT).find(launch => launch.script === 'bus:merge')!
  const modes: DetectionMode[] = []
  const build = (_db: DatabaseSync, mode: DetectionMode): never => {
    modes.push(mode)
    throw new Error(MODE_READ)
  }
  const started = runSwitchedNodeOnFakeStore(openBus, STAMP, { argv: args, kind: 'merge', busPath: path.join(root, 'bus.db'), build }, { pause: async () => {} })
  await expect(started).rejects.toThrow(MODE_READ)
  return modes[0]!
}

function observedWithoutDeriveQueues(made: MergeBench): void {
  benchNetWatch(made.db, made.gitHub.client, made.clock.now).poll()
  reduce(made.db, 'pending', projectionsOnTheFake())
  benchOrderTick(made.db, made.clock).step()
}

function dependsOn(made: MergeBench, cardId: number, dependency: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'reducer', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [dependency] }, legacy: false })
}

function dependencyMerged(made: MergeBench, cardId: number, pr: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: MERGE_DONE, actor: 'worker:merge:worker-0', cardId, pr, head: sha('e'), dedupeKey: `${MERGE_DONE}:${pr}`, payload: { commit: sha('f'), rule: 'auto' }, legacy: false })
}

function mergeKey(pr: number): string {
  return keyOf({ queue: 'merge', cardId: pr + 100, pr, head: sha('a'), prBody: prBodySha(cardBody(pr)) })
}

function count(made: MergeBench, sql: string, ...args: (string | number)[]): number {
  return Number((made.db.prepare(sql).get(...args) as { n: number }).n)
}

function mergeTasks(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM tasks WHERE queue = 'merge' AND pr = ?`, pr)
}

function enqueuedOf(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.task_key') = ?`, TASK_ENQUEUED, mergeKey(pr))
}

function mergesOf(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM events WHERE type = ? AND pr = ?`, MERGE_DONE, pr)
}

function detectedOf(made: MergeBench, pr: number): Record<string, unknown>[] {
  return eventsOf(made.db, NODE_DETECTED).filter(payload => payload.key === mergeKey(pr))
}

type Order = 'node first' | 'deriveQueues first' | 'same tick'

const ORDERS: Order[] = ['node first', 'deriveQueues first', 'same tick']

describe('merge live', () => {
  it('a live merge node and deriveQueues on one db leave exactly one tasks row, one task.enqueued and one merge.done, with node.detected queued whichever ticks first', async () => {
    for (const order of ORDERS) {
      const made = bench()
      made.gitHub.open({ number: 980, review: 'success' })
      const node = nodeOf(made)
      if (order === 'node first') {
        observedWithoutDeriveQueues(made)
        await once(node)
        made.tick()
      }
      else if (order === 'deriveQueues first') {
        made.tick()
        await once(node)
      }
      else {
        observedWithoutDeriveQueues(made)
        const pass = once(node)
        made.tick()
        await pass
      }
      await once(node)
      made.tick()
      await once(node)

      expect(mergeTasks(made, 980), order).toBe(1)
      expect(enqueuedOf(made, 980), order).toBe(1)
      expect(mergesOf(made, 980), order).toBe(1)
      const detected = detectedOf(made, 980)
      expect(detected, order).toHaveLength(1)
      expect(detected[0]!.outcome, order).toBe('queued')
    }
  })

  it('a live merge node restarted mid-batch writes no second task, no second merge.done and one node.detected, queued by the restarted node', async () => {
    const made = bench()
    dependsOn(made, 826, 838)
    dependsOn(made, 827, 839)
    for (const pr of [726, 727])
      made.gitHub.open({ number: pr, review: 'success', body: cardBody(pr, 'auto') })
    made.tick()
    const node = nodeOf(made)
    await once(node)
    for (const pr of [726, 727])
      expect(mergeTasks(made, pr)).toBe(0)

    dependencyMerged(made, 838, 738)
    dependencyMerged(made, 839, 739)
    node.failOnNextCall(1)
    await expect(once(node)).rejects.toThrow('injected in the middle of a batch')
    for (const pr of [726, 727]) {
      expect(detectedOf(made, pr)).toEqual([])
      expect(mergeTasks(made, pr)).toBe(0)
    }

    made.tick()
    const restarted = nodeOf(made)
    await once(restarted)
    made.tick()
    await once(nodeOf(made))
    made.tick()
    await once(restarted)

    for (const pr of [726, 727]) {
      expect(mergeTasks(made, pr)).toBe(1)
      expect(enqueuedOf(made, pr)).toBe(1)
      expect(mergesOf(made, pr)).toBe(1)
      expect(detectedOf(made, pr).map(payload => payload.outcome)).toEqual(['queued'])
    }
  })

  it('after merge is switched from live back to shadow neither the node nor deriveQueues enqueues a merge', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-merge-switch-'))
    try {
      switchWorker(root, 'merge', true)
      expect(switchDetection(root, 'merge', true)).toEqual(['merge'])
      const switchedOn = await modeOfTheMergeLaunch(root)
      expect(switchedOn).toBe('live')

      const made = bench()
      made.gitHub.open({ number: 980, review: 'success' })
      observedWithoutDeriveQueues(made)
      await once(nodeOf(made, switchedOn))
      expect(detectedOf(made, 980).map(payload => payload.outcome)).toEqual(['queued'])

      expect(switchDetection(root, 'merge', false)).toEqual([])
      const switchedBack = await modeOfTheMergeLaunch(root)
      expect(switchedBack).toBe('shadow')
      const shadow = nodeOf(made, switchedBack)
      made.gitHub.open({ number: 981, review: 'success' })
      observedWithoutDeriveQueues(made)
      await once(shadow)
      expect(detectedOf(made, 981).map(payload => payload.via).sort()).toEqual(['event', 'tick'])
      expect(detectedOf(made, 981).filter(payload => 'outcome' in payload)).toEqual([])
      expect(mergeTasks(made, 981)).toBe(0)
      expect(enqueuedOf(made, 981)).toBe(0)

      made.tick()
      await once(shadow)
      expect(mergeTasks(made, 981)).toBe(0)
      expect(enqueuedOf(made, 981)).toBe(0)
      expect(mergesOf(made, 981)).toBe(0)
      expect(mergeTasks(made, 980)).toBe(1)
      expect(enqueuedOf(made, 980)).toBe(1)
      expect(mergesOf(made, 980)).toBe(1)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
