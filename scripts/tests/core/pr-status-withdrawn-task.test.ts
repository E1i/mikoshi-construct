import type { DatabaseSync } from 'node:sqlite'
import type { GitHubPost } from '../../core/pr-status.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendEvent, openBus } from '../../core/db.js'
import { setStepStatuses, STATUS_CONTEXT } from '../../core/pr-status.js'

const HEAD = 'b'.repeat(40)
const NEXT = 'c'.repeat(40)
const NOW = new Date('2026-10-20T08:00:00.000Z')
const ANSWER_TASK = 'answer:1091:950'
const MERGE_TASK = 'merge:1091:950'

function step(db: DatabaseSync, type: string, head: string | null, payload: Record<string, unknown>, actor = 'worker:review:s1'): void {
  appendEvent(db, { ts: NOW.toISOString(), type, actor, cardId: 1091, pr: 950, head, dedupeKey: `${type}:${JSON.stringify(payload)}:${head}`, payload, legacy: false })
}

function pullRequest(db: DatabaseSync, head: string): void {
  step(db, 'test.pr', head, { state: 'open' })
  db.prepare(`INSERT INTO prs (pr, card_id, head, state, event_id) VALUES (950, 1091, ?, 'open', (SELECT max(id) FROM events))
    ON CONFLICT (pr) DO UPDATE SET head = excluded.head, state = excluded.state, event_id = excluded.event_id`).run(head)
}

function recorder(): { post: GitHubPost, calls: [string, Record<string, string>][] } {
  const calls: [string, Record<string, string>][] = []
  return { calls, post: (endpoint, fields) => {
    calls.push([endpoint, fields])
    return { status: 201, headers: {}, body: null }
  } }
}

function openOn(head: string): DatabaseSync {
  const db = openBus(path.join(mkdtempSync(path.join(tmpdir(), 'pr-status-withdrawn-')), 'bus.db'))
  expect(setStepStatuses(db, recorder().post, () => NOW)).toEqual([])
  pullRequest(db, head)
  return db
}

function posted(db: DatabaseSync, post: GitHubPost): [string, string][] {
  return setStepStatuses(db, post, () => NOW).map(({ step, state }) => [step, state])
}

describe('a withdrawn task takes its status with it', () => {
  it('an answer task withdrawn as nothing_to_answer replaces the mikoshi: answer status with the status the head had before the lease', () => {
    const db = openOn(HEAD)
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' })
    step(db, 'task.leased', HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 })
    const { post, calls } = recorder()
    expect(posted(db, post)).toEqual([['review changes', 'pending'], ['answer', 'pending']])
    step(db, 'task.failed', HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1, reason: 'nothing_to_answer', next: 'withdrawn' }, 'worker:answer:s2')
    expect(posted(db, post)).toEqual([['review changes', 'pending']])
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: review changes' }])
    step(db, 'task.withdrawn', HEAD, { task_key: ANSWER_TASK, queue: 'answer' }, 'worker:queue:bus')
    expect(posted(db, post)).toEqual([])
    expect(calls).toHaveLength(3)
  })

  it('a task.withdrawn by a hold replaces its pending queue status', () => {
    const db = openOn(HEAD)
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'pass' })
    step(db, 'task.leased', HEAD, { task_key: MERGE_TASK, queue: 'merge', lease_gen: 1 })
    step(db, 'task.withdrawn', HEAD, { task_key: MERGE_TASK, queue: 'merge' }, 'worker:queue:bus')
    const { post, calls } = recorder()
    expect(posted(db, post)).toEqual([['review pass', 'success'], ['merge', 'pending'], ['review pass', 'success']])
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'success', context: STATUS_CONTEXT, description: 'mikoshi: review pass' }])
  })

  it('a task.failed that queues the task again posts no status', () => {
    const db = openOn(HEAD)
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' })
    step(db, 'task.leased', HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 })
    const { post, calls } = recorder()
    posted(db, post)
    step(db, 'task.failed', HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1, reason: 'fault', next: 'queued' }, 'worker:answer:s2')
    expect(posted(db, post)).toEqual([])
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: answer' }])
  })

  it('a withdrawal on a head the open pull request has moved past posts no status', () => {
    const db = openOn(HEAD)
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' })
    step(db, 'task.leased', HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 })
    const { post, calls } = recorder()
    posted(db, post)
    pullRequest(db, NEXT)
    step(db, 'task.failed', HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1, reason: 'nothing_to_answer', next: 'withdrawn' }, 'worker:answer:s2')
    expect(posted(db, post)).toEqual([])
    expect(calls).toHaveLength(2)
  })

  it('a withdrawal whose lease status a later step already replaced posts no status', () => {
    const db = openOn(HEAD)
    step(db, 'task.leased', HEAD, { task_key: MERGE_TASK, queue: 'merge', lease_gen: 1 })
    step(db, 'policy.denied', HEAD, { command: 'merge', kind: 'authority', rule: 'owner_by_risk', refused: true }, 'policy')
    step(db, 'task.withdrawn', HEAD, { task_key: MERGE_TASK, queue: 'merge' }, 'worker:queue:bus')
    expect(posted(db, recorder().post).map(([step]) => step)).toEqual(['merge', 'merge refused: owner_by_risk'])
  })
})
