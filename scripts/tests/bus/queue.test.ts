import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STOPPED, POLICY_DENIED, TASK_COMPLETED, TASK_ENQUEUED, TASK_FAILED, TASK_LEASED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { stoppedCardQuestion } from '../../core/ports/bus-questions.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { RateLimited } from '../../ports/meter.js'
import { LIFTED_ADMISSION } from '../../supervisor/derive-queues.js'
import { measureCardSession } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { recordHeartbeatOn } from './bound-supervisor.js'
import { answererBusOnFakeStore, busOnFakeStore, LEASE_MS, RENEW_MS, taskKey, windowRequestBusOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake as cardTransitions, eventsOf, LAUNCH_BUS, mergeBench, taskState } from './merge-bench.js'
import { detectMerge } from './merge-detection.js'
import { detectReview } from './review-detection.js'

const { appendEvent, completeTask, expireLeases, failTask, leaseNext, leaseQueued } = busOnFakeStore(DatabaseSync, Rejection)
const { heartbeats } = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitions().bus)
const { LAUNCH_STOP_WITH_NO_PULL_REQUEST, ownerWait: openOwnerWait, StaleLease } = LAUNCH_BUS
const { failuresToStop: FAILURES_TO_STOP, ownerWaits: { closeOwnerWait }, queueTask } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
})

function tasksIn(made: MergeBench, queue: string): number {
  return Number((made.db.prepare('SELECT count(*) AS n FROM tasks WHERE queue = ?').get(queue) as { n: number }).n)
}

function enqueuedIn(made: MergeBench, queue: string): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.queue') = ?`).get(TASK_ENQUEUED, queue) as { n: number }).n)
}

describe('the derived queues', () => {
  it('deriveQueues sets no review and no merge task; only the live review and merge nodes do', () => {
    const made = mergeBench()
    benches.push(made)
    made.gitHub.open({ number: 980 })
    made.gitHub.open({ number: 981, head: sha('b'), review: 'success' })
    made.gitHub.statuses.set(sha('b'), 'success')
    made.tick()
    made.tick()
    expect({ review: tasksIn(made, 'review'), merge: tasksIn(made, 'merge') }).toEqual({ review: 0, merge: 0 })
    expect({ review: enqueuedIn(made, 'review'), merge: enqueuedIn(made, 'merge') }).toEqual({ review: 0, merge: 0 })

    detectReview(made)
    detectMerge(made)
    expect({ review: tasksIn(made, 'review'), merge: tasksIn(made, 'merge') }).toEqual({ review: 1, merge: 1 })

    made.tick()
    detectReview(made)
    detectMerge(made)
    expect({ review: enqueuedIn(made, 'review'), merge: enqueuedIn(made, 'merge') }).toEqual({ review: 1, merge: 1 })
  })
})

const PR = 970
const CARD = PR + 100
const HEAD = sha('a')

function now(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function queuedAnswer(made: MergeBench): string {
  made.gitHub.open({ number: PR, head: HEAD, review: 'failure' })
  made.tick()
  const task = { queue: 'answer' as const, cardId: CARD, pr: PR, head: HEAD }
  queueTask(made.db, now(made), task)
  return taskKey(task)
}

function beat(made: MergeBench, lease: Lease): void {
  recordHeartbeatOn(heartbeats, made.db, now(made), { card: CARD, pr: PR, head: HEAD, step: 'answer', session: 'session-1', lease: { taskKey: lease.taskKey, leaseGen: lease.leaseGen } }, measureCardSession(claudeClient, {}))
}

function cardBeat(made: MergeBench): void {
  recordHeartbeatOn(heartbeats, made.db, now(made), { card: CARD, pr: PR, head: HEAD, step: 'launch', session: 'session-1', lease: null }, measureCardSession(claudeClient, {}))
}

function failUntilTheLast(made: MergeBench): void {
  for (let failure = 1; failure < FAILURES_TO_STOP; failure += 1)
    failTask(made.db, cardTransitions(), now(made), leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')!, { reason: 'answer_failed', withdraw: false }, SILENT_MS)
}

function ofTask(made: MergeBench, type: string, key: string): number {
  return eventsOf(made.db, type).filter(payload => payload.task_key === key).length
}

describe('one lease contract', () => {
  it('two leases of one task: only one is granted', () => {
    const made = mergeBench()
    benches.push(made)
    const key = queuedAnswer(made)

    expect(leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')).toMatchObject({ taskKey: key, leaseGen: 1 })
    expect(leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:b')).toBeNull()
    expect(leaseQueued(made.db, now(made), key, 'worker:answer:b')).toBeNull()
    expect(ofTask(made, TASK_LEASED, key)).toBe(1)
  })

  it('a killed worker: the task is taken exactly once and completed once', () => {
    const made = mergeBench()
    benches.push(made)
    const key = queuedAnswer(made)
    failUntilTheLast(made)
    const killed = leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:killed')!
    const taken: Lease[] = []
    const take = (): void => {
      expireLeases(made.db, cardTransitions(), now(made), SILENT_MS)
      const lease = leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:next')
      if (lease !== null)
        taken.push(lease)
    }
    made.clock.advance(LEASE_MS - RENEW_MS)
    cardBeat(made)
    made.clock.advance(RENEW_MS + 1_000)
    take()
    expect(taken).toEqual([])

    made.clock.advance(SILENT_MS)
    take()
    take()
    expect(taken).toHaveLength(1)
    completeTask(made.db, cardTransitions(), now(made), taken[0]!, [])
    expect(() => completeTask(made.db, cardTransitions(), now(made), killed, [])).toThrow(StaleLease)
    expect(ofTask(made, TASK_COMPLETED, key)).toBe(1)
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(taskState(made.db, key).state).toBe('completed')
  })

  it('fault is not written while the task heartbeat is fresh', () => {
    const made = mergeBench()
    benches.push(made)
    const key = queuedAnswer(made)
    failUntilTheLast(made)
    const last = leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')!
    beat(made, last)

    expect(failTask(made.db, cardTransitions(), now(made), last, { reason: 'answer_failed', withdraw: false }, SILENT_MS)).toBe('queued')
    expect({ stopped: eventsOf(made.db, CARD_STOPPED), alarms: eventsOf(made.db, BOARD_ALARM), failed: ofTask(made, TASK_FAILED, key) }).toEqual({ stopped: [], alarms: [], failed: FAILURES_TO_STOP - 1 })
    expect(taskState(made.db, key)).toMatchObject({ state: 'queued', failures: FAILURES_TO_STOP - 1 })
    expect(leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')).toBeNull()

    made.clock.advance(SILENT_MS + 1_000)
    const silent = leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')!
    expect(failTask(made.db, cardTransitions(), now(made), silent, { reason: 'answer_failed', withdraw: false }, SILENT_MS)).toBe('stopped')
    expect(eventsOf(made.db, CARD_STOPPED)).toHaveLength(1)
  })

  it('a card session beat with no task key defers no fault of a task whose queue runs no card session', () => {
    const made = mergeBench()
    benches.push(made)
    made.gitHub.open({ number: PR, head: HEAD, review: 'failure' })
    made.tick()
    const task = { queue: 'merge' as const, cardId: CARD, pr: PR, head: HEAD }
    queueTask(made.db, now(made), task)
    for (let failure = 1; failure < FAILURES_TO_STOP; failure += 1)
      failTask(made.db, cardTransitions(), now(made), leaseNext(made.db, pullRequests(made.db), now(made), 'merge', 'worker:merge:a')!, { reason: 'github_error', withdraw: false }, SILENT_MS)
    const last = leaseNext(made.db, pullRequests(made.db), now(made), 'merge', 'worker:merge:a')!
    cardBeat(made)

    expect(failTask(made.db, cardTransitions(), now(made), last, { reason: 'github_error', withdraw: false }, SILENT_MS)).toBe('stopped')
    expect(eventsOf(made.db, CARD_STOPPED)).toHaveLength(1)
  })

  it('a 403 with retry-after that an executor caught ends the task as wait and counts no failure', () => {
    const made = mergeBench()
    benches.push(made)
    const key = queuedAnswer(made)
    const lease = leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')!
    const limited = new RateLimited(403, 120)
    const denied = { ts: now(made), type: POLICY_DENIED, actor: 'policy', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${POLICY_DENIED}:${key}:1`, payload: { kind: 'technical', reason: 'github_error', detail: limited.message }, legacy: false }

    expect(failTask(made.db, cardTransitions(), now(made), lease, { reason: 'github_error', withdraw: false }, SILENT_MS, [denied])).toBe('queued')
    expect(ofTask(made, TASK_FAILED, key)).toBe(0)
    expect(taskState(made.db, key)).toMatchObject({ state: 'queued', failures: 0 })
    expect(leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')).toBeNull()
    made.clock.advance(120_000)
    expect(leaseNext(made.db, pullRequests(made.db), now(made), 'answer', 'worker:answer:a')).toMatchObject({ taskKey: key })
  })

  it('a 403 with retry-after that the merge executor meets ends the merge task as wait and counts no failure', () => {
    const made = mergeBench()
    benches.push(made)
    made.gitHub.open({ number: 981, head: sha('b'), review: 'success' })
    made.gitHub.statuses.set(sha('b'), 'success')
    made.tick()
    made.tick()
    detectMerge(made)
    const lease = made.lease()!
    made.gitHub.limited = { status: 403, headers: { 'retry-after': '120' }, body: { message: 'API rate limit exceeded' } }

    expect(made.merge(lease)).toMatchObject({ kind: 'denied', next: 'queued' })
    expect(ofTask(made, TASK_FAILED, lease.taskKey)).toBe(0)
    expect(taskState(made.db, lease.taskKey)).toMatchObject({ state: 'queued', failures: 0 })
    expect(made.lease()).toBeNull()

    made.gitHub.limited = null
    made.clock.advance(120_000)
    expect(made.lease()).toMatchObject({ taskKey: lease.taskKey })
  })
})

describe('a launch stop with no pull request is lifted by the queue', () => {
  const LIFTED = 1300

  function at(made: MergeBench): string {
    return made.clock.now().toISOString()
  }

  function admitted(made: MergeBench, cardId: number): void {
    appendEvent(made.db, { ts: at(made), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` }, legacy: false })
  }

  function stoppedOnAQuestion(made: MergeBench, cardId: number, widen: readonly string[], dedupeKey = `${LAUNCH_STOP_WITH_NO_PULL_REQUEST}${cardId}`): number {
    appendEvent(made.db, { ts: at(made), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId, pr: null, head: null, dedupeKey, payload: { reason: 'question.agent', detail: `card #${cardId} asks`, widen }, legacy: false })
    return (made.db.prepare(`SELECT max(id) AS id FROM events WHERE type = '${CARD_STOPPED}' AND card_id = ?`).get(cardId) as { id: number }).id
  }

  function asked(made: MergeBench, cardId: number): string {
    return openOwnerWait(made.db, at(made), 'worker:launch:launch-1', { need: 'decision', question: stoppedCardQuestion(cardId, `card #${cardId} asks`), command: `pnpm decide ${cardId}`, card: cardId })
  }

  function bench(): MergeBench {
    const made = mergeBench()
    benches.push(made)
    return made
  }

  it('a stop with an empty widen and no open question is re-admitted once, keyed by its stop, with the admission it had', () => {
    const made = bench()
    admitted(made, LIFTED)
    const stop = stoppedOnAQuestion(made, LIFTED, [])
    made.tick()
    made.tick()

    expect(eventsOf(made.db, CARD_ADMITTED)).toEqual([
      expect.objectContaining({ admission: `admission-${LIFTED}` }),
      { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `${LIFTED_ADMISSION}:${stop}` },
    ])
    expect(tasksIn(made, 'answer')).toBe(0)
  })

  it('a stop whose question is still open stays held, and closing the question lifts it', () => {
    const made = bench()
    admitted(made, LIFTED)
    const stop = stoppedOnAQuestion(made, LIFTED, [])
    const wait = asked(made, LIFTED)
    made.tick()
    expect(eventsOf(made.db, CARD_ADMITTED)).toHaveLength(1)

    closeOwnerWait(made.db, at(made), 'owner', wait, 'go on', 1)
    made.tick()
    made.tick()
    expect(eventsOf(made.db, CARD_ADMITTED).map(payload => payload.admission)).toEqual([`admission-${LIFTED}`, `${LIFTED_ADMISSION}:${stop}`])
  })

  it('a stop that asks to widen by a repository path is not lifted', () => {
    const made = bench()
    admitted(made, LIFTED)
    stoppedOnAQuestion(made, LIFTED, ['src/b.ts'])
    made.tick()
    made.tick()
    expect(eventsOf(made.db, CARD_ADMITTED)).toHaveLength(1)
  })

  it('a stop on a card with no admission of its own is not lifted', () => {
    const made = bench()
    stoppedOnAQuestion(made, LIFTED, [])
    made.tick()
    made.tick()
    expect(eventsOf(made.db, CARD_ADMITTED)).toEqual([])
  })

  it('a question.agent stop that launch did not write is not lifted and still goes to the answer queue', () => {
    const made = bench()
    admitted(made, LIFTED)
    stoppedOnAQuestion(made, LIFTED, [], `${CARD_STOPPED}:${LIFTED}:a-session-question`)
    made.tick()
    made.tick()
    expect(eventsOf(made.db, CARD_ADMITTED)).toHaveLength(1)
    expect(tasksIn(made, 'answer')).toBe(1)
  })
})
