import type { VerdictRecords } from '../../core/pr/pull-request-records.js'
import type { ReviewRepository } from '../../core/repositories/review-repository.js'
import type { Lease } from '../../nodes/review/depth-sources.js'
import type { ExecutorParts } from '../../nodes/review/review-executor.js'
import type { Reviewer } from '../../nodes/review/reviewer.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, POLICY_DENIED, REVIEW_RECORDED, SCOPE_WIDENED } from '../../core/events/events.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { REVIEW_CEILING, ReviewFailed } from '../../nodes/review/reviewer.js'
import { FakeGitHub, sha } from '../bus/github-fake.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/review')
const NOW = new Date('2026-12-25T10:00:00.000Z')
const TS = NOW.toISOString()
const CARD = 1077
const PR = 977
const HEAD = sha('b')
const ADMISSION = 5
const CARD_TEXT = 'the admitted text of the card'
const OUTSIDE = 'scripts/core/queue.ts'
const LEASE: Lease = { taskKey: `review:${CARD}:${PR}:${HEAD}`, queue: 'review', cardId: CARD, pr: PR, head: HEAD, leaseGen: 2, actor: 'worker:review:w' }
const READS_THE_ENVIRONMENT = /\bprocess\s*(?:\.\s*env\b|\[\s*['"]env['"])|\{[^}]*\benv\b[^}]*\}\s*(?:=\s*process\b|from\s*['"](?:node:)?process['"])/

class StaleLease extends Error {}

function filesOfTheNode(): string[] {
  return readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
}

function textOf(file: string): string {
  return readFileSync(path.join(NODE_DIR, file), 'utf8')
}

function reviewsInMemory() {
  const writes = {
    append: vi.fn<ReviewRepository['append']>(() => true),
    completeTask: vi.fn<ReviewRepository['completeTask']>(),
    delayTask: vi.fn<ReviewRepository['delayTask']>(),
    failTask: vi.fn<ReviewRepository['failTask']>(() => 'queued'),
    releaseTask: vi.fn<ReviewRepository['releaseTask']>(),
    supersedeLease: vi.fn<ReviewRepository['supersedeLease']>(() => 'superseded'),
    openOwnerWait: vi.fn<ReviewRepository['openOwnerWait']>(() => 'Q1'),
  }
  const reviews: ReviewRepository = {
    ...writes,
    treeLeft: 'tree-left',
    reviewRounds: 3,
    appendCardEvent: () => true,
    inTransaction: work => work(),
    inputOfKey: () => ({ prBody: 'pr-body', cardBody: 'card-body' }),
    verdictsOn: () => [],
    roundsOf: () => [],
    changesRoundsOf: () => 0,
    bodiesOwnerAmendedFor: () => new Set(),
    roundExtendedOn: () => false,
    decisionsShardActive: () => false,
    decisionsInForceAt: () => [],
    bodyOf: cardId => cardId === CARD ? CARD_TEXT : null,
    bodyOfKey: (_lease, held) => held,
    latestAdmissionWithBody: cardId => cardId === CARD ? ADMISSION : null,
    widenedOnTheLatestAdmission: () => [],
    witnessGreenOnHead: () => false,
    unstartedCardsFiledBy: () => [],
    alarmsKeyed: () => [],
    alarmsCleared: () => [],
    sessionsUnderLiveLeases: () => new Set(),
    isStaleLease: error => error instanceof StaleLease,
  }
  return { reviews, writes }
}

function executorOver(reviewer: Reviewer, parts: Partial<ExecutorParts> = {}) {
  const { reviews, writes } = reviewsInMemory()
  const gitHub = new FakeGitHub()
  gitHub.open({ number: PR, head: HEAD })
  const verdicts: VerdictRecords<Lease['queue']> = { assertHeld: () => {}, authorSessions: () => new Set() }
  const executor = new ReviewExecutor({ reviews, verdicts, gitHub: gitHub.client, publish: gitHub.publish, reviewer, plan: () => fullReview('a fixed plan'), clock: () => NOW, silentMs: 1000, say: () => {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), requiredCheck: () => 'required', reach: () => ({ added: [], files: () => [], read: () => null }), ...parts })
  return { executor, writes, gitHub }
}

describe('the review node is given a repository', () => {
  it('no file of the review node imports node:sqlite', () => {
    const files = filesOfTheNode()
    expect(files).toEqual(expect.arrayContaining(['bus-tail-intake.ts', 'depth-sources.ts', 'divergence-alarm.ts', 'review-executor.ts', 'review-root.ts', 'review-worker.ts', 'reviewer.ts']))
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(textOf(file)))).toEqual([])
  })

  it('only the root of the review node reads the environment', () => {
    expect(filesOfTheNode().filter(file => READS_THE_ENVIRONMENT.test(textOf(file)))).toEqual(['review-root.ts'])
  })

  it('the review executor works over a repository that has no database behind it', async () => {
    const reviewer = vi.fn<Reviewer>(async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' }))
    const { executor, writes, gitHub } = executorOver(reviewer, { plan: () => ({ ...fullReview('a fixed plan'), outside: { markable: [], held: [OUTSIDE], reserved: [] } }) })

    expect(await executor.review(LEASE)).toMatchObject({ kind: 'recorded', taskKey: LEASE.taskKey, verdict: 'pass' })
    expect(reviewer).toHaveBeenCalledExactlyOnceWith(LEASE, expect.objectContaining({ why: 'a fixed plan' }), CARD_TEXT, [])
    expect(gitHub.published).toEqual([expect.objectContaining({ commit: HEAD, state: 'success' })])
    expect(writes.completeTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [
      expect.objectContaining({ type: REVIEW_RECORDED, cardId: CARD, dedupeKey: `${REVIEW_RECORDED}:${LEASE.taskKey}:2` }),
      expect.objectContaining({ type: SCOPE_WIDENED, cardId: CARD, payload: expect.objectContaining({ paths: [OUTSIDE], admission: ADMISSION }) }),
    ])
    expect(writes.failTask).not.toHaveBeenCalled()
  })

  it('a review past its ceiling withdraws the task and hands its alarm over with the failure', async () => {
    const { executor, writes } = executorOver(async () => {
      throw new ReviewFailed('past the ceiling', { path: '/tree', release: () => null }, true)
    })

    expect(await executor.review(LEASE)).toMatchObject({ kind: 'denied', denial: { reason: REVIEW_CEILING }, next: 'queued' })
    expect(writes.failTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, { reason: REVIEW_CEILING, withdraw: true }, 1000, [expect.objectContaining({ type: POLICY_DENIED }), expect.objectContaining({ type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${REVIEW_CEILING}:${LEASE.taskKey}` })])
  })

  it('a lease the repository calls stale is fenced, and any other error is thrown on', async () => {
    const passing: Reviewer = async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' })
    const stale = executorOver(passing)
    stale.writes.completeTask.mockImplementation(() => {
      throw new StaleLease('taken')
    })
    expect(await stale.executor.review(LEASE)).toEqual({ kind: 'fenced', taskKey: LEASE.taskKey })

    const broken = executorOver(passing)
    broken.writes.completeTask.mockImplementation(() => {
      throw new Error('the disk is full')
    })
    await expect(broken.executor.review(LEASE)).rejects.toThrow('the disk is full')
  })
})
