import type { Reviewer } from '../../nodes/review/reviewer.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { DetectionMode, DetectionScope, QueuedTask } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { NODE_DETECTED, REVIEW_RECORDED, TASK_ENQUEUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { REVIEW_NODE } from '../../nodes/node-rows.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionsOnTheCard, reviewScopeOf, stepLine } from '../../nodes/review/review-worker.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { prBodySha } from '../../ports/identifier-shapes.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { switchDetection, switchWorker, wantedLaunches } from '../../supervisor/workers.js'
import { busOnFakeStore, eventsStampOnFakeStore, fakeReviewLaunch, nodeSupplyOnFakeStore, reviewExecutorBusOnFakeStore, ReviewNodeOnFakeStore, runSwitchedNodeOnFakeStore, taskKey } from './bus-fake.js'
import { cardBody } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { candidatesOnTheFake } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const CARDS = cardTransitionsOnTheFake()
const REVIEW_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(CARDS, pullRequests),
  declared: REVIEW_NODE,
  scopeOf: reviewScopeOf,
  candidates: (db: DatabaseSync, ts: string) => reviewCandidates(candidatesOnTheFake(db), ts),
  review: { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: CARDS, pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha },
  lineOf: stepLine,
}
const MODE_READ = 'the mode of the launch was read'
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })

const benches: MergeBench[] = []
const NO_PREFLIGHT = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
})

const passing: Reviewer = async lease => ({ verdict: 'pass', findings: [], session: `reviewer-${lease.pr}` })

class ProbedReviewNode extends ReviewNodeOnFakeStore {
  private calls = 0
  private failOnCall: number | null = null

  failOnNextCall(after: number): void {
    this.failOnCall = this.calls + after
  }

  protected override before(): void {}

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
  return made
}

function nodeOf(made: MergeBench, mode: DetectionMode = 'live'): ProbedReviewNode {
  return new ProbedReviewNode(REVIEW_WIRING, { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, publish: made.gitHub.publish, reviewer: passing, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'node-1', mode, env: {}, isolation: sandboxed })
}

async function once(node: ReviewNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

async function modeOfTheReviewLaunch(root: string): Promise<DetectionMode> {
  const { args } = wantedLaunches(root, NO_PREFLIGHT, [], new Date()).find(launch => launch.script === 'bus:review')!
  const modes: DetectionMode[] = []
  const build = (_db: DatabaseSync, mode: DetectionMode): never => {
    modes.push(mode)
    throw new Error(MODE_READ)
  }
  const started = runSwitchedNodeOnFakeStore(openBus, STAMP, { argv: args, kind: 'review', busPath: path.join(root, 'bus.db'), build }, { pause: async () => {} })
  await expect(started).rejects.toThrow(MODE_READ)
  return modes[0]!
}

function observedWithoutDeriveQueues(made: MergeBench): void {
  benchNetWatch(made.db, made.gitHub.client, made.clock.now).poll()
  reduce(made.db, 'pending', projectionsOnTheFake())
}

function headOf(pr: number): string {
  return pr.toString(16).padStart(40, '0')
}

function openGreen(made: MergeBench, pr: number): void {
  made.gitHub.open({ number: pr, head: headOf(pr) })
}

function reviewKey(pr: number): string {
  return taskKey({ queue: 'review', cardId: pr + 100, pr, head: headOf(pr), input: { prBody: prBodySha(cardBody(pr)), cardBody: null } })
}

function count(made: MergeBench, sql: string, ...args: (string | number)[]): number {
  return Number((made.db.prepare(sql).get(...args) as { n: number }).n)
}

function reviewTasks(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM tasks WHERE queue = 'review' AND pr = ?`, pr)
}

function enqueuedOf(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.task_key') = ?`, TASK_ENQUEUED, reviewKey(pr))
}

function reviewsOf(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM events WHERE type = ? AND pr = ?`, REVIEW_RECORDED, pr)
}

function detectedOf(made: MergeBench, pr: number): Record<string, unknown>[] {
  return eventsOf(made.db, NODE_DETECTED).filter(payload => payload.key === reviewKey(pr))
}

type Order = 'node first' | 'deriveQueues first' | 'same tick'

const ORDERS: Order[] = ['node first', 'deriveQueues first', 'same tick']

describe('review live', () => {
  it('a live review node and deriveQueues on one db leave exactly one tasks row, one task.enqueued and one review.recorded, with node.detected queued whichever ticks first', async () => {
    for (const order of ORDERS) {
      const made = bench()
      openGreen(made, 980)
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

      expect(reviewTasks(made, 980), order).toBe(1)
      expect(enqueuedOf(made, 980), order).toBe(1)
      expect(reviewsOf(made, 980), order).toBe(1)
      const detected = detectedOf(made, 980)
      expect(detected, order).toHaveLength(1)
      expect(detected[0]!.outcome, order).toBe('queued')
    }
  })

  it('a live review node restarted mid-batch writes no second task, no second review.recorded and one node.detected, queued by the restarted node', async () => {
    const made = bench()
    const node = nodeOf(made)
    await once(node)

    for (const pr of [981, 982])
      openGreen(made, pr)
    observedWithoutDeriveQueues(made)
    node.failOnNextCall(1)
    await expect(once(node)).rejects.toThrow('injected in the middle of a batch')
    for (const pr of [981, 982]) {
      expect(detectedOf(made, pr)).toEqual([])
      expect(reviewTasks(made, pr)).toBe(0)
    }

    made.tick()
    const restarted = nodeOf(made)
    await once(restarted)
    made.tick()
    await once(nodeOf(made))
    made.tick()
    await once(restarted)

    for (const pr of [981, 982]) {
      expect(reviewTasks(made, pr)).toBe(1)
      expect(enqueuedOf(made, pr)).toBe(1)
      expect(reviewsOf(made, pr)).toBe(1)
      expect(detectedOf(made, pr).map(payload => payload.outcome)).toEqual(['queued'])
    }
  })

  it('after review is switched from live back to shadow neither the node nor deriveQueues enqueues a review', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-review-switch-'))
    try {
      switchWorker(root, 'review', true)
      expect(switchDetection(root, 'review', true)).toEqual(['review'])
      const switchedOn = await modeOfTheReviewLaunch(root)
      expect(switchedOn).toBe('live')

      const made = bench()
      openGreen(made, 980)
      observedWithoutDeriveQueues(made)
      await once(nodeOf(made, switchedOn))
      expect(detectedOf(made, 980).map(payload => payload.outcome)).toEqual(['queued'])

      expect(switchDetection(root, 'review', false)).toEqual([])
      const switchedBack = await modeOfTheReviewLaunch(root)
      expect(switchedBack).toBe('shadow')
      const shadow = nodeOf(made, switchedBack)
      openGreen(made, 981)
      observedWithoutDeriveQueues(made)
      await once(shadow)
      expect(detectedOf(made, 981).map(payload => payload.via).sort()).toEqual(['event', 'tick'])
      expect(detectedOf(made, 981).filter(payload => 'outcome' in payload)).toEqual([])
      expect(reviewTasks(made, 981)).toBe(0)
      expect(enqueuedOf(made, 981)).toBe(0)

      made.tick()
      await once(shadow)
      expect(reviewTasks(made, 981)).toBe(0)
      expect(enqueuedOf(made, 981)).toBe(0)
      expect(reviewsOf(made, 981)).toBe(0)
      expect(reviewTasks(made, 980)).toBe(1)
      expect(enqueuedOf(made, 980)).toBe(1)
      expect(reviewsOf(made, 980)).toBe(1)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
