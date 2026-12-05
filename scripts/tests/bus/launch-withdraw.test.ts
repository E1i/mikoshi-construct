import type { DatabaseSync } from 'node:sqlite'
import type { QueuedTask, QueueSource, RequeueRow } from '../../core/queue.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, TASK_REQUEUED, TASK_WITHDRAWN } from '../../core/events.js'
import { failTask, leaseQueued } from '../../core/lease.js'
import { appendedAndReduced, deriveQueues, FAILURES_TO_STOP, keyOf, QUEUE_ACTOR, QUEUED, queueTask, queueTaskWithin, STALE_ADMISSION, STOPPED, WITHDRAWN, withdrawTask } from '../../core/queue.js'
import { runWithdrawLegacy } from '../../nodes/launch/launch-root.js'
import { LEGACY_REASON, withdrawLegacyLaunchTasks } from '../../nodes/launch/launch-withdraw.js'
import { cardTransitions } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { eventCount, eventsOf, taskState } from './merge-bench.js'

const TS = '2026-10-19T09:00:00.000Z'
const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function busFile(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'launch-withdraw-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

const launchTask = (cardId: number): QueuedTask => ({ queue: 'launch', cardId, generation: `admission-${cardId}` })

function stopped(db: DatabaseSync, task: QueuedTask): void {
  queueTask(db, TS, task)
  for (let failure = 0; failure < FAILURES_TO_STOP; failure++)
    failTask(db, cardTransitions(), TS, leaseQueued(db, TS, keyOf(task), 'worker:launch:test')!, { reason: 'fault', withdraw: false }, SILENT_MS)
}

describe('bus:launch --withdraw-legacy', () => {
  it('every queued and stopped launch task is withdrawn with reason legacy and nothing is started', () => {
    const file = busFile()
    const db = openBus(file)
    const queued = [launchTask(80), launchTask(83)]
    for (const task of queued)
      queueTask(db, TS, task)
    const halted = launchTask(138)
    stopped(db, halted)
    const review: QueuedTask = { queue: 'review', cardId: 144, pr: 900, head: 'a'.repeat(40) }
    queueTask(db, TS, review)
    expect(taskState(db, keyOf(halted)).state).toBe(STOPPED)
    db.close()

    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: string) => lines.push(line))
    expect(runWithdrawLegacy(file, () => new Date(TS))).toBe(0)

    const after = openBus(file)
    for (const task of [...queued, halted])
      expect(taskState(after, keyOf(task)).state).toBe(WITHDRAWN)
    expect(taskState(after, keyOf(review)).state).toBe('queued')
    expect(eventsOf(after, 'task.failed').filter(payload => payload.reason === LEGACY_REASON).map(payload => payload.task_key)).toEqual([...queued, halted].map(keyOf))
    expect(eventsOf(after, 'card.started')).toEqual([])
    expect(lines.at(-1)).toContain('3 withdrawn')
    after.close()
  })

  it('a second withdraw pass writes nothing', () => {
    const db = openBus(busFile())
    queueTask(db, TS, launchTask(80))
    stopped(db, launchTask(83))
    expect(withdrawLegacyLaunchTasks(db, TS)).toHaveLength(2)
    const events = eventCount(db)
    expect(withdrawLegacyLaunchTasks(db, TS)).toEqual([])
    expect(eventCount(db)).toBe(events)
    db.close()
  })

  it('a withdrawn launch task is not queued again by the launch node detection of the same candidate', () => {
    const db = openBus(busFile())
    const task = launchTask(80)
    queueTask(db, TS, task)
    withdrawLegacyLaunchTasks(db, TS)
    expect(queueTaskWithin(db, TS, task)).toBe(false)
    expect(taskState(db, keyOf(task)).state).toBe(WITHDRAWN)
    db.close()
  })
})

const READMITTED_CARD = 2326
const FIRST_ADMISSION = `${CARD_ADMITTED}:${READMITTED_CARD}:80b41c376e5b:2026-11-26T14:58:55Z`
const SECOND_ADMISSION = `${CARD_ADMITTED}:${READMITTED_CARD}:9e4696a27c74:2026-12-05T09:00:00Z`

function admit(db: DatabaseSync, dedupeKey: string, payload: Record<string, unknown> = {}): void {
  appendEvent(db, { ts: TS, type: CARD_ADMITTED, actor: QUEUE_ACTOR, cardId: READMITTED_CARD, pr: null, head: null, dedupeKey, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], ...payload }, legacy: false })
}

const launchOf = (generation: string): QueuedTask => ({ queue: 'launch', cardId: READMITTED_CARD, generation })

function stateOf(db: DatabaseSync, task: QueuedTask): string | undefined {
  return (db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(keyOf(task)) as { state: string } | undefined)?.state
}

function requeuing(task: QueuedTask): QueueSource {
  const row: RequeueRow = { task_key: keyOf(task), queue: task.queue, card_id: task.cardId, pr: null, head: null, failure: 0 }
  return { requeue: () => [row] }
}

const anyRequeue = (): boolean => true

function requeuedByHand(db: DatabaseSync, task: QueuedTask, after: string): void {
  appendedAndReduced(db, { ts: TS, type: TASK_REQUEUED, actor: QUEUE_ACTOR, cardId: READMITTED_CARD, pr: null, head: null, dedupeKey: `${TASK_REQUEUED}:${keyOf(task)}:${after}`, payload: { task_key: keyOf(task), queue: task.queue, generation: task.generation }, legacy: false })
}

describe('a re-admit withdraws the tasks of the earlier admit generation', () => {
  it('a re-admit withdraws the launch task of the earlier admit generation', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION)
    const old = launchOf(FIRST_ADMISSION)
    queueTask(db, TS, old)
    admit(db, SECOND_ADMISSION)
    const current = launchOf(SECOND_ADMISSION)
    queueTask(db, TS, current)

    deriveQueues(db, TS, [], anyRequeue)

    expect(stateOf(db, old)).toBe(WITHDRAWN)
    expect(stateOf(db, current)).toBe(QUEUED)
    expect(eventsOf(db, TASK_WITHDRAWN)).toEqual([expect.objectContaining({ task_key: keyOf(old), reason: STALE_ADMISSION })])
    db.close()
  })

  it('no requeue brings back a task of the earlier admit generation, by the queue sources or by a written requeue', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION, { admission: 'admission-1' })
    const old = launchOf('admission-1')
    const ghost = launchOf('admission-1:ghost-2')
    queueTask(db, TS, old)
    queueTask(db, TS, ghost)
    withdrawTask(db, TS, ghost)
    admit(db, SECOND_ADMISSION, { admission: 'admission-2' })

    deriveQueues(db, TS, [requeuing(old), requeuing(ghost)], anyRequeue)
    requeuedByHand(db, old, 'by-hand')
    requeuedByHand(db, ghost, 'by-hand')

    expect([stateOf(db, old), stateOf(db, ghost)]).toEqual([WITHDRAWN, WITHDRAWN])
    db.close()
  })

  it('before any re-admit the task of the one admission is requeued as before', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION, { admission: 'admission-1' })
    const task = launchOf('admission-1')
    queueTask(db, TS, task)
    withdrawTask(db, TS, task)

    deriveQueues(db, TS, [requeuing(task)], anyRequeue)

    expect(stateOf(db, task)).toBe(QUEUED)
    db.close()
  })

  it('a task requeued before the re-admit keeps its requeue, and the re-admit then withdraws it', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION, { admission: 'admission-1' })
    const task = launchOf('admission-1')
    queueTask(db, TS, task)
    withdrawTask(db, TS, task)
    requeuedByHand(db, task, 'before')
    expect(stateOf(db, task)).toBe(QUEUED)
    admit(db, SECOND_ADMISSION, { admission: 'admission-2' })

    deriveQueues(db, TS, [], anyRequeue)

    expect(stateOf(db, task)).toBe(WITHDRAWN)
    db.close()
  })
})
