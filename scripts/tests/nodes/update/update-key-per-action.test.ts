import type { DatabaseSync } from 'node:sqlite'
import type { QueuedTask } from '../../../core/queue.js'
import type { GitHub } from '../../../window/requests/reach.js'
import type { RequestTools } from '../../../window/requests/request.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../../core/db.js'
import { BOARD_ALARM, WINDOW_REQUEST } from '../../../core/events.js'
import { completeTask, leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { CI_RERUN_ACTION, keyOf, queueTaskWithin } from '../../../core/queue.js'
import { relaunchesOnItsAnswer } from '../../../nodes/answer/answered-stop-route.js'
import { updateCandidates } from '../../../nodes/update/update-candidates.js'
import { cardTransitions, deadEndEvents, updateParts } from '../../../supervisor/composition.js'
import { DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../../supervisor/dead-ends.js'
import { RequestContext } from '../../../window/requests/context.js'
import { requeue } from '../../../window/requests/requeue.js'
import { sha } from '../../bus/github-fake.js'
import { liveBench, mainMovesPastEveryPr, taskState } from '../../bus/merge-bench.js'

const PR = 2209
const BESIDE = 2207
const CARD = PR + 100
const HEAD = sha('e')
const PAST_THE_ROUND_MS = (UNMEASURED_ROUND_MINUTES * 3) * 60_000

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function bench(): MergeBench {
  const made = liveBench()
  benches.push(made)
  return made
}

function ts(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function ranToTheEnd(made: MergeBench, task: QueuedTask): string {
  expect(queueTaskWithin(made.db, ts(made), task)).toBe(true)
  const lease = leaseNext(made.db, pullRequests(made.db), ts(made), task.queue, `worker:${task.queue}:worker-1`)
  expect(lease?.taskKey).toBe(keyOf(task))
  completeTask(made.db, cardTransitions(), ts(made), lease!, [])
  return keyOf(task)
}

function updatesOf(made: MergeBench): QueuedTask[] {
  return updateCandidates(made.db, ts(made), updateParts()).filter(task => task.pr === PR)
}

function twoPullsOfOneGroupOnHead(made: MergeBench): void {
  made.gitHub.open({ number: PR, head: HEAD, review: 'success', files: ['scripts/a.ts'] })
  made.gitHub.open({ number: BESIDE, head: sha('f'), review: 'success', files: ['scripts/a.ts'] })
  made.tick()
}

function theNeighbourMergesAndMainMovesOn(made: MergeBench): void {
  mainMovesPastEveryPr(made)
  made.gitHub.close(BESIDE, true)
  made.tick()
}

function aCiRerunSpentOnTheHead(made: MergeBench): string {
  return ranToTheEnd(made, { queue: 'update', cardId: CARD, pr: PR, head: HEAD, action: CI_RERUN_ACTION })
}

function requestContext(db: DatabaseSync, at: Date): RequestContext {
  const tools = { causeHolds: () => null } as unknown as RequestTools
  return new RequestContext(db, () => at, tools, 'owner', () => null, 'repository', {} as GitHub, null)
}

function alarmKeysOf(db: DatabaseSync): unknown[] {
  return (db.prepare(`SELECT json_extract(payload, '$.task_key') AS key FROM events WHERE type = '${BOARD_ALARM}' AND card_id = ? AND actor = '${DEAD_END_ACTOR}'`).all(CARD) as { key: unknown }[]).map(row => row.key)
}

function windowRequest(db: DatabaseSync, at: Date, key: string): number {
  appendEvent(db, { ts: at.toISOString(), type: WINDOW_REQUEST, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `fixture:requeue:${key}`, payload: { kind: 'requeue', task_key: key }, legacy: false })
  return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

describe('case #2209: a CI rerun and the needs-update update on one head derive different keys', () => {
  it('a CI rerun task carries its action in its key, so it never takes the key of the update', () => {
    const plain = keyOf({ queue: 'update', cardId: CARD, pr: PR, head: HEAD })
    expect(keyOf({ queue: 'update', cardId: CARD, pr: PR, head: HEAD, action: CI_RERUN_ACTION })).toBe(`${plain}:${CI_RERUN_ACTION}`)
    expect(() => keyOf({ queue: 'merge', cardId: CARD, pr: PR, head: HEAD, action: CI_RERUN_ACTION })).toThrow(/only an answer task carries the verdict/)
  })

  it('a CI rerun completed on head H, then the PR needs an update on H: an update task is queued under its own key', () => {
    const made = bench()
    twoPullsOfOneGroupOnHead(made)
    const rerun = aCiRerunSpentOnTheHead(made)
    theNeighbourMergesAndMainMovesOn(made)
    const [update] = updatesOf(made)
    expect(update).toMatchObject({ queue: 'update', pr: PR, head: HEAD })
    expect(keyOf(update!)).not.toBe(rerun)
    expect(queueTaskWithin(made.db, ts(made), update!)).toBe(true)
    expect(taskState(made.db, keyOf(update!)).state).toBe('queued')
    expect(taskState(made.db, rerun).state).toBe('completed')
  })

  it('the dead-end alarm for that PR names the update key, not the rerun or a later task of another queue, and a window requeue accepts it', () => {
    const made = bench()
    twoPullsOfOneGroupOnHead(made)
    aCiRerunSpentOnTheHead(made)
    theNeighbourMergesAndMainMovesOn(made)
    const update = ranToTheEnd(made, updatesOf(made)[0]!)
    const other = ranToTheEnd(made, { queue: 'witness', cardId: CARD, pr: PR, head: HEAD })
    made.db.prepare('INSERT OR REPLACE INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, (SELECT max(id) FROM events))').run(CARD, 'in_review', PR)
    const at = new Date(made.clock.now().getTime() + PAST_THE_ROUND_MS)
    const lines = new DeadEnds(made.db, () => at, { selecting: () => ['update'], events: deadEndEvents(made.db), relaunchesOnItsAnswer }).step()
    expect(lines).toHaveLength(1)
    expect(alarmKeysOf(made.db)).toEqual([update])
    expect(update).not.toBe(other)
    const outcome = requeue(requestContext(made.db, at), windowRequest(made.db, at, update), { task_key: update })
    expect(outcome).toMatchObject({ done: true })
    expect(taskState(made.db, update).state).toBe('queued')
  })
})
