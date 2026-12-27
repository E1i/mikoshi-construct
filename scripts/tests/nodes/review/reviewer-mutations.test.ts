/* eslint-disable test/prefer-lowercase-title */
import type { ReviewStartRecords } from '../../../core/repositories/review-repository.js'
import type { Lease } from '../../../nodes/review/depth-sources.js'
import type { ReviewStart } from '../../../nodes/review/reviewer.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { ReviewTrees } from '../../../nodes/review/review-trees.js'
import { claudeReviewer, realReviewStart } from '../../../nodes/review/reviewer.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { claudeClient } from '../../client/claude-client.js'

const RENEW_MS = 60_000
const START = Date.parse('2026-12-26T10:00:00.000Z')
const HEAD = 'a'.repeat(40)
const lease: Lease = { taskKey: `review:9600:960:${HEAD}`, queue: 'review', cardId: 9600, pr: 960, head: HEAD, leaseGen: 1, actor: 'worker:review:w' }

class StaleLease extends Error {}

function heldLease(renewal: () => void = () => {}): { keepAt: (at: number) => boolean, renewals: string[] } {
  const renewals: string[] = []
  const records: ReviewStartRecords = {
    busPath: '/no/bus.db',
    renewMs: RENEW_MS,
    append: () => true,
    renewLease: (ts) => {
      renewal()
      renewals.push(ts)
    },
    isStaleLease: error => error instanceof StaleLease,
    children: () => ({ around: async () => 0 }),
  }
  const { keep } = realReviewStart(records, {}, new InMemoryProcessTable({}), () => new Date())
  return {
    renewals,
    keepAt: (at) => {
      vi.setSystemTime(at)
      return keep(lease)
    },
  }
}

function isoOf(...times: number[]): string[] {
  return times.map(at => new Date(at).toISOString())
}

describe('a waiting review renews its lease once a period', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: START })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('M1 a lease asked about twice at one instant is renewed once', () => {
    const { keepAt, renewals } = heldLease()

    expect([keepAt(START), keepAt(START)]).toEqual([true, true])
    expect(renewals).toEqual(isoOf(START))
  })

  it('M2 a lease is renewed again exactly one period after its last renewal', () => {
    const { keepAt, renewals } = heldLease()

    keepAt(START)
    keepAt(START + RENEW_MS)

    expect(renewals).toEqual(isoOf(START, START + RENEW_MS))
  })

  it('M3 the period is counted from the last renewal, not from the first one', () => {
    const { keepAt, renewals } = heldLease()

    keepAt(START)
    keepAt(START + RENEW_MS)
    keepAt(START + 2 * RENEW_MS - 1)

    expect(renewals).toEqual(isoOf(START, START + RENEW_MS))
  })

  it('M4 a lease is not renewed one millisecond before its period ends', () => {
    const { keepAt, renewals } = heldLease()

    keepAt(START)

    expect(keepAt(START + RENEW_MS - 1)).toBe(true)
    expect(renewals).toEqual(isoOf(START))
  })

  it('M5 a lease never renewed before is renewed at the first ask', () => {
    const { keepAt, renewals } = heldLease()

    keepAt(START)

    expect(renewals).toEqual(isoOf(START))
  })

  it('M6 a lease with no renewal counts its period from the zero of the clock', () => {
    const { keepAt, renewals } = heldLease()

    keepAt(RENEW_MS)

    expect(renewals).toEqual(isoOf(RENEW_MS))
  })

  it('M7 each renewal carries the time of the ask that made it', () => {
    const { keepAt, renewals } = heldLease()
    const late = START + 3 * RENEW_MS + 17

    expect([keepAt(START), keepAt(late)]).toEqual([true, true])
    expect(renewals).toEqual(isoOf(START, late))
  })

  it('M8 a renewal refused as stale tells the caller the lease is lost', () => {
    const { keepAt } = heldLease(() => {
      throw new StaleLease('taken by another worker')
    })

    expect(keepAt(START)).toBe(false)
  })

  it('M9 a renewal that fails for another reason reaches the caller as that error', () => {
    const { keepAt } = heldLease(() => {
      throw new Error('the disk is full')
    })

    expect(() => keepAt(START)).toThrow('the disk is full')
  })
})

describe('the session of a review is given the body of its pull request', () => {
  const start: ReviewStart = { env: {}, gate: { start: async (_, keep) => keep(), release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, verdictPollMs: 5 }
  let dir = ''

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'reviewer-mutations-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  async function promptOf(pr: number | null): Promise<string> {
    let prompt = ''
    const trees = new ReviewTrees('/repo', dir, { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: HEAD, status: [] }) })
    const reviewer = claudeReviewer(claudeClient, trees, start, async (params) => {
      prompt = params.prompt
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    }, () => {}, RENEW_MS, asked => `the body of ${asked}`)
    await reviewer({ ...lease, pr }, fullReview('a fixed plan'))
    return prompt
  }

  it('M10 a review with no pull request is given no pull request body', async () => {
    expect(await promptOf(960)).toContain('<pull-request>\nthe body of 960\n</pull-request>')
    expect(await promptOf(null)).not.toContain('<pull-request>')
  })
})
