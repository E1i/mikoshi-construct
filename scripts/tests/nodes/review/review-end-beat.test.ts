import type { Lease } from '../../../core/lease.js'
import type { QueuedTask } from '../../../core/queue.js'
import type { ReviewStart, TreeTools } from '../../../nodes/review/reviewer.js'
import type { SpawnSessionParams } from '../../../ports/session.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openBus } from '../../../core/db.js'
import { SESSION_HEARTBEAT } from '../../../core/events.js'
import { leaseQueued } from '../../../core/lease.js'
import { keyOf, queueTask } from '../../../core/queue.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { claudeReviewer, osDescendants, realReviewStart, recordReviewSessionEnded, REVIEW_BEAT_MS, reviewSessionGauges, ReviewTrees } from '../../../nodes/review/reviewer.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { GAUGES_UNREAD } from '../../../window/eddies-measure.js'
import { claudeClient } from '../../client/claude-client.js'

const LEASED_AT = '2026-12-08T08:00:00.000Z'
const REVIEW: QueuedTask = { queue: 'review', cardId: 2851, pr: 2400, head: '5'.repeat(40) }
const REPLY_MODEL = 'claude-opus-5-5'
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  roots.push(root)
  return root
}

function replyLine(requestId: string): string {
  return JSON.stringify({ type: 'assistant', requestId, message: { role: 'assistant', model: REPLY_MODEL, usage: { input_tokens: 2_000, cache_creation_input_tokens: 30_000, cache_read_input_tokens: 0 } } })
}

interface Bench {
  busPath: string
  lease: Lease
  reviewer: (exit: number) => ReturnType<ReturnType<typeof claudeReviewer>>
}

function bench(): Bench {
  const root = scratch('review-end-beat-')
  const home = scratch('review-end-beat-home-')
  vi.stubEnv('HOME', home)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  queueTask(db, LEASED_AT, REVIEW)
  const lease = leaseQueued(db, LEASED_AT, keyOf(REVIEW), 'worker:review:worker-1')!
  db.close()
  const dir = path.join(root, 'trees')
  const tools: TreeTools = { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: lease.head!, status: [] }) }
  const start: ReviewStart = { ...realReviewStart(busPath, claudeClient), gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, descendants: osDescendants(new InMemoryProcessTable({})), verdictPollMs: 10 }
  const reviewer = (exit: number): ReturnType<ReturnType<typeof claudeReviewer>> => {
    const spawn = async (params: SpawnSessionParams): Promise<number> => {
      const transcript = path.join(home, '.claude', 'projects', '-repo', `${params.sessionId}.jsonl`)
      mkdirSync(path.dirname(transcript), { recursive: true })
      writeFileSync(transcript, `${replyLine('r1')}\n`)
      if (exit === 0)
        writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return exit
    }
    return claudeReviewer(claudeClient, new ReviewTrees('/repo', dir, tools), spawn, () => {}, REVIEW_BEAT_MS, () => null, start)(lease, fullReview('plan'))
  }
  return { busPath, lease, reviewer }
}

function beatsOf(busPath: string): Record<string, unknown>[] {
  const db = openBus(busPath)
  try {
    return (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(SESSION_HEARTBEAT) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
  }
  finally {
    db.close()
  }
}

describe('a review session closes with a heartbeat that reads its gauges', () => {
  it('a review that ends before its first tick leaves one heartbeat with read gauges', async () => {
    const { busPath, lease, reviewer } = bench()

    const review = await reviewer(0)

    const beats = beatsOf(busPath)
    expect(beats).toHaveLength(2)
    expect(beats[0]).toMatchObject({ session: review.session, model: GAUGES_UNREAD, spent: GAUGES_UNREAD })
    const gauges = reviewSessionGauges(claudeClient, process.cwd(), review.session)
    expect(gauges.model).toBe(REPLY_MODEL)
    expect(beats[1]).toEqual({ step: 'review', session: review.session, task_key: lease.taskKey, lease_gen: lease.leaseGen, model: REPLY_MODEL, spent: gauges.spent })
    expect(beats[1]!.spent).toBeGreaterThan(0)
  })

  it('a review session that exits with no verdict still leaves its closing heartbeat', async () => {
    const { busPath, reviewer } = bench()

    await expect(reviewer(1)).rejects.toThrow('exited 1')

    const beats = beatsOf(busPath)
    expect(beats).toHaveLength(2)
    expect(beats[1]).toMatchObject({ model: REPLY_MODEL })
  })

  it('the closing heartbeat is written once per lease', async () => {
    const { busPath, lease, reviewer } = bench()
    const review = await reviewer(0)

    const db = openBus(busPath)
    try {
      expect(recordReviewSessionEnded(db, LEASED_AT, lease, review.session, { model: REPLY_MODEL, spent: 1 })).toBe(false)
      expect(recordReviewSessionEnded(db, LEASED_AT, lease, 'another-session', { model: REPLY_MODEL, spent: 1 })).toBe(false)
    }
    finally {
      db.close()
    }
    expect(beatsOf(busPath)).toHaveLength(2)
  })
})
