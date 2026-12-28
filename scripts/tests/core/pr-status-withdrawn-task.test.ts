import type { RestoredStatus } from '../../core/pr/withdrawn-status.js'
import { describe, expect, it } from 'vitest'
import { PR_STATUS_SET, TASK_FAILED, TASK_LEASED, TASK_WITHDRAWN } from '../../core/events/events.js'
import { sourceIdsOf, statusTheWithdrawalRestores, TASK_ENDS } from '../../core/pr/withdrawn-status.js'
import { BusFake } from '../bus/bus-fake.js'

const PR = 950
const HEAD = 'b'.repeat(40)
const NEXT = 'c'.repeat(40)
const NOW = '2026-10-20T08:00:00.000Z'
const WITHDRAWN = 'withdrawn'
const ANSWER_TASK = 'answer:1091:950'
const MERGE_TASK = 'merge:1091:950'

function step(bus: BusFake, type: string, head: string, payload: Record<string, unknown>, actor = 'worker:review:s1'): number {
  bus.append({ ts: NOW, type, actor, cardId: 1091, pr: PR, head, dedupeKey: `${type}:${JSON.stringify(payload)}:${head}`, payload, legacy: false })
  return bus.latest({ types: [type] })!.id
}

function postedFor(bus: BusFake, eventId: number, stepName: string, state: string): void {
  const head = bus.byId(eventId)!.head!
  step(bus, PR_STATUS_SET, head, { event_id: eventId, step: stepName, state, status: 201 }, 'worker:status:bus')
}

function restoredBy(bus: BusFake, endId: number): RestoredStatus | null {
  const end = bus.byId(endId)!
  const sets = bus.events({ types: [PR_STATUS_SET], pr: PR }).filter(set => set.head === end.head)
  return statusTheWithdrawalRestores(end, WITHDRAWN, sets, bus.events({ ids: sourceIdsOf(sets), legacy: 'either' }))
}

describe('a withdrawn task takes its status with it', () => {
  it('the status worker reads both task ends', () => {
    expect(TASK_ENDS).toEqual([TASK_FAILED, TASK_WITHDRAWN])
  })

  it('an answer task withdrawn as nothing_to_answer replaces the mikoshi: answer status with the status the head had before the lease', () => {
    const bus = new BusFake()
    postedFor(bus, step(bus, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' }), 'review changes', 'pending')
    postedFor(bus, step(bus, TASK_LEASED, HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 }), 'answer', 'pending')
    const failed = step(bus, TASK_FAILED, HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1, reason: 'nothing_to_answer', next: WITHDRAWN }, 'worker:answer:s2')
    expect(restoredBy(bus, failed)).toEqual({ pr: PR, head: HEAD, step: 'review changes', state: 'pending' })
    postedFor(bus, failed, 'review changes', 'pending')
    const withdrawn = step(bus, TASK_WITHDRAWN, HEAD, { task_key: ANSWER_TASK, queue: 'answer' }, 'worker:queue:bus')
    expect(restoredBy(bus, withdrawn)).toBeNull()
  })

  it('a task.withdrawn by a hold replaces its pending queue status', () => {
    const bus = new BusFake()
    postedFor(bus, step(bus, 'review.recorded', HEAD, { head: HEAD, verdict: 'pass' }), 'review pass', 'success')
    postedFor(bus, step(bus, TASK_LEASED, HEAD, { task_key: MERGE_TASK, queue: 'merge', lease_gen: 1 }), 'merge', 'pending')
    const withdrawn = step(bus, TASK_WITHDRAWN, HEAD, { task_key: MERGE_TASK, queue: 'merge' }, 'worker:queue:bus')
    expect(restoredBy(bus, withdrawn)).toEqual({ pr: PR, head: HEAD, step: 'review pass', state: 'success' })
  })

  it('a task.failed that queues the task again posts no status', () => {
    const bus = new BusFake()
    postedFor(bus, step(bus, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' }), 'review changes', 'pending')
    postedFor(bus, step(bus, TASK_LEASED, HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 }), 'answer', 'pending')
    const failed = step(bus, TASK_FAILED, HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1, reason: 'fault', next: 'queued' }, 'worker:answer:s2')
    expect(restoredBy(bus, failed)).toBeNull()
  })

  it('a withdrawal on a head the lease set no status on posts no status', () => {
    const bus = new BusFake()
    postedFor(bus, step(bus, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' }), 'review changes', 'pending')
    postedFor(bus, step(bus, TASK_LEASED, HEAD, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 }), 'answer', 'pending')
    const failed = step(bus, TASK_FAILED, NEXT, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1, reason: 'nothing_to_answer', next: WITHDRAWN }, 'worker:answer:s2')
    expect(restoredBy(bus, failed)).toBeNull()
  })

  it('a withdrawal whose lease status a later step already replaced posts no status', () => {
    const bus = new BusFake()
    postedFor(bus, step(bus, 'review.recorded', HEAD, { head: HEAD, verdict: 'pass' }), 'review pass', 'success')
    postedFor(bus, step(bus, TASK_LEASED, HEAD, { task_key: MERGE_TASK, queue: 'merge', lease_gen: 1 }), 'merge', 'pending')
    postedFor(bus, step(bus, 'policy.denied', HEAD, { command: 'merge', kind: 'authority', rule: 'owner_by_risk', refused: true }, 'policy'), 'merge refused: owner_by_risk', 'failure')
    const withdrawn = step(bus, TASK_WITHDRAWN, HEAD, { task_key: MERGE_TASK, queue: 'merge' }, 'worker:queue:bus')
    expect(restoredBy(bus, withdrawn)).toBeNull()
  })
})
