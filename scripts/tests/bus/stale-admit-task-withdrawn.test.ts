import type { DatabaseSync } from 'node:sqlite'
import type { CardStart, CardStarter, QueuedCard } from '../../nodes/launch/launch-executor.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { RequestContext } from '../../window/requests/context.js'
import type { MergeBench } from './merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, POLICY_DENIED } from '../../core/events.js'
import { taskKey } from '../../core/identifiers.js'
import { leaseNext } from '../../core/lease.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { QUEUED, STALE_ADMISSION, WITHDRAWN } from '../../core/queue.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { cardTransitions } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { requeue } from '../../window/requests/requeue.js'
import { eventsOf, mergeBench, taskState } from './merge-bench.js'

const CARD = 2326
const FIRST = 'admission-2326-80b41c376e5b'
const SECOND = 'admission-2326-9e4696a27c74'
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const roomy = (): { bavail: number, bsize: number } => ({ bavail: 1024 ** 3, bsize: 4096 })
const launchKeyOf = (generation: string): string => taskKey({ queue: 'launch', cardId: CARD, generation })

class RecordingStarter implements CardStarter {
  starts: QueuedCard[] = []
  stops = 0
  constructor(private readonly during: () => void = () => {}) {}

  start(card: QueuedCard): CardStart {
    this.starts.push(card)
    this.during()
    return { kind: 'started', card: { session: 's', worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {
    this.stops += 1
  }
}

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function admit(bench: MergeBench, admission: string): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission }, legacy: false })
}

function admittedOnce(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  admit(bench, FIRST)
  bench.tick()
  return bench
}

function executorOf(bench: MergeBench, starter: CardStarter): LaunchExecutor {
  return new LaunchExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: bench.db, starter, clock: bench.clock.now, disk: roomy, isolation: sandboxed })
}

function leased(bench: MergeBench) {
  return leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'launch', 'worker:launch:w')!
}

function ownerContext(db: DatabaseSync, now: () => Date): RequestContext {
  return { db, now: () => now().toISOString() } as unknown as RequestContext
}

describe('a re-admit withdraws the launch task of the earlier admit generation', () => {
  it('a re-admit withdraws the launch task of the earlier admit generation', () => {
    const bench = admittedOnce()
    const lease = leased(bench)
    expect(lease.taskKey).toBe(launchKeyOf(FIRST))
    admit(bench, SECOND)
    const starter = new RecordingStarter()

    const outcome = executorOf(bench, starter).launch(lease)

    expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: STALE_ADMISSION }, next: WITHDRAWN })
    expect(starter.starts).toEqual([])
    expect(taskState(bench.db, launchKeyOf(FIRST))?.state).toBe(WITHDRAWN)
    expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([expect.objectContaining({ reason: STALE_ADMISSION, detail: expect.stringContaining(SECOND) })])
  })

  it('a re-admit that lands while the session starts fences the start and stops the session', () => {
    const bench = admittedOnce()
    const lease = leased(bench)
    const starter = new RecordingStarter(() => admit(bench, SECOND))

    const outcome = executorOf(bench, starter).launch(lease)

    expect(outcome).toEqual({ kind: 'fenced', taskKey: launchKeyOf(FIRST) })
    expect(starter.stops).toBe(1)
  })

  it('the owner requeue of the earlier generation is refused, and the next tick queues only the current one', () => {
    const bench = admittedOnce()
    const lease = leased(bench)
    admit(bench, SECOND)
    executorOf(bench, new RecordingStarter()).launch(lease)

    const asked = requeue(ownerContext(bench.db, bench.clock.now), 1, { task_key: launchKeyOf(FIRST) }, true)
    bench.tick()

    expect(asked).toEqual({ done: false, why: expect.stringContaining(`${CARD_ADMITTED} ${SECOND} of card #${CARD} replaced`) })
    expect(taskState(bench.db, launchKeyOf(FIRST))?.state).toBe(WITHDRAWN)
    expect(taskState(bench.db, launchKeyOf(SECOND))?.state).toBe(QUEUED)
  })

  it('a requeue of the task of the one admission is not refused for its admission', () => {
    const bench = admittedOnce()
    executorOf(bench, new RecordingStarter()).launch(leased(bench))

    const asked = requeue(ownerContext(bench.db, bench.clock.now), 1, { task_key: launchKeyOf(FIRST) }, true)

    expect(asked.why).not.toContain('replaced')
  })
})
