import type { DatabaseSync } from 'node:sqlite'
import type { QueuedTask } from '../../../core/queue.js'
import type { GitHub } from '../../../window/requests/reach.js'
import type { RequestTools } from '../../../window/requests/request.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../../core/db.js'
import { BOARD_ALARM, REVIEW_RECORDED, WINDOW_REQUEST } from '../../../core/events.js'
import { completeTask, leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { actionOfKey, keyOf, queueTaskWithin } from '../../../core/queue.js'
import { answerCandidates } from '../../../nodes/answer/answer-candidates.js'
import { relaunchesOnItsAnswer } from '../../../nodes/answer/answered-stop-route.js'
import { answerParts, cardTransitions, deadEndEvents } from '../../../supervisor/composition.js'
import { DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../../supervisor/dead-ends.js'
import { RequestContext } from '../../../window/requests/context.js'
import { requeue } from '../../../window/requests/requeue.js'
import { sha } from '../../bus/github-fake.js'
import { liveBench, taskState } from '../../bus/merge-bench.js'

const PR = 2198
const CARD = PR + 100
const HEAD = sha('c')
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

function queued(made: MergeBench, task: QueuedTask): string {
  queueTaskWithin(made.db, ts(made), task)
  expect(taskState(made.db, keyOf(task)).state).toBe('queued')
  return keyOf(task)
}

function ranToTheEnd(made: MergeBench, task: QueuedTask): string {
  queued(made, task)
  const lease = leaseNext(made.db, pullRequests(made.db), ts(made), task.queue, `worker:${task.queue}:worker-1`)
  expect(lease?.taskKey).toBe(keyOf(task))
  completeTask(made.db, cardTransitions(), ts(made), lease!, [])
  return keyOf(task)
}

function answersOf(made: MergeBench): QueuedTask[] {
  return answerCandidates(made.db, ts(made), answerParts()).filter(task => task.pr === PR)
}

function keysOf(made: MergeBench): string[] {
  return [...new Set(answersOf(made).map(keyOf))]
}

function aRedHeadAnsweredWithNothingLeft(made: MergeBench): string {
  made.gitHub.open({ number: PR, head: HEAD, required: 'failure', failed: ['lint'], files: ['scripts/a.ts'] })
  made.tick()
  const [answer] = answersOf(made)
  expect(answer).toMatchObject({ queue: 'answer', pr: PR, head: HEAD })
  return ranToTheEnd(made, answer!)
}

function aChangesVerdictOnTheHead(made: MergeBench, session: string): number {
  appendEvent(made.db, { ts: ts(made), type: REVIEW_RECORDED, actor: `worker:review:${session}`, cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${REVIEW_RECORDED}:${session}`, payload: { head: HEAD, verdict: 'changes', reviewer_session: session, findings: [] }, legacy: false })
  const id = Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
  made.gitHub.pulls.get(PR)!.review = 'failure'
  made.tick()
  return id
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

describe('case #2526: an answer to a changes verdict carries the verdict it answers', () => {
  it('an answer left nothing on head H, then a changes verdict on H: an answer task for that verdict is queued', () => {
    const made = bench()
    const earlier = aRedHeadAnsweredWithNothingLeft(made)
    const verdict = aChangesVerdictOnTheHead(made, 'session-1')
    const answers = answersOf(made)
    expect(keysOf(made)).toHaveLength(1)
    const key = keyOf(answers[0]!)
    expect(actionOfKey('answer', key)).toBe(`verdict-${verdict}`)
    expect(key).not.toBe(earlier)
    expect(taskState(made.db, earlier).state).toBe('completed')
    expect(queued(made, answers[0]!)).toBe(key)
  })

  it('a second changes verdict on the same head derives a key of its own, and the same verdict derives the same key again', () => {
    const made = bench()
    aRedHeadAnsweredWithNothingLeft(made)
    aChangesVerdictOnTheHead(made, 'session-1')
    const first = ranToTheEnd(made, answersOf(made)[0]!)
    expect(keysOf(made)).toEqual([first])
    const second = aChangesVerdictOnTheHead(made, 'session-2')
    expect(keysOf(made)).toEqual([expect.stringMatching(new RegExp(`:verdict-${second}$`))])
  })

  it('the dead-end alarm on a changes card with no live task names the answer key, not a later task of another queue, and a window requeue accepts it', () => {
    const made = bench()
    aRedHeadAnsweredWithNothingLeft(made)
    aChangesVerdictOnTheHead(made, 'session-1')
    const answer = ranToTheEnd(made, answersOf(made)[0]!)
    const other = ranToTheEnd(made, { queue: 'witness', cardId: CARD, pr: PR, head: HEAD })
    made.db.prepare('INSERT OR REPLACE INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, (SELECT max(id) FROM events))').run(CARD, 'in_review', PR)
    const at = new Date(made.clock.now().getTime() + PAST_THE_ROUND_MS)
    const lines = new DeadEnds(made.db, () => at, { selecting: () => ['answer'], events: deadEndEvents(made.db), relaunchesOnItsAnswer }).step()
    expect(lines).toHaveLength(1)
    expect(alarmKeysOf(made.db)).toEqual([answer])
    expect(answer).not.toBe(other)
    const outcome = requeue(requestContext(made.db, at), windowRequest(made.db, at, answer), { task_key: answer })
    expect(outcome).toMatchObject({ done: true })
    expect(taskState(made.db, answer).state).toBe('queued')
  })
})
