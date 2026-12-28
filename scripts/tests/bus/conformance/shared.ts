import type { BusEvent } from '../../../core/db.js'
import type { EventRow } from '../../../core/events-query.js'
import type { QueuedTask } from '../bus-fake.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { archivedInState } from '../../../core/archive.js'
import { appendEvent, HEARTBEATS, openBus, openWordedWait as openBusWait, RETIRED_FIELD } from '../../../core/db.js'
import { EITHER_JOURNAL, events } from '../../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DEFERRED, CARD_PULSE, CARD_STARTED, CARD_STOPPED, PR_OBSERVED, QUESTION_OWNER, REVIEW_RECORDED, TASK_ENQUEUED, WORKER_STARTED } from '../../../core/events/events.js'
import * as leaseModule from '../../../core/lease.js'
import { DERIVE_EVERY_TICKS } from '../../../core/node.js'
import * as queueModule from '../../../core/queue.js'
import { keyOf } from '../../../core/queue.js'
import { reduce } from '../../../core/reducer.js'
import { Rejection } from '../../../core/stored.js'
import { GENERATION_VARIABLE, INSTANCE_VARIABLE } from '../../../ports/bus-process-flags.js'
import { busProjections, cardTransitions, windowRequestBus } from '../../../supervisor/composition.js'
import { reviewCandidates } from '../../../supervisor/derive-queues.js'
import * as fakeModule from '../bus-fake.js'
import { busOnFakeStore } from '../bus-fake.js'
import { cardBody, sha } from '../github-fake.js'
import { cardTransitionsOnTheFake, cardVerified, BUS_CONTRACT as FAKE_CONTRACT, mergeBench } from '../merge-bench.js'
import { candidatesOnTheFake } from '../merge-detection.js'

export const HEAD = '0123456789abcdef0123456789abcdef01234567'
export const WORKER = 'worker:launch:s1'
export const NOW = '2026-11-22T10:00:00.000Z'
export const START = Date.parse(NOW)
export const at = (minutes: number): string => new Date(START + minutes * 60_000).toISOString()

export function event(fields: Partial<BusEvent> & Pick<BusEvent, 'dedupeKey'>): BusEvent {
  return { ts: NOW, type: CARD_STARTED, actor: WORKER, cardId: null, pr: null, head: null, payload: {}, legacy: false, ...fields }
}

export const DECIDED_CARD = 7
const LAUNCH_TASK = { queue: 'launch', cardId: DECIDED_CARD, generation: 'g1' } as const

export const ADMISSION_AND_TASK: readonly BusEvent[] = [
  event({ dedupeKey: 'admitted', type: CARD_ADMITTED, actor: 'netwatch', cardId: DECIDED_CARD }),
  event({ dedupeKey: 'enqueued', type: TASK_ENQUEUED, actor: 'policy', cardId: DECIDED_CARD, payload: { task_key: keyOf(LAUNCH_TASK), queue: LAUNCH_TASK.queue, generation: LAUNCH_TASK.generation } }),
  event({ dedupeKey: 'observed', type: PR_OBSERVED, actor: 'netwatch', cardId: 8, pr: 41, head: HEAD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } }),
]

export function storedEvents(db: DatabaseSync): unknown[] {
  return events(db, { legacy: EITHER_JOURNAL })
}

export const { StaleLease } = leaseModule
export const FAKE_TASK_BUS = busOnFakeStore(DatabaseSync, Rejection, { staleLease: StaleLease, archivedMerged: db => archivedInState(db, 'merged') })
export const CARDS = cardTransitions()
export const SILENT_MS = 20 * 60_000
export const OTHER_HEAD = 'f'.repeat(40)
export const BODY = 'abcdef0123456789'
export const ACTOR = 'worker:merge:w1'
export const task = (queue: QueuedTask['queue'], cardId: number, fields: Partial<QueuedTask> = {}): QueuedTask => ({ queue, cardId, ...fields })
export const onPr = (queue: QueuedTask['queue'], cardId: number, pr: number, fields: Partial<QueuedTask> = {}): QueuedTask => task(queue, cardId, { pr, head: HEAD, ...fields })

export function answerOf(work: () => unknown): unknown {
  try {
    return work()
  }
  catch (error) {
    return { thrown: (error as Error).constructor.name, message: (error as Error).message }
  }
}

export const CARD = 7
export const stored = (type: string, key: string, fields: Partial<BusEvent> = {}): BusEvent => event({ type, dedupeKey: key, cardId: CARD, ...fields })

export const JOURNAL: readonly BusEvent[] = [
  stored(CARD_ADMITTED, 'card.admitted:7:a', { payload: { lane: 'lane-1', admission: 'admission-1', bodySha: BODY } }),
  stored(CARD_ADMITTED, 'card.admitted:7:b', { payload: { admission: 'admission-2', bodySha: BODY.replace('a', 'b') } }),
  stored(CARD_STOPPED, 'no widen', { payload: { reason: QUESTION_OWNER, detail: 'plain', widen: [] } }),
  stored(CARD_STOPPED, 'widen', { payload: { reason: QUESTION_OWNER, detail: 'widen it', widen: ['a.ts', 3] } }),
  stored(CARD_STOPPED, 'agent', { payload: { reason: 'question.agent', widen: ['b.ts'] } }),
  stored('card.released', 'released', { payload: { request: 12 } }),
  stored('card.released', 'released of another', { cardId: 8, payload: { request: 'x' } }),
  stored('lane.assigned', 'assigned', { payload: { lane: 'lane-2', after: [3, 4] } }),
  stored('lane.assigned', 'assigned without after', { cardId: 8, payload: { lane: 'lane-3', reason: 'least-loaded' } }),
  stored(CARD_PULSE, 'pulse', { payload: { step: { at: 1 }, note: 'text' } }),
  stored('bus.pulse', 'tick 1', { cardId: null, ts: at(1) }),
  stored('bus.pulse', 'tick 2', { cardId: null, ts: at(2) }),
  stored('bus.pulse', 'tick 3', { cardId: null, ts: at(3) }),
  stored(PR_OBSERVED, 'seen', { pr: 40, head: HEAD, ts: at(4) }),
  stored('board.alarm', 'alarm 1', { payload: { reason: 'fault' }, ts: at(5) }),
]

export function seeded(): DatabaseSync {
  const db = openBus(':memory:')
  for (const each of JOURNAL)
    appendEvent(db, each)
  const beat = db.prepare(`INSERT INTO ${HEARTBEATS} (process, type, ts, payload) VALUES (?, 'process.heartbeat', ?, ?)`)
  beat.run('bus:merge', at(1), JSON.stringify({ queue: 'merge', slots: 1 }))
  beat.run('bus:merge-2', at(2), JSON.stringify({ queue: 'merge', slots: 3 }))
  beat.run('bus:old', at(1), JSON.stringify({ [RETIRED_FIELD]: true }))
  for (const [minute, stop] of [[0, 1], [1, 2]] as const)
    queueModule.queueTask(db, at(minute), task('answer', CARD, { stop }))
  return db
}

export const FAKE_SUPPLY = fakeModule.nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
export const HANDED = { [INSTANCE_VARIABLE]: 'i1', [GENERATION_VARIABLE]: 'g1' }
export const UNKNOWN_PID = 404
export const identityOf = (pid: number): { pid: number, pgid: number, lstart: string } | null => pid === UNKNOWN_PID ? null : { pid, pgid: pid, lstart: NOW }
export const NODE_RUNS = DERIVE_EVERY_TICKS + 1

export function withoutTheProcessOfTheNode(row: EventRow): unknown {
  return row.type === WORKER_STARTED ? { id: row.id, type: row.type, actor: row.actor } : row
}

export const portAt = fakeModule.readOnlyPortOnFakeStore(existsSync, FAKE_CONTRACT.openReadOnly)

export function benchOfEveryNode(benches: ReturnType<typeof mergeBench>[]): ReturnType<typeof mergeBench> {
  const bench = mergeBench()
  benches.push(bench)
  const ts = (): string => bench.clock.now().toISOString()
  const admitted = (cardId: number): boolean => {
    const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/${cardId}.ts\ncontinue: stop\nwho: shift\n\nMove it.\n`
    return appendEvent(bench.db, event({ ts: ts(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${cardId}`, cardId, payload: { lane: `lane-${cardId}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) } }))
  }
  const said = (type: string, cardId: number, payload: Record<string, unknown>): boolean => appendEvent(bench.db, event({ ts: ts(), type, actor: 'worker:fixture:roots', dedupeKey: `${type}:${cardId}`, cardId, payload }))
  for (const cardId of [1, 2, 3, 4, 5, 141, 142, 143, 144, 145, 146])
    admitted(cardId)
  for (const cardId of [2, 3, 141, 142, 143, 144])
    said(CARD_STARTED, cardId, { session: `s-${cardId}`, worktree: `/trees/${cardId}`, branch: `feat/card-${cardId}`, ...(cardId === 2 ? {} : { pid: 4242 }) })
  said(CARD_STOPPED, 3, { reason: QUESTION_OWNER, detail: 'may it?' })
  openBusWait(bench.db, [], ts(), 'worker:fixture:roots', { need: 'decision', text: 'may it?', card: 3 })
  said(CARD_DEFERRED, 4, { reason: 'later' })
  said(CARD_STOPPED, 5, { reason: 'question.agent', detail: 'an agent asks' })
  for (const cardId of [145, 146])
    said(CARD_CLOSED, cardId, { verification: 'run' })
  appendEvent(bench.db, event({ ts: ts(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:145:revive`, cardId: 145, payload: { card: '#145', lane: 'lane-145', source: 'revive' } }))
  bench.gitHub.open({ number: 41, head: sha('a'), body: cardBody(41), ref: 'feat/card-141' })
  bench.gitHub.open({ number: 42, head: sha('b'), body: cardBody(42), ref: 'feat/card-142', required: 'failure', failed: ['lint'] })
  bench.gitHub.open({ number: 43, head: sha('c'), body: cardBody(43), ref: 'feat/card-143' })
  bench.gitHub.open({ number: 44, head: sha('d'), body: cardBody(44), ref: 'feat/card-144' })
  for (const pr of [45, 46])
    bench.gitHub.open({ number: pr, head: sha('e'), body: cardBody(pr), ref: `feat/card-${pr + 100}` })
  bench.tick()
  for (const pr of [43, 45, 46])
    bench.gitHub.close(pr, true)
  bench.tick()
  for (const pr of [43, 45, 46])
    cardVerified(bench.db, ts(), pr + 100, pr)
  cardVerified(bench.db, ts(), 144, 44)
  const review = reviewCandidates(candidatesOnTheFake(bench.db), ts()).find(each => each.cardId === 144)! as QueuedTask
  const reviewer = 'worker:review:roots'
  queueModule.queueTask(bench.db, ts(), review)
  const lease = leaseModule.leaseQueued(bench.db, ts(), keyOf(review), reviewer)!
  leaseModule.completeTask(bench.db, CARDS, ts(), lease, [event({ ts: ts(), type: REVIEW_RECORDED, actor: reviewer, dedupeKey: `${REVIEW_RECORDED}:144`, cardId: 144, pr: 44, head: lease.head, payload: { head: lease.head, verdict: 'pass', card_body: windowRequestBus().cardBodyShaOfCard(bench.db, 144), reviewer_session: 'roots', findings: [] } })])
  bench.gitHub.open({ ...bench.gitHub.pulls.get(44)!, review: 'success' })
  bench.tick()
  admitted(6)
  reduce(bench.db, 'pending', busProjections())
  return bench
}

export interface NodeOnBothBuses {
  real: { prototype: object }
  fake: { prototype: object }
}

export function onTheFixedTime(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
}

export function scratchHome(prefix: string): () => string {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })
  return () => {
    const root = mkdtempSync(path.join(tmpdir(), prefix))
    roots.push(root)
    return root
  }
}

export function benchesClosedAfterEach(): ReturnType<typeof mergeBench>[] {
  const benches: ReturnType<typeof mergeBench>[] = []
  afterEach(() => {
    for (const made of benches.splice(0))
      made.close()
  })
  return benches
}
