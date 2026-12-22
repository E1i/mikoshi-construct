import type { DetectionMode, DetectionScope, QueuedTask } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE_DETECTED, REVIEW_RECORDED, TASK_ENQUEUED } from '../../core/events.js'
import { FACTORY_WORKERS } from '../../core/factory-paths.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { UPDATE_NODE } from '../../nodes/node-rows.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { UpdateExecutor } from '../../nodes/update/update-executor.js'
import { updateScopeOf, updateStepLine } from '../../nodes/update/update-worker.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { switchDetection, switchWorker, wantedLaunches } from '../../supervisor/workers.js'
import { busOnFakeStore, eventsStampOnFakeStore, fakeReviewLaunch, keyOf, nodeSupplyOnFakeStore, runSwitchedNodeOnFakeStore, UpdateNodeOnFakeStore } from './bus-fake.js'
import { MAIN_2, MAIN_3, sha } from './github-fake.js'
import { benchOrderTick, BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { benchNetWatch } from './net-watch-bench.js'
import { UPDATE as UPDATE_READS } from './update-detection.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const MODE_READ = 'the mode of the launch was read'

const benches: MergeBench[] = []
const NO_PREFLIGHT = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)
const UPDATE = { ...UPDATE_READS, bus: { ...BUS_CONTRACT, ...UPDATE_READS.bus } }
const UPDATE_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests),
  declared: UPDATE_NODE,
  scopeOf: updateScopeOf,
  candidates: (db: DatabaseSync, ts: string) => updateCandidates(db, ts, UPDATE),
  executor: UpdateExecutor,
  source: UPDATE,
  verdict: { read: firstLiveVerdict, absent: noLiveVerdictLine },
  lineOf: updateStepLine,
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
})

class ProbedUpdateNode extends UpdateNodeOnFakeStore {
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

function nodeOf(made: MergeBench, mode: DetectionMode = 'live'): ProbedUpdateNode {
  return new ProbedUpdateNode(UPDATE_WIRING, { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session: 'node-1', mode, env: {} })
}

async function once(node: UpdateNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

async function modeOfTheUpdateLaunch(root: string): Promise<DetectionMode> {
  const { args } = wantedLaunches(root, NO_PREFLIGHT).find(launch => launch.script === 'bus:update')!
  const modes: DetectionMode[] = []
  const build = (_db: DatabaseSync, mode: DetectionMode): never => {
    modes.push(mode)
    throw new Error(MODE_READ)
  }
  const started = runSwitchedNodeOnFakeStore(openBus, STAMP, { argv: args, kind: 'update', busPath: path.join(root, 'bus.db'), build }, { pause: async () => {} })
  await expect(started).rejects.toThrow(MODE_READ)
  return modes[0]!
}

function observedWithoutDeriveQueues(made: MergeBench): void {
  benchNetWatch(made.db, made.gitHub.client, made.clock.now).poll()
  reduce(made.db, 'pending', projectionsOnTheFake())
  benchOrderTick(made.db, made.clock).step()
}

function fileOf(pr: number): string {
  return `scripts/changed-by-${pr}.ts`
}

function mainMovesOver(made: MergeBench, prs: readonly number[], main = MAIN_2): void {
  made.gitHub.mainFiles[main] = prs.map(fileOf)
  made.gitHub.main = main
}

function needsAnUpdate(made: MergeBench, pr: number, main = MAIN_2): void {
  made.gitHub.open({ number: pr, review: 'success', files: [fileOf(pr)] })
  mainMovesOver(made, [pr], main)
}

function updateKey(pr: number): string {
  return keyOf({ queue: 'update', cardId: pr + 100, pr, head: sha('a') })
}

function count(made: MergeBench, sql: string, ...args: (string | number)[]): number {
  return Number((made.db.prepare(sql).get(...args) as { n: number }).n)
}

function updateTasks(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM tasks WHERE queue = 'update' AND pr = ?`, pr)
}

function enqueuedOf(made: MergeBench, pr: number): number {
  return count(made, `SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.task_key') = ?`, TASK_ENQUEUED, updateKey(pr))
}

function detectedOf(made: MergeBench, pr: number): Record<string, unknown>[] {
  return eventsOf(made.db, NODE_DETECTED).filter(payload => payload.key === updateKey(pr))
}

const ORDERS = ['node first', 'deriveQueues first', 'same tick'] as const

describe('update live', () => {
  it('a live update node and deriveQueues on one db leave exactly one tasks row, one task.enqueued and one node.detected with outcome queued, in every order', async () => {
    for (const order of ORDERS) {
      const made = bench()
      needsAnUpdate(made, 980)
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

      expect(updateTasks(made, 980), order).toBe(1)
      expect(enqueuedOf(made, 980), order).toBe(1)
      const detected = detectedOf(made, 980)
      expect(detected, order).toHaveLength(1)
      expect(detected[0]!.outcome, order).toBe('queued')
    }
  })

  it('deriveQueues alone enqueues no update task', async () => {
    const made = bench()
    needsAnUpdate(made, 980)
    made.tick()
    made.tick()
    expect(updateTasks(made, 980)).toBe(0)
    expect(enqueuedOf(made, 980)).toBe(0)
    expect(count(made, `SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.queue') = 'update'`, TASK_ENQUEUED)).toBe(0)

    const node = nodeOf(made)
    await once(node)
    expect(updateTasks(made, 980)).toBe(1)
    expect(enqueuedOf(made, 980)).toBe(1)

    await once(node)
    expect(updateTasks(made, 980)).toBe(1)
    expect(enqueuedOf(made, 980)).toBe(1)
  })

  it('a live update node restarted mid-batch writes no second task and no second node.detected', async () => {
    const made = bench()
    for (const pr of [981, 982])
      made.gitHub.open({ number: pr, review: 'success', files: [fileOf(pr)] })
    made.tick()
    const node = nodeOf(made)
    await once(node)
    mainMovesOver(made, [981, 982])
    made.tick()
    node.failOnNextCall(1)
    await expect(once(node)).rejects.toThrow('injected in the middle of a batch')
    for (const pr of [981, 982]) {
      expect(detectedOf(made, pr)).toEqual([])
      expect(updateTasks(made, pr)).toBe(0)
    }

    made.tick()
    const restarted = nodeOf(made)
    await once(restarted)
    made.gitHub.close(981, true)
    made.tick()
    await once(nodeOf(made))
    made.tick()
    await once(restarted)

    for (const pr of [981, 982]) {
      expect(updateTasks(made, pr)).toBe(1)
      expect(enqueuedOf(made, pr)).toBe(1)
      expect(detectedOf(made, pr).map(payload => payload.outcome)).toEqual(['queued'])
    }
  })

  it('after update is switched from live back to shadow neither the node nor deriveQueues enqueues an update task', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-update-switch-'))
    try {
      switchWorker(root, 'update', true)
      expect(switchDetection(root, 'update', true)).toEqual(['update'])
      const switchedOn = await modeOfTheUpdateLaunch(root)
      expect(switchedOn).toBe('live')

      const made = bench()
      needsAnUpdate(made, 980)
      observedWithoutDeriveQueues(made)
      await once(nodeOf(made, switchedOn))
      expect(detectedOf(made, 980).map(payload => payload.outcome)).toEqual(['queued'])

      expect(switchDetection(root, 'update', false)).toEqual([])
      const switchedBack = await modeOfTheUpdateLaunch(root)
      expect(switchedBack).toBe('shadow')
      const shadow = nodeOf(made, switchedBack)
      made.gitHub.close(980, true)
      needsAnUpdate(made, 981, MAIN_3)
      observedWithoutDeriveQueues(made)
      await once(shadow)
      expect(detectedOf(made, 981).map(payload => payload.via).sort()).toEqual(['event', 'tick'])
      expect(detectedOf(made, 981).filter(payload => 'outcome' in payload)).toEqual([])
      expect(updateTasks(made, 981)).toBe(0)
      expect(enqueuedOf(made, 981)).toBe(0)

      made.tick()
      await once(shadow)
      expect(updateTasks(made, 981)).toBe(0)
      expect(enqueuedOf(made, 981)).toBe(0)
      expect(updateTasks(made, 980)).toBe(1)
      expect(enqueuedOf(made, 980)).toBe(1)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
