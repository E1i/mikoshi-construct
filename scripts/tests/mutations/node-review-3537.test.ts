/* eslint-disable test/prefer-lowercase-title -- card #3537 asks each title to be the id of its mutation */
import type { BusEventDraft, BusEventRow } from '../../core/ports/bus-contract.js'
import type { ReviewKeyInput, ReviewRepository } from '../../core/repositories/review-repository.js'
import type { CardDiffSource } from '../../nodes/review/carried-verdict.js'
import type { Lease } from '../../nodes/review/depth-sources.js'
import type { Review } from '../../nodes/review/reviewer.js'
import { afterEach, expect, it, vi } from 'vitest'
import { BOARD_ALARM, REVIEW_RECORDED } from '../../core/events/events.js'
import { recordForeignDivergences } from '../../nodes/review/divergence-alarm.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { AMEND_KEEPS_CHANGES, earlierChangesRounds, earlierVerdict, recordLeftovers, REVIEW_RULES_VERSION, ReviewExecutor, SPAWNS_NO_SESSION } from '../../nodes/review/review-executor.js'
import { FakeGitHub, sha } from '../bus/github-fake.js'

const ACTOR = 'worker:review:w'
const TS = '2026-12-29T12:00:00.000Z'
const PR = 3537
const EARLIER_HEAD = sha('a')
const HEAD = sha('b')
const LEASE: Lease = { taskKey: 'review:now', queue: 'review', cardId: 1, pr: PR, head: HEAD, leaseGen: 1, actor: ACTOR }
const RULES_VERSION_ON_THE_BUS = 5
const REVIEW_ROUNDS = 3
const BODIES: ReviewKeyInput = { prBody: 'the body of the pull request', cardBody: 'the card' }
const ASKED = 'the parser drops the second row'
const FRESH = 'an empty list throws'
const UNREADABLE = 'unknown revision'

interface PastVerdict {
  task: string
  head: string | null
  verdict: 'pass' | 'changes'
  findings?: string[]
  cardBody?: string
}

type Outcome = Pick<Review, 'verdict' | 'findings'>

const PASS: Outcome = { verdict: 'pass', findings: [] }
const CHANGES: Outcome = { verdict: 'changes', findings: [FRESH] }

afterEach(() => {
  vi.restoreAllMocks()
})

function rowOf({ task, head, verdict, findings = [], cardBody = BODIES.cardBody! }: PastVerdict, index: number): BusEventRow {
  const data = { head, verdict, findings, card_body: cardBody }
  return { id: index + 1, ts: TS, type: REVIEW_RECORDED, actor: ACTOR, card_id: LEASE.cardId, pr: PR, head, dedupe_key: `${REVIEW_RECORDED}:${task}:1`, payload: JSON.stringify(data), legacy: false, data } as BusEventRow
}

function verdictsAmong(past: PastVerdict[]): Pick<ReviewRepository, 'verdictsOn'> {
  const rows = past.map(rowOf)
  return {
    verdictsOn: (_pr, { head, newestFirst = false } = {}) => {
      const found = rows.filter(row => head === undefined || row.head === head)
      return newestFirst ? found.reverse() : found
    },
  }
}

async function recordedAfter(past: PastVerdict[], outcome: Outcome, cardDiff: CardDiffSource = () => 'one card diff'): Promise<Record<string, unknown>> {
  const completed: BusEventDraft[] = []
  const reviews: Partial<ReviewRepository> = {
    ...verdictsAmong(past),
    reviewRounds: REVIEW_ROUNDS,
    inputOfKey: () => BODIES,
    bodyOf: () => null,
    latestAdmissionWithBody: () => null,
    changesRoundsOf: () => 0,
    isStaleLease: () => false,
    completeTask: (_ts, _lease, drafts) => {
      completed.push(...drafts)
    },
  }
  const gitHub = new FakeGitHub()
  gitHub.open({ number: PR, head: HEAD })
  const executor = new ReviewExecutor({
    reviews: reviews as ReviewRepository,
    verdicts: { assertHeld: () => {}, authorSessions: () => new Set() },
    gitHub: gitHub.client,
    publish: gitHub.publish,
    reviewer: async () => ({ ...outcome, session: 'reviewer-1' }),
    plan: () => fullReview('a fixed plan'),
    clock: () => new Date(TS),
    silentMs: 1,
    say: () => {},
    isolation: SPAWNS_NO_SESSION,
    requiredCheck: () => 'required',
    dripSources: { changed: () => [], files: () => [] },
    cardDiff,
    reach: () => ({ added: [], files: () => [], read: () => null }),
  })
  expect(await executor.review(LEASE)).toMatchObject({ kind: 'recorded' })
  return completed.find(draft => draft.type === REVIEW_RECORDED)!.payload as Record<string, unknown>
}

async function linesWhenTheDiffThrows(thrown: unknown): Promise<unknown[]> {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  await recordedAfter([{ task: 'review:earlier', head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED] }], CHANGES, () => {
    throw thrown
  })
  return error.mock.calls.map(([line]) => line)
}

const UNCOMPARED_LINE = expect.stringMatching(new RegExp(`PR #${PR}: the card diff at ${EARLIER_HEAD} and ${HEAD} could not be compared, so this round counts: ${UNREADABLE}$`))

it('Mcc33186948688396549fcc463876bbeec9c7122db73acfafa2d6e80fbbbbc66c', () => {
  const appended: BusEventDraft[] = []
  recordForeignDivergences({ append: draft => appended.push(draft) > 0, alarmsKeyed: () => [], alarmsCleared: () => [] }, ACTOR, TS, ['replay byte-diff: decisions D-1: replay only'])
  expect(appended.map(({ type, legacy }) => ({ type, legacy }))).toEqual([{ type: BOARD_ALARM, legacy: false }])
})

it('M17d0b00ef44121b304bfad0348a14e8ce7da03b7b02f3d14c4b385ecef66b4c4', () => {
  expect(REVIEW_RULES_VERSION).toBe(RULES_VERSION_ON_THE_BUS)
})

it('Ma1013756eefd385e572fd10c179ac2c2762a94886c04d363fd84ccf165102ec0', () => {
  const reviews = verdictsAmong([{ task: 'review:earlier', head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED] }])
  expect(earlierChangesRounds(reviews, LEASE)).toHaveLength(1)
  expect(earlierChangesRounds(reviews, { ...LEASE, pr: null })).toEqual([])
})

it('M97a7063ca7247237bb83ca7964859dcb9d93469d96350078f5f2d440c89bd005', () => {
  const reviews = verdictsAmong([
    { task: 'review:oldest', head: sha('c'), verdict: 'pass' },
    { task: 'review:newest', head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED] },
  ])
  expect(earlierVerdict(reviews, LEASE)).toEqual({ head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED] })
})

it('Mc78d5546fb419d8e0a6d2c785e6704733010c0fbf20b8fd3aa7d0b40dedd1e9d', () => {
  const appended: BusEventDraft[] = []
  recordLeftovers({ treeLeft: 'tree-left', append: draft => appended.push(draft) > 0 }, ACTOR, TS, [{ path: '/trees/left', left: 'the tree is locked' }])
  expect(appended.map(({ type, legacy }) => ({ type, legacy }))).toEqual([{ type: BOARD_ALARM, legacy: false }])
})

it('M089051520ac59d65dd635ce4b153532259345aa97577cf8e90db8c7e50fd7ba2', async () => {
  expect(await recordedAfter([{ task: 'review:amended', head: HEAD, verdict: 'changes', findings: [ASKED] }], PASS)).toMatchObject({ verdict: 'changes', findings: [AMEND_KEEPS_CHANGES] })
})

it('M6f4c8dd51754d0ac5495c7c29cffc7d67b2ebea55ccb7812f8fa394ddb6479e7', async () => {
  expect(await recordedAfter([{ task: 'review:amended', head: HEAD, verdict: 'pass' }], PASS)).toMatchObject({ verdict: 'pass', findings: [] })
})

it('M1189780b14f8834c0cce22eb1611babde55eab994a47db10f7646f40cc580413', async () => {
  expect(await recordedAfter([{ task: 'review:amended', head: HEAD, verdict: 'changes', findings: [ASKED] }], CHANGES)).toMatchObject({ verdict: 'changes', findings: [FRESH] })
})

it('M74e6ed3407eb009e73056047e868ea64109b7da26803c3589c9db5aa85aecafb', async () => {
  expect(await recordedAfter([{ task: 'review:amended', head: HEAD, verdict: 'changes', findings: [ASKED] }], PASS)).toMatchObject({ verdict: 'changes' })
})

it('M9184c7300a3d5353aedfd23a3c572aa2bac0368a62ec4621532a3182f8e57aaa', async () => {
  expect(await recordedAfter([{ task: 'review:headless', head: null, verdict: 'changes', findings: [ASKED] }], CHANGES)).toMatchObject({ verdict: 'changes', findings: [FRESH] })
})

it('M16d9d962fc32d8a7ec8596c2d6abd85f2185c04c49ba0f70d4f1820f7880632e', async () => {
  expect(await linesWhenTheDiffThrows(new Error(UNREADABLE))).toEqual([UNCOMPARED_LINE])
})

it('M3bc5dac31f83a816f15046ea435de887b5c4f711d412f0860eaf3d5d0163aa95', async () => {
  expect(await linesWhenTheDiffThrows(new Error(UNREADABLE))).toHaveLength(1)
})

it('Mebd1207e83ccbabc59ffdb4f1753272f94471969e2a48112b6a92b2c6c7e8363', async () => {
  expect(await linesWhenTheDiffThrows(UNREADABLE)).toEqual([UNCOMPARED_LINE])
})

it('M170837ad0c3ab0d7d5a4096fc142075ea32a8a0c3b85c8ae3433a2324399e544', async () => {
  const underAnotherCard: PastVerdict = { task: 'review:earlier', head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED], cardBody: 'the card before its amend' }
  expect(await recordedAfter([underAnotherCard], CHANGES)).toMatchObject({ findings: [FRESH], merge_only_since: EARLIER_HEAD })
})

it('M41514f9c991ff0eb1b4c98679260d9cbc5b19d833119e4f6f4c8370829b9edc9', async () => {
  const past: PastVerdict[] = [
    { task: 'review:earlier', head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED] },
    { task: 'review:on-this-head', head: HEAD, verdict: 'changes', findings: [ASKED] },
  ]
  expect(await recordedAfter(past, CHANGES)).toMatchObject({ findings: [FRESH], merge_only_since: EARLIER_HEAD })
})
