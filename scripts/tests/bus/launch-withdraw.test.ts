import type { CardStart, CardStarter, QueuedCard } from '../../nodes/launch/launch-executor.js'
import type { QueuePass } from '../../supervisor/derive-queues.js'
import type { Lease, QueuedTask } from './bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, POLICY_DENIED, TASK_REQUEUED, TASK_WITHDRAWN } from '../../core/events.js'
import { mainsSinceLastMechanics, ofPr, all as pullRequests } from '../../core/pr-readings.js'
import { QUEUE_ACTOR, QUEUED, Rejection, WITHDRAWN } from '../../core/stored-event.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { LEGACY_REASON, withdrawLegacyLaunchTasks } from '../../nodes/launch/launch-withdraw.js'
import { withDecisionsHeldAt } from '../../policy/shards.js'
import { derivedQueues } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, FAILURES_TO_STOP, keyOf, LEASED, runWithdrawLegacyOnFakeStore, STALE_ADMISSION, STOPPED } from './bus-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake as cardTransitions, eventCount, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake, taskState } from './merge-bench.js'
import { decisionsAt, QUEUES } from './merge-detection.js'

const { replacingAdmission } = LAUNCH_BUS
const { appendEvent, appendedAndReduced, failTask, leaseNext, leaseQueued, openBus, queueTask, queueTaskWithin, reduce, withdrawTask } = busOnFakeStore(DatabaseSync, Rejection)
const runWithdrawLegacy = runWithdrawLegacyOnFakeStore({ open: openBus, withdraw: (db, ts) => withdrawLegacyLaunchTasks(LAUNCH_BUS, db, ts), reason: LEGACY_REASON })
const QUEUE_PASS: Omit<QueuePass, 'sources' | 'mayRequeue'> = { queues: QUEUES, prs: { all: pullRequests, ofPr, mainsSinceLastMechanics }, decisionsAt, held: (db, ts, work) => withDecisionsHeldAt(db, new Date(ts), work), cardBus: cardBusOnTheFake }

type QueueSource = QueuePass['sources'][number]
type RequeueRow = ReturnType<NonNullable<QueueSource['requeue']>>[number]

function deriveQueues(db: DatabaseSync, ts: string, sources: readonly QueueSource[], mayRequeue: QueuePass['mayRequeue']): void {
  derivedQueues(db, ts, { ...QUEUE_PASS, sources, mayRequeue })
}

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
    expect(withdrawLegacyLaunchTasks(LAUNCH_BUS, db, TS)).toHaveLength(2)
    const events = eventCount(db)
    expect(withdrawLegacyLaunchTasks(LAUNCH_BUS, db, TS)).toEqual([])
    expect(eventCount(db)).toBe(events)
    db.close()
  })

  it('a withdrawn launch task is not queued again by the launch node detection of the same candidate', () => {
    const db = openBus(busFile())
    const task = launchTask(80)
    queueTask(db, TS, task)
    withdrawLegacyLaunchTasks(LAUNCH_BUS, db, TS)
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
  it('a re-admit withdraws the queued launch task of the earlier admit generation by the queue derivation', () => {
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
    expect(eventsOf(db, TASK_REQUEUED)).toEqual([])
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

  it('a requeue folded before the re-admit stays valid when the events are reduced again', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION, { admission: 'admission-1' })
    const task = launchOf('admission-1')
    queueTask(db, TS, task)
    withdrawTask(db, TS, task)
    requeuedByHand(db, task, 'before')
    admit(db, SECOND_ADMISSION, { admission: 'admission-2' })

    reduce(db, 'rebuild', projectionsOnTheFake())

    expect(stateOf(db, task)).toBe(QUEUED)
    db.close()
  })

  it('a re-admit withdraws the leased and the stopped task of the earlier admit generation too', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION, { admission: 'admission-1' })
    const leased = launchOf('admission-1')
    queueTask(db, TS, leased)
    leaseQueued(db, TS, keyOf(leased), 'worker:launch:test')
    const halted = launchOf('admission-1:decision-3')
    stopped(db, halted)
    expect([stateOf(db, leased), stateOf(db, halted)]).toEqual([LEASED, STOPPED])
    admit(db, SECOND_ADMISSION, { admission: 'admission-2' })

    deriveQueues(db, TS, [], anyRequeue)

    expect([stateOf(db, leased), stateOf(db, halted)]).toEqual([WITHDRAWN, WITHDRAWN])
    expect(eventsOf(db, TASK_WITHDRAWN).map(payload => payload.reason)).toEqual([STALE_ADMISSION, STALE_ADMISSION])
    db.close()
  })

  it('the re-admit sweep leaves alone a task with a pull request, even one whose key reads like the earlier admission', () => {
    const db = openBus(busFile())
    admit(db, FIRST_ADMISSION, { admission: '900' })
    const ofAPullRequest: QueuedTask = { queue: 'launch', cardId: READMITTED_CARD, pr: 900 }
    queueTask(db, TS, ofAPullRequest)
    expect(keyOf(ofAPullRequest)).toBe(`launch:${READMITTED_CARD}:900:-`)
    admit(db, SECOND_ADMISSION, { admission: 'admission-2' })

    deriveQueues(db, TS, [], anyRequeue)

    expect(stateOf(db, ofAPullRequest)).toBe(QUEUED)
    expect(eventsOf(db, TASK_WITHDRAWN)).toEqual([])
    db.close()
  })
})

class ReadmittingStarter implements CardStarter {
  starts: QueuedCard[] = []
  stops = 0
  constructor(private readonly during: () => void = () => {}) {}

  start(card: QueuedCard): CardStart {
    this.starts.push(card)
    this.during()
    return { kind: 'started', card: { session: 's', worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {
    this.stops++
  }
}

function launchOfAnEarlierAdmission(readmitBefore: boolean) {
  const bench = mergeBench()
  try {
    const now = (): string => bench.clock.now().toISOString()
    const readmit = (): void => {
      appendEvent(bench.db, { ts: now(), type: CARD_ADMITTED, actor: QUEUE_ACTOR, cardId: READMITTED_CARD, pr: null, head: null, dedupeKey: SECOND_ADMISSION, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-2' }, legacy: false })
    }
    appendEvent(bench.db, { ts: now(), type: CARD_ADMITTED, actor: QUEUE_ACTOR, cardId: READMITTED_CARD, pr: null, head: null, dedupeKey: FIRST_ADMISSION, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
    bench.tick()
    const lease: Lease = leaseNext(bench.db, pullRequests(bench.db), now(), 'launch', 'worker:launch:w')!
    if (readmitBefore)
      readmit()
    const starter = new ReadmittingStarter(readmitBefore ? undefined : readmit)
    const executor = new LaunchExecutor({ bus: LAUNCH_BUS, cards: cardTransitions(), silentMs: SILENT_MS, db: bench.db, starter, clock: bench.clock.now, disk: () => ({ bavail: 1024 ** 3, bsize: 4096 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const outcome = executor.launch(lease)
    return {
      lease,
      outcome,
      starter,
      task: taskState(bench.db, keyOf(launchOf('admission-1'))),
      started: eventsOf(bench.db, CARD_STARTED),
      denials: eventsOf(bench.db, POLICY_DENIED),
    }
  }
  finally {
    bench.close()
  }
}

describe('the launch executor and a lease of an earlier admit generation', () => {
  it('a re-admit withdraws the launch task of the earlier admit generation even once leased: stale_admission, and nothing starts', () => {
    const run = launchOfAnEarlierAdmission(true)

    expect(run.lease.taskKey).toBe(keyOf(launchOf('admission-1')))
    expect(run.outcome).toMatchObject({ kind: 'denied', denial: { kind: 'technical', reason: STALE_ADMISSION } })
    expect(run.starter.starts).toEqual([])
    expect(run.started).toEqual([])
    expect(run.task.state).toBe(WITHDRAWN)
    expect(run.denials).toMatchObject([{ command: 'launch', kind: 'technical', reason: STALE_ADMISSION }])
  })

  it('a re-admit landing while the session starts fences the start: no card.started, and the started session is stopped', () => {
    const run = launchOfAnEarlierAdmission(false)

    expect(run.starter.starts).toHaveLength(1)
    expect(run.outcome).toEqual({ kind: 'fenced', taskKey: run.lease.taskKey })
    expect(run.started).toEqual([])
    expect(run.starter.stops).toBe(1)
  })
})

function admittedBus(...admissions: readonly (readonly [string, Record<string, unknown>?])[]): DatabaseSync {
  const db = openBus(busFile())
  for (const [dedupeKey, payload = {}] of admissions)
    admit(db, dedupeKey, payload)
  return db
}

describe('the replacing admission of a task generation', () => {
  it('a task of an earlier admission is replaced by the latest one, a decision suffix included', () => {
    const db = admittedBus([FIRST_ADMISSION], [SECOND_ADMISSION])
    expect(replacingAdmission(db, READMITTED_CARD, FIRST_ADMISSION)).toBe(SECOND_ADMISSION)
    expect(replacingAdmission(db, READMITTED_CARD, `${FIRST_ADMISSION}:decision-7`)).toBe(SECOND_ADMISSION)
    db.close()
  })

  it('the task of the current admission is not replaced', () => {
    const twice = admittedBus([FIRST_ADMISSION], [SECOND_ADMISSION])
    expect(replacingAdmission(twice, READMITTED_CARD, SECOND_ADMISSION)).toBeNull()
    twice.close()
    const once = admittedBus([FIRST_ADMISSION])
    expect(replacingAdmission(once, READMITTED_CARD, FIRST_ADMISSION)).toBeNull()
    once.close()
  })

  it('a task of no recorded admission, or with no generation, is not judged by admission', () => {
    const db = admittedBus([FIRST_ADMISSION], [SECOND_ADMISSION])
    expect(replacingAdmission(db, READMITTED_CARD, 'decision-9')).toBeNull()
    expect(replacingAdmission(db, READMITTED_CARD, undefined)).toBeNull()
    db.close()
    const none = admittedBus()
    expect(replacingAdmission(none, READMITTED_CARD, FIRST_ADMISSION)).toBeNull()
    none.close()
  })

  it('an admission named in the payload wins over the dedupe key of its event', () => {
    const db = admittedBus([FIRST_ADMISSION, { admission: 'admission-2326-80b41c376e5b' }], [SECOND_ADMISSION, { admission: 'admission-2326-9e4696a27c74' }])
    expect(replacingAdmission(db, READMITTED_CARD, 'admission-2326-80b41c376e5b')).toBe('admission-2326-9e4696a27c74')
    db.close()
  })
})
