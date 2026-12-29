/* eslint-disable test/prefer-lowercase-title -- card #3571 asks each title to be the id of its mutation */
import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { RecordedVerdict } from '../../nodes/review/carried-verdict.js'
import type { Lease } from '../../nodes/review/depth-sources.js'
import type { ReviewStart } from '../../nodes/review/reviewer.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events/events.js'
import { carriedVerdict } from '../../nodes/review/carried-verdict.js'
import { FOREIGN_DIVERGENCE, recordForeignDivergences } from '../../nodes/review/divergence-alarm.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { claudeReviewer, missedBeganLine, realReviewStart } from '../../nodes/review/reviewer.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { claudeClient } from '../client/claude-client.js'

const ACTOR = 'worker:review:w'
const TS = '2026-12-30T12:00:00.000Z'
const HEAD = 'c'.repeat(40)
const LEASE: Lease = { taskKey: 'review:now', queue: 'review', cardId: 3571, pr: 1, head: HEAD, leaseGen: 1, actor: ACTOR }
const RENEW_MS = 60_000
const NEVER_BEATS_MS = 600_000
const VERDICT_POLL_MS = 5
const ALARM_KEY = `${BOARD_ALARM}:${FOREIGN_DIVERGENCE}:gone:0`

async function reviewBeginningWith(began: ReviewStart['began']): Promise<{ session: string, errors: unknown[] }> {
  const dir = mkdtempSync(path.join(tmpdir(), 'node-review-3571-'))
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const trees = new ReviewTrees('/repo', dir, { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: HEAD, status: [] }) })
    const start: ReviewStart = { env: {}, gate: { start: async (_, keep) => keep(), release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, verdictPollMs: VERDICT_POLL_MS, began }
    const { session } = await claudeReviewer(claudeClient, trees, start, async ({ sessionId }) => {
      writeFileSync(path.join(dir, `${sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    }, () => {}, NEVER_BEATS_MS)(LEASE, fullReview('a fixed plan'))
    return { session, errors: said.mock.calls.map(([line]) => line) }
  }
  finally {
    said.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
}

function renewalsAskedAt(...times: number[]): string[] {
  const renewals: string[] = []
  let now = 0
  const { keep } = realReviewStart({
    busPath: '/no/bus.db',
    renewMs: RENEW_MS,
    append: () => true,
    renewLease: ts => void renewals.push(ts),
    isStaleLease: () => false,
    children: () => ({ around: async () => 0 }),
  }, {}, new InMemoryProcessTable({}), () => new Date(now))
  for (const at of times) {
    now = at
    keep(LEASE)
  }
  return renewals
}

function alarmsClearedOver(raised: BusEventRow, cleared: BusEventRow[]): unknown[] {
  const appended: unknown[] = []
  recordForeignDivergences({
    append: ({ type, dedupeKey }) => appended.push({ type, dedupeKey }) > 0,
    alarmsKeyed: () => [raised],
    alarmsCleared: () => cleared,
  }, ACTOR, TS, [])
  return appended
}

function alarmRow(id: number, type: string, dedupe_key: string, data: Record<string, string>): BusEventRow {
  return { id, ts: TS, type, actor: ACTOR, card_id: null, pr: null, head: null, dedupe_key, payload: JSON.stringify(data), legacy: false, data }
}

it('Mc14e2498fcc6916da8446b6246f39671b6c371afc2e2519925fd2074e0553f47', async () => {
  const begun: string[] = []
  const { session, errors } = await reviewBeginningWith((_lease, started) => void begun.push(started))
  expect(begun).toEqual([session])
  expect(errors).toEqual([])
})

it('M0e6b8a26e5ca1ed1d50800615614c786c86387302562f54d73299028d4c47192', async () => {
  const refusal = new Error('the bus is locked')
  const { session, errors } = await reviewBeginningWith(() => {
    throw refusal
  })
  expect(errors).toEqual([missedBeganLine(session, refusal)])
})

it('M5220dd9fe7aa6671a7fe072525c2df7b2acdb2fb6b080f83ae037e372369bf53', () => {
  expect(renewalsAskedAt(RENEW_MS)).toEqual([new Date(RENEW_MS).toISOString()])
})

it('M701d09aabcf0fd321c58abedbdd8cbff6b4ea0b320ffe2b5bd87c70f5a8a8f71', () => {
  const start = Date.parse(TS)
  expect(renewalsAskedAt(start, start + 1)).toEqual([TS])
})

it('M72627f93ba8e2338ff95855d18ce630f6254e47201edfd6d1bc8864344ffa573', () => {
  const earlier: RecordedVerdict = { head: HEAD, verdict: 'changes', findings: ['first', 'second'], cardBody: null, rulesVersion: 1 }
  const carriedOver = (findings: string[]): unknown => carriedVerdict(earlier, { head: HEAD, cardBody: null, rulesVersion: 1, readings: [findings] }, () => 'diff')
  expect(carriedOver(['second', 'first'])).toEqual({ head: HEAD, verdict: 'changes', findings: ['first', 'second'] })
  expect(carriedOver(['first'])).toBeNull()
})

it('Mc9e3018c6a7f56424247c9d4540b2b4e02d8f4a4c1b97fd37c356e46613d48e9', () => {
  const raised = alarmRow(1, BOARD_ALARM, ALARM_KEY, { digest: 'gone' })
  const cleared = alarmRow(2, BOARD_ALARM_CLEARED, `${BOARD_ALARM_CLEARED}:${ALARM_KEY}`, { digest: 'gone', alarm: ALARM_KEY })
  expect(alarmsClearedOver(raised, [])).toEqual([{ type: BOARD_ALARM_CLEARED, dedupeKey: `${BOARD_ALARM_CLEARED}:${ALARM_KEY}` }])
  expect(alarmsClearedOver(raised, [cleared])).toEqual([])
})
