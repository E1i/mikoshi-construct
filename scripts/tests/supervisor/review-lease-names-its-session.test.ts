import type { ReviewStart, TreeTools } from '../../nodes/review/reviewer.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { SessionLife } from '../../supervisor/recorded-worker.js'
import type { Lease, QueuedTask } from '../bus/bus-fake.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { defaultBusPath } from '../../core/bus-path.js'
import { BOARD_ALARM, CARD_ADMITTED, REVIEW_RECORDED, SESSION_HEARTBEAT, SESSION_STALLED, TASK_FAILED } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { osDescendants, REVIEW_CEILING_MS } from '../../nodes/review/review-session.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { claudeReviewer, realReviewStart, recordReviewSessionBegan } from '../../nodes/review/reviewer.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { UNREAD_GAUGES } from '../../ports/client/contract.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { OVER_TIME, RoundOverTime } from '../../supervisor/expected-time.js'
import { beatsOfLeaseOn } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { actionInCardTree, LIVENESS_NOT_READ, NO_PROGRESS_LINES, pulseIn, StalledSessions, transcriptMoved } from '../../supervisor/stalled-sessions.js'
import { busOnFakeStore, heartbeatBusOnFakeStore, keyOf, reviewBusOnFakeStore } from '../bus/bus-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake as cardTransitions } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

const { appendEvent, failTask, leaseQueued, openBus, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW_BUS = reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })
const HEARTBEAT_BUS = heartbeatBusOnFakeStore(DatabaseSync, Rejection)

const UNREAD_TREES = new InMemoryProcessTable({ cwds: { kind: 'unreadable', why: 'this test reads no card tree' } })
const LEASED_AT = Date.parse('2026-11-30T08:00:00.000Z')
const MINUTE_MS = 60_000
const REVIEWER = 'f2529c83-0000-4000-8000-000000000001'
const REPO = '/repo/under/review'
const ACTION = 'now: Bash pnpm exec vitest run, running for 3 min'
const REVIEW: QueuedTask = { queue: 'review', cardId: 2506, pr: 2140, head: '4'.repeat(40) }
const MEASURED_REVIEWS = [2501, 2502, 2503] as const
const SWEEP_MINUTES = 30
const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function at(minutes: number): string {
  return new Date(LEASED_AT + minutes * MINUTE_MS).toISOString()
}

function admitted(db: DatabaseSync, card: number): void {
  const text = `card: #${card} reviewed [implement/construct/M/cheap/auto] · depends — · blocks —\n\nA reviewed card.\n`
  appendEvent(db, { ts: at(-60), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:reviewed-${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `reviewed-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function busWithReview(): { db: DatabaseSync, lease: Lease } {
  const root = mkdtempSync(path.join(tmpdir(), 'review-lease-session-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  opened.push(db)
  for (const card of [...MEASURED_REVIEWS, REVIEW.cardId])
    admitted(db, card)
  for (const card of MEASURED_REVIEWS)
    appendEvent(db, { ts: at(-30), type: REVIEW_RECORDED, actor: 'worker:review:worker-1', cardId: card, pr: card, head: 'a'.repeat(40), dedupeKey: `${REVIEW_RECORDED}:measured-${card}`, payload: { verdict: 'pass', review_ms: 5 * MINUTE_MS }, legacy: false })
  queueTask(db, at(0), REVIEW)
  return { db, lease: leaseQueued(db, at(0), keyOf(REVIEW), 'worker:review:worker-1')! }
}

function sweep(db: DatabaseSync, life: SessionLife): string[] {
  const clock = (): Date => new Date(at(SWEEP_MINUTES))
  const actionIn = (tree: string, session: string): string | null => tree === REPO && session === REVIEWER ? ACTION : null
  const overTime = new RoundOverTime(cardTransitions().bus, db, clock, actionInCardTree(cardTransitions().bus, db, clock, actionIn, REPO))
  return new StalledSessions(db, clock, { cards: cardTransitions(), trees: UNREAD_TREES, lifeOf: () => life, overTime, stop: () => {}, spendOf: () => null, pulseOf: session => session === REVIEWER ? '4100,4101' : null }).step()
}

function reasonsOf(db: DatabaseSync, type: string, field: string): string[] {
  return (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type) as { payload: string }[]).map(row => String((JSON.parse(row.payload) as Record<string, unknown>)[field]))
}

describe('a review lease names its reviewer session from its start', () => {
  it('a started and live reviewer is never reported as having no live process, and its over_time alarm reads its transcript', () => {
    const { db, lease } = busWithReview()
    expect(recordReviewSessionBegan(REVIEW_BUS, db, at(0), lease, REVIEWER, { ...UNREAD_GAUGES }, roleStampOf('review'))).toBe(true)

    sweep(db, 'live')

    const stalls = reasonsOf(db, SESSION_STALLED, 'reason')
    expect(stalls.filter(reason => reason.includes('no live process'))).toEqual([])
    expect(stalls.every(reason => reason.includes(REVIEWER))).toBe(true)
    expect(reasonsOf(db, SESSION_STALLED, 'session').every(session => session === REVIEWER)).toBe(true)
    const overTime = reasonsOf(db, BOARD_ALARM, 'detail').filter(detail => detail.includes(`${REVIEW.queue} round of card #${REVIEW.cardId}`))
    expect(overTime).toEqual([expect.stringContaining(ACTION)])
    expect(reasonsOf(db, BOARD_ALARM, 'reason')).toContain(OVER_TIME)
  })

  it('a leased review with no session named yet reads its liveness as not read in the stall and in the over_time alarm', () => {
    const { db } = busWithReview()

    sweep(db, 'dead')

    const stalls = reasonsOf(db, SESSION_STALLED, 'reason')
    expect(stalls).toEqual([expect.stringContaining(LIVENESS_NOT_READ)])
    expect(stalls.filter(reason => reason.includes('no live process'))).toEqual([])
    const overTime = reasonsOf(db, BOARD_ALARM, 'detail').filter(detail => detail.includes(`${REVIEW.queue} round of card #${REVIEW.cardId}`))
    expect(overTime).toEqual([expect.stringContaining(LIVENESS_NOT_READ)])
    expect(overTime.filter(detail => detail.includes('no transcript'))).toEqual([])
  })
})

describe('the reviewer as production wires it', () => {
  it('names its session on the lease before the session runs', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'review-lease-wiring-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    queueTask(db, at(0), REVIEW)
    const lease = leaseQueued(db, at(0), keyOf(REVIEW), 'worker:review:worker-1')!
    db.close()
    const dir = path.join(root, 'trees')
    const tools: TreeTools = { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: lease.head!, status: [] }) }
    const named: { session: string, onLease: (string | null)[] }[] = []
    const spawn = async (params: SpawnSessionParams): Promise<number> => {
      const read = openBus(busPath)
      try {
        named.push({ session: params.sessionId!, onLease: beatsOfLeaseOn(HEARTBEAT_BUS, read, { taskKey: lease.taskKey, leaseGen: lease.leaseGen }).map(beat => beat.session) })
      }
      finally {
        read.close()
      }
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    }
    const start: ReviewStart = { ...realReviewStart(REVIEW_BUS, busPath), gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, descendants: osDescendants(new InMemoryProcessTable({})), verdictPollMs: 10 }

    const review = await claudeReviewer(claudeClient, new ReviewTrees('/repo', dir, tools), start, spawn)(lease, fullReview('plan'))

    expect(named).toEqual([{ session: review.session, onLease: [review.session] }])
  })

  it('the record that a review session began names its role contract', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'review-began-stamp-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    opened.push(db)
    queueTask(db, at(0), REVIEW)
    const lease = leaseQueued(db, at(0), keyOf(REVIEW), 'worker:review:worker-1')!
    const dir = path.join(root, 'trees')
    const tools: TreeTools = { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: lease.head!, status: [] }) }
    const spawn = async (params: SpawnSessionParams): Promise<number> => {
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    }
    const start: ReviewStart = { ...realReviewStart(REVIEW_BUS, busPath), gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, descendants: osDescendants(new InMemoryProcessTable({})), verdictPollMs: 10 }

    const review = await claudeReviewer(claudeClient, new ReviewTrees('/repo', dir, tools), start, spawn)(lease, fullReview('plan'))

    const began = db.prepare('SELECT payload FROM events WHERE type = ?').all(SESSION_HEARTBEAT) as { payload: string }[]
    expect(began.map(row => JSON.parse(row.payload) as unknown)).toEqual([expect.objectContaining({ session: review.session, ...roleStampOf('review') })])
  })
})

const STALL_LEASED_AT = Date.parse('2026-11-10T08:00:00.000Z')
const SESSION = 'review-under-watch'
const STALLED_REVIEW: QueuedTask = { queue: 'review', cardId: 1787, pr: 1527, head: 'c'.repeat(40) }
const reviewLine = NO_PROGRESS_LINES.review / 60_000
const reviewCeiling = REVIEW_CEILING_MS / 60_000
const STILL_CONTEXT = 62659

function stallAt(minutes: number): Date {
  return new Date(STALL_LEASED_AT + minutes * 60_000)
}

function busWithStalledReview(): { db: DatabaseSync, lease: Lease } {
  const root = mkdtempSync(path.join(tmpdir(), 'review-stall-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  opened.push(db)
  queueTask(db, stallAt(0).toISOString(), STALLED_REVIEW)
  return { db, lease: leaseQueued(db, stallAt(0).toISOString(), keyOf(STALLED_REVIEW), 'worker:review:worker-1')! }
}

function beat(db: DatabaseSync, lease: Lease, minutes: number, gauges: { context: number, spent?: number, subagents?: { agent: string, spent: number }[] }): void {
  appendEvent(db, { ts: stallAt(minutes).toISOString(), type: SESSION_HEARTBEAT, actor: 'worker:review:worker-1', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_HEARTBEAT}:${lease.taskKey}:${lease.leaseGen}:${minutes}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, session: SESSION, ...gauges }, legacy: false })
}

interface Watch {
  sweepAt: (minutes: number) => string[]
  stopped: string[]
}

function watching(db: DatabaseSync, pulseAt: (minutes: number) => string | null): Watch {
  let minutesNow = 0
  const stopped: string[] = []
  const watch = new StalledSessions(db, () => stallAt(minutesNow), { cards: cardTransitions(), trees: UNREAD_TREES, lifeOf: () => 'live', stop: session => stopped.push(session), spendOf: () => null, pulseOf: () => pulseAt(minutesNow) })
  return {
    stopped,
    sweepAt: (minutes) => {
      minutesNow = minutes
      return watch.step()
    },
  }
}

function stalledReasons(db: DatabaseSync): string[] {
  return reasonsOf(db, SESSION_STALLED, 'reason')
}

function failedReasons(db: DatabaseSync): string[] {
  return reasonsOf(db, TASK_FAILED, 'reason')
}

function stateOf(db: DatabaseSync, lease: Lease): string {
  return (db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(lease.taskKey) as { state: string }).state
}

describe('a review session judged on more than one signal', () => {
  it('a review session whose transcript grows with an unchanged context reading is not ended', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, () => '4100')
    for (let minute = 1; minute < reviewCeiling; minute++) {
      beat(db, lease, minute, { context: STILL_CONTEXT, spent: 1.5 + minute * 0.25 })
      expect(watch.sweepAt(minute + 0.5)).toEqual([])
    }
    expect(watch.stopped).toEqual([])
    expect(stalledReasons(db)).toEqual([])
    expect(stateOf(db, lease)).toBe('leased')
  })

  it('a live review session whose only stale signal is the context reading is not sent SIGTERM', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, () => null)
    for (let minute = 1; minute <= reviewLine + 1; minute++)
      beat(db, lease, minute, { context: STILL_CONTEXT })

    expect(watch.sweepAt(reviewLine + 1.5)).toEqual([expect.stringContaining('one stale signal stops nothing')])
    expect(watch.stopped).toEqual([])
    expect(stalledReasons(db)).toEqual([expect.stringContaining('only context stood still')])
    expect(stateOf(db, lease)).toBe('leased')
  })

  it('a review session whose process keeps moving while its context stands still is not stopped', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, minutes => `4100,${4200 + Math.floor(minutes)}`)
    for (let minute = 1; minute < reviewCeiling; minute++) {
      beat(db, lease, minute, { context: STILL_CONTEXT })
      expect(watch.sweepAt(minute + 0.5)).toEqual([])
    }
    expect(watch.stopped).toEqual([])
  })

  it('a review stalled twice on one head is warned the second time with the window route and keeps its lease', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, () => '4100')
    beat(db, lease, 1, { context: STILL_CONTEXT })
    expect(watch.sweepAt(1)).toEqual([])
    expect(watch.sweepAt(reviewLine + 2)).toEqual([expect.stringContaining('the session runs on and is not stopped')])
    expect(watch.sweepAt(reviewLine + 3)).toEqual([])
    expect(watch.stopped).toEqual([])
    expect(stateOf(db, lease)).toBe('leased')

    failTask(db, cardTransitions(), stallAt(reviewLine + 3).toISOString(), lease, { reason: 'exit 143', withdraw: false }, SILENT_MS)
    const again = leaseQueued(db, stallAt(reviewLine + 4).toISOString(), keyOf(STALLED_REVIEW), 'worker:review:worker-1')!
    expect(again.leaseGen).toBeGreaterThan(lease.leaseGen)
    beat(db, again, reviewLine + 5, { context: STILL_CONTEXT })
    expect(watch.sweepAt(reviewLine + 5)).toEqual([])
    const second = watch.sweepAt(2 * reviewLine + 6)

    expect(second).toEqual([expect.stringContaining('stalled a second time')])
    expect(second[0]).toContain('by slices')
    expect(second[0]).toContain('the session runs on and is not stopped')
    expect(watch.stopped).toEqual([])
    expect(stateOf(db, again)).toBe('leased')
    expect(failedReasons(db)).toEqual(['exit 143'])
  })

  it('a live review session that stays live past the next sweep after its first stall is warned once and not withdrawn', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, () => '4100')
    beat(db, lease, 1, { context: STILL_CONTEXT })
    expect(watch.sweepAt(1)).toEqual([])
    expect(watch.sweepAt(reviewLine + 2)).toEqual([expect.stringContaining('the session runs on and is not stopped')])
    for (let minute = reviewLine + 3; minute < reviewCeiling; minute++)
      expect(watch.sweepAt(minute)).toEqual([])

    expect(watch.stopped).toEqual([])
    expect(stateOf(db, lease)).toBe('leased')
  })

  it('a live review session with only its context readable is never stopped before its ceiling', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, () => null)
    const raised: string[] = []
    for (let minute = 1; minute < reviewCeiling; minute++) {
      beat(db, lease, minute, { context: STILL_CONTEXT })
      raised.push(...watch.sweepAt(minute + 0.5))
    }

    expect(watch.stopped).toEqual([])
    expect(raised).toEqual([expect.stringContaining('one stale signal stops nothing')])
    expect(stateOf(db, lease)).toBe('leased')
  })

  it('a review whose subagents grow while its own spend and context stand still keeps moving', () => {
    const { db, lease } = busWithStalledReview()
    const watch = watching(db, () => '4100')
    for (let minute = 1; minute < reviewCeiling; minute++) {
      beat(db, lease, minute, { context: STILL_CONTEXT, spent: 12.5, subagents: [{ agent: 'scan', spent: minute }] })
      expect(watch.sweepAt(minute + 0.5)).toEqual([])
    }
    expect(watch.stopped).toEqual([])
  })
})

describe('the readings the stall line judges on', () => {
  it('the transcript moves when only the subagents reading changes', () => {
    const leasedAt = stallAt(0).toISOString()
    const moved = transcriptMoved(leasedAt, [
      { ts: stallAt(1).toISOString(), spent: 3, subagents: '[{"spent":1}]' },
      { ts: stallAt(5).toISOString(), spent: 3, subagents: '[{"spent":2}]' },
      { ts: stallAt(9).toISOString(), spent: 3, subagents: '[{"spent":2}]' },
    ])
    expect(moved).toEqual({ readable: true, at: stallAt(5).toISOString() })
  })

  it('a heartbeat with no spend reading leaves the transcript unreadable', () => {
    expect(transcriptMoved(stallAt(0).toISOString(), [{ ts: stallAt(1).toISOString(), spent: null, subagents: null }])).toEqual({ readable: false, at: stallAt(0).toISOString() })
  })

  it('the process pulse of a session covers its descendants, not only the process naming it', () => {
    const row = (pid: number, ppid: number, command: string) => ({ pid, ppid, pgid: pid, started: 'Tue Nov 10 08:00:00 2026', command })
    const before = new InMemoryProcessTable({ rows: [row(1, 0, 'launchd'), row(4100, 1, `client --session ${SESSION}`), row(4200, 4100, 'node vitest'), row(4300, 4200, 'node worker'), row(5000, 1, 'other')] })
    const after = new InMemoryProcessTable({ rows: [row(1, 0, 'launchd'), row(4100, 1, `client --session ${SESSION}`), row(4200, 4100, 'node vitest'), row(4301, 4200, 'node worker'), row(5000, 1, 'other')] })

    expect(pulseIn(before)(SESSION)).toBe('4100,4200,4300')
    expect(pulseIn(after)(SESSION)).not.toBe(pulseIn(before)(SESSION))
  })

  it('a session no process names, or a table that cannot be read, has no pulse', () => {
    expect(pulseIn(new InMemoryProcessTable({ rows: [] }))(SESSION)).toBeNull()
    expect(pulseIn(new InMemoryProcessTable({ rows: { unreadable: 'ps refused' } }))(SESSION)).toBeNull()
  })
})
