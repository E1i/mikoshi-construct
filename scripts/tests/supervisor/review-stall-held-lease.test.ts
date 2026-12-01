import type { DatabaseSync } from 'node:sqlite'
import type { Lease } from '../../core/lease.js'
import type { QueuedTask } from '../../core/queue.js'
import type { SessionLife } from '../../supervisor/recorded-worker.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, REVIEW_RECORDED, SESSION_HEARTBEAT, SESSION_STALLED } from '../../core/events.js'
import { leaseQueued } from '../../core/lease.js'
import { keyOf, queueTask } from '../../core/queue.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { cardTransitions } from '../../supervisor/composition.js'
import { NO_PROGRESS_LINES, StalledSessions, UNMEASURED_REVIEW_ROUND_MS } from '../../supervisor/stalled-sessions.js'

const UNREAD_TREES = new InMemoryProcessTable({ cwds: { kind: 'unreadable', why: 'this test reads no card tree' } })
const LEASED_AT = Date.parse('2026-12-01T08:00:00.000Z')
const MINUTE_MS = 60_000
const REVIEWER = 'review-session-of-a-held-lease'
const REVIEW: QueuedTask = { queue: 'review', cardId: 2452, pr: 2452, head: 'd'.repeat(40) }
const MEASURED_REVIEWS = [2401, 2402, 2403] as const
const ROUND_MINUTES = 15
const reviewLine = NO_PROGRESS_LINES.review / MINUTE_MS
const unmeasuredRound = UNMEASURED_REVIEW_ROUND_MS / MINUTE_MS
const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function at(minutes: number): Date {
  return new Date(LEASED_AT + minutes * MINUTE_MS)
}

function admitted(db: DatabaseSync, card: number): void {
  const text = `card: #${card} reviewed [implement/construct/S/cheap/auto] · depends — · blocks —\n\nA reviewed card.\n`
  appendEvent(db, { ts: at(-60).toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:reviewed-${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `reviewed-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function busWithReview(measured: boolean): { db: DatabaseSync, lease: Lease } {
  const root = mkdtempSync(path.join(tmpdir(), 'review-stall-held-lease-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  opened.push(db)
  admitted(db, REVIEW.cardId)
  if (measured) {
    for (const card of MEASURED_REVIEWS) {
      admitted(db, card)
      appendEvent(db, { ts: at(-30).toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:worker-1', cardId: card, pr: card, head: 'a'.repeat(40), dedupeKey: `${REVIEW_RECORDED}:measured-${card}`, payload: { verdict: 'pass', review_ms: ROUND_MINUTES * MINUTE_MS }, legacy: false })
    }
  }
  queueTask(db, at(0).toISOString(), REVIEW)
  const lease = leaseQueued(db, at(0).toISOString(), keyOf(REVIEW), 'worker:review:worker-1')!
  appendEvent(db, { ts: at(1).toISOString(), type: SESSION_HEARTBEAT, actor: 'worker:review:worker-1', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_HEARTBEAT}:${lease.taskKey}:${lease.leaseGen}:1`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, session: REVIEWER, context: 4000 }, legacy: false })
  return { db, lease }
}

function watching(db: DatabaseSync, life: SessionLife): (minutes: number) => string[] {
  let now = at(0)
  const watch = new StalledSessions(db, () => now, { cards: cardTransitions(), trees: UNREAD_TREES, lifeOf: () => life, stop: () => {}, spendOf: () => null, pulseOf: () => null })
  return (minutes) => {
    now = at(minutes)
    return watch.step().filter(line => line.includes(SESSION_STALLED))
  }
}

function stalls(db: DatabaseSync): string[] {
  return (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(SESSION_STALLED) as { payload: string }[]).map(row => String((JSON.parse(row.payload) as Record<string, unknown>).reason))
}

function stateOf(db: DatabaseSync, lease: Lease): string {
  return (db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(lease.taskKey) as { state: string }).state
}

describe('a held review lease and its round time', () => {
  it('a held review lease within its round time does not stall', () => {
    const { db, lease } = busWithReview(true)
    const sweepAt = watching(db, 'dead')

    expect(sweepAt(reviewLine + 2)).toEqual([])
    expect(sweepAt(ROUND_MINUTES)).toEqual([])
    expect(stalls(db)).toEqual([])
    expect(stateOf(db, lease)).toBe('leased')
  })

  it('a held review lease past its round time with no live process stalls as before', () => {
    const { db, lease } = busWithReview(true)
    const sweepAt = watching(db, 'dead')

    expect(sweepAt(reviewLine + 2)).toEqual([])
    expect(sweepAt(ROUND_MINUTES + 2)).toEqual([expect.stringContaining(`no live process names its session ${REVIEWER}`)])
    expect(stalls(db)).toEqual([expect.stringContaining('past its round time')])
    expect(stateOf(db, lease)).toBe('leased')
  })

  it('a review with no measured round time waits for the unmeasured round time before it stalls', () => {
    const { db } = busWithReview(false)
    const sweepAt = watching(db, 'dead')

    expect(sweepAt(reviewLine + 2)).toEqual([])
    expect(sweepAt(unmeasuredRound)).toEqual([])
    expect(sweepAt(unmeasuredRound + 2)).toEqual([expect.stringContaining('no live process names its session')])
  })

  it('a review whose process table cannot be read waits for its round time as well', () => {
    const { db } = busWithReview(true)
    const sweepAt = watching(db, 'unknown')

    expect(sweepAt(reviewLine + 2)).toEqual([])
    expect(sweepAt(ROUND_MINUTES + 2)).toEqual([expect.stringContaining('the process table could not be read')])
  })
})
