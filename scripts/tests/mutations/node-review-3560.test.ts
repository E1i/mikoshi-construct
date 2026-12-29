/* eslint-disable test/prefer-lowercase-title -- card #3560 asks each title to be the id of its mutation */
import type { BusEventDraft, BusEventRow } from '../../core/ports/bus-contract.js'
import type { ReviewKeyInput, ReviewRepository } from '../../core/repositories/review-repository.js'
import type { CardDiffSource } from '../../nodes/review/carried-verdict.js'
import type { Lease } from '../../nodes/review/depth-sources.js'
import type { Review } from '../../nodes/review/reviewer.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { ARTIFACT_REMOVED, BOARD_ALARM, REVIEW_RECORDED } from '../../core/events/events.js'
import { RULES_VERSION_KEY } from '../../nodes/review/carried-verdict.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { AMEND_KEEPS_CHANGES, REVIEW_RULES_VERSION, ReviewExecutor, SPAWNS_NO_SESSION } from '../../nodes/review/review-executor.js'
import { cardBody, FakeGitHub, sha } from '../bus/github-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const REVIEW_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/review/review-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const ACTOR = 'worker:review:w'
const ROOT_ACTOR = 'worker:review:mutations'
const TS = '2026-12-29T12:00:00.000Z'
const PR = 3560
const OTHER_PR = 3561
const EARLIER_HEAD = sha('a')
const HEAD = sha('b')
const LEASE: Lease = { taskKey: 'review:now', queue: 'review', cardId: 1, pr: PR, head: HEAD, leaseGen: 1, actor: ACTOR }
const REVIEW_ROUNDS = 3
const BODIES: ReviewKeyInput = { prBody: 'the body of the pull request', cardBody: 'the card' }
const ASKED = 'the parser drops the second row'
const ASKED_IN_OTHER_WORDS = 'the parser still drops the second row'
const FRESH = 'an empty list throws'
const SURVIVOR = 'flipping the comparison survives the suite'
const CARD_TEXT = 'the text of the card'
const EXECUTOR_WAS_REACHED = 'the executor was reached'
const LEFT_TREE = '/reviews/killed'

interface PastVerdict {
  task: string
  head: string
  verdict: 'pass' | 'changes'
  findings: string[]
  cardBody?: string
}

type Outcome = Pick<Review, 'verdict' | 'findings' | 'survivingMutations'>

interface Round {
  past?: PastVerdict[]
  outcome: Outcome
  roundsBefore?: number
  cardDiff?: CardDiffSource
}

const PASS: Outcome = { verdict: 'pass', findings: [] }
const CHANGES: Outcome = { verdict: 'changes', findings: [FRESH] }
const ASKED_EARLIER: PastVerdict = { task: 'review:earlier', head: EARLIER_HEAD, verdict: 'changes', findings: [ASKED] }

function rowOf({ task, head, verdict, findings, cardBody = BODIES.cardBody! }: PastVerdict, index: number): BusEventRow {
  const data = { head, verdict, findings, card_body: cardBody, [RULES_VERSION_KEY]: REVIEW_RULES_VERSION }
  return { id: index + 1, ts: TS, type: REVIEW_RECORDED, actor: ACTOR, card_id: LEASE.cardId, pr: PR, head, dedupe_key: `${REVIEW_RECORDED}:${task}:1`, payload: JSON.stringify(data), legacy: false, data } as BusEventRow
}

async function completedBy({ past = [], outcome, roundsBefore = 0, cardDiff = () => 'one card diff' }: Round): Promise<BusEventDraft[]> {
  const completed: BusEventDraft[] = []
  const rows = past.map(rowOf)
  const reviews: Partial<ReviewRepository> = {
    verdictsOn: (_pr, { head, newestFirst = false } = {}) => {
      const found = rows.filter(row => head === undefined || row.head === head)
      return newestFirst ? found.reverse() : found
    },
    reviewRounds: REVIEW_ROUNDS,
    inputOfKey: () => BODIES,
    bodyOf: () => null,
    latestAdmissionWithBody: () => null,
    changesRoundsOf: () => roundsBefore,
    roundsOf: () => [],
    bodiesOwnerAmendedFor: () => new Set(),
    decisionsShardActive: () => false,
    roundExtendedOn: () => false,
    inTransaction: work => work(),
    openOwnerWait: () => 'Q1',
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
  return completed
}

async function recordedAfter(round: Round): Promise<unknown> {
  return (await completedBy(round)).find(draft => draft.type === REVIEW_RECORDED)!.payload
}

const ROOT_WITHOUT_A_BUS = `
  const { dryRun, ReviewNode, reviewsOf, ReviewWorker } = await import(${JSON.stringify(REVIEW_ROOT)})
  const db = { prepare: () => ({ all: () => [], get: () => undefined }) }
  const parts = { db, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1 }
  const say = value => process.stdout.write(JSON.stringify(value))
  const startedWith = (over, shadow) => {
    const node = new ReviewNode({ ...parts, ...over }, {})
    const appended = []
    const reviews = { append: draft => appended.push(draft) > 0, alarmsKeyed: () => [], alarmsCleared: () => [], treeLeft: 'tree-left' }
    Object.assign(node, { reviews, shadow: () => ({ problems: [], foreign: [], ...shadow }) })
    node.before()
    return appended.map(({ type, actor, payload }) => ({ type, actor, payload }))
  }
`

function saidByTheRoot(script: string): unknown {
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', `${ROOT_WITHOUT_A_BUS}${script}`], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  expect(stdout, stderr).not.toBe('')
  return JSON.parse(stdout)
}

function recordedOverALeftover(): unknown {
  return saidByTheRoot(`say(startedWith({ clearLeftovers: () => [{ path: ${JSON.stringify(LEFT_TREE)}, left: null }] }))`)
}

const LEFTOVER_REMOVED = [{ type: ARTIFACT_REMOVED, actor: ROOT_ACTOR, payload: { path: LEFT_TREE, by: ROOT_ACTOR } }]

it('M75fee6e9685f0c31775635e55b5079caf064bfebad42321962f96a72bc79f802', async () => {
  const outcome: Outcome = { verdict: 'changes', findings: [SURVIVOR], survivingMutations: [SURVIVOR] }
  expect(await recordedAfter({ past: [ASKED_EARLIER], outcome })).toMatchObject({ findings: [SURVIVOR], merge_only_since: EARLIER_HEAD })
})

it('Mefb598a1f2397a8b4993129f84ed412916263ed56716e7764f9c5ed52c43611e', async () => {
  const underAnotherCard: PastVerdict = { ...ASKED_EARLIER, cardBody: 'the card before its amend' }
  expect(await recordedAfter({ past: [underAnotherCard], outcome: CHANGES })).toMatchObject({ findings: [FRESH], merge_only_since: EARLIER_HEAD })
})

it('Mba72183e50a78d01321c6ee676c275f635d4594e1c62d0b4db1a90f2a4b8a675', async () => {
  const outcome: Outcome = { verdict: 'changes', findings: [ASKED_IN_OTHER_WORDS, FRESH] }
  expect(await recordedAfter({ past: [ASKED_EARLIER], outcome })).toMatchObject({ verdict: 'changes', findings: [ASKED, FRESH] })
})

it('Mfa165c69aee2ea7788cce81ad8a4b15a8f8e10b4ee0e47f93f4e25f689a4fce0', async () => {
  const passedWithIt: PastVerdict = { ...ASKED_EARLIER, verdict: 'pass', findings: [FRESH] }
  expect(await recordedAfter({ past: [passedWithIt], outcome: CHANGES })).toMatchObject({ verdict: 'pass', findings: [FRESH] })
})

it('Mbd6452e42315da4e4b127b9a77931222509f909703ae3b8acaf6682c3c707313', async () => {
  const past: PastVerdict[] = [
    { ...ASKED_EARLIER, findings: [AMEND_KEEPS_CHANGES] },
    { task: 'review:on-this-head', head: HEAD, verdict: 'changes', findings: [ASKED] },
  ]
  const completed = await completedBy({ past, outcome: PASS, cardDiff: head => `the card diff at ${head}` })
  expect(completed.map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: REVIEW_RECORDED, payload: expect.objectContaining({ verdict: 'changes', findings: [AMEND_KEEPS_CHANGES] }) }])
})

it('Mb55f874d8e9374bb3b038eff601c860732eeaadf6c8c8e2a4a2122a92b349836', async () => {
  const completed = await completedBy({ outcome: CHANGES, roundsBefore: REVIEW_ROUNDS })
  expect(completed.map(draft => draft.type)).toEqual([REVIEW_RECORDED])
})

it('M5757654140c03b897e1536be99a2ccb1f8d723bc0126a721164a10c47fd44307', () => {
  expect(saidByTheRoot('say(reviewsOf(db).decisionsShardActive(new Date(0)))')).toBe(false)
}, TEST_LIMIT_MS)

it('M72562843911791d909710612f5cb7a0b75e38796d24bd6825ebb4a8ede24c40c', () => {
  expect(saidByTheRoot(`
    const node = new ReviewNode({ ...parts, reviewer: (_lease, _plan, card) => ({ card }) }, {})
    say(node.executor.parts.reviewer(${JSON.stringify(LEASE)}, null, ${JSON.stringify(CARD_TEXT)}, []))
  `)).toEqual({ card: CARD_TEXT })
}, TEST_LIMIT_MS)

it('Ma3a32a4ac6f268060c944cf7211dff88277daee64479c4d449337c994b85136a', () => {
  expect(recordedOverALeftover()).toEqual(LEFTOVER_REMOVED)
}, TEST_LIMIT_MS)

it('Mb86b12597e8eea714330f37fb98b7dcd59bee317f62becf9f151759b10d6a3d3', () => {
  expect(saidByTheRoot(`say(startedWith({}, { foreign: ['replay byte-diff: decisions D-1: replay only'] }))`)).toEqual([expect.objectContaining({ type: BOARD_ALARM, actor: ROOT_ACTOR })])
}, TEST_LIMIT_MS)

it('M82f7aeb6fa0c1aa5eb06947b6adb17a6f0606e84cfed76673daca2898069a583', () => {
  expect(recordedOverALeftover()).toEqual(LEFTOVER_REMOVED)
}, TEST_LIMIT_MS)

it('M649643e484291cf80170471f7629e64d17d057e7e60ebb6d6a70b12c6d3b0078', () => {
  expect(recordedOverALeftover()).toEqual(LEFTOVER_REMOVED)
}, TEST_LIMIT_MS)

it('M789906a314dcbff7bee5be546cd7cc8eb989f9790a5396cc31d2753eb76840b0', () => {
  const tasks = JSON.stringify([PR, OTHER_PR].map(pr => ({ queue: 'review', cardId: 1, pr })))
  expect(saidByTheRoot(`
    const node = Object.assign(new ReviewNode(parts, {}), { tasksAt: () => ${tasks} })
    say(node.candidates({ pr: ${PR} }).map(task => task.pr))
  `)).toEqual([PR])
}, TEST_LIMIT_MS)

it('M34308ebabb982baa26f20940c8cd2d1bf23a2aeebb6fb5f7ec639b937813a8f9', () => {
  expect(saidByTheRoot(`
    const worker = new ReviewWorker({ ...parts, clearLeftovers: () => { throw new Error(${JSON.stringify(EXECUTOR_WAS_REACHED)}) } })
    try { await worker.executor.review(${JSON.stringify(LEASE)}) } catch (error) { say(error.message) }
  `)).toBe(EXECUTOR_WAS_REACHED)
}, TEST_LIMIT_MS)

it('M3018c6db0befa1990a55b90da9c4f27973ca3f9c6a61ebe3717d9a97e5f00ebf', () => {
  const pull = { status: 200, headers: {}, body: { head: { sha: HEAD }, body: cardBody(PR) } }
  expect(saidByTheRoot(`
    const kept = []
    const reviewer = async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' })
    await dryRun(() => (${JSON.stringify(pull)}), reviewer, () => ({ depth: 'full', why: 'a fixed plan' }), ${PR}, () => null, (...asked) => kept.push(asked))
    say(kept)
  `)).toEqual([['reviewer-1', { pr: PR, head: HEAD }]])
}, TEST_LIMIT_MS)
