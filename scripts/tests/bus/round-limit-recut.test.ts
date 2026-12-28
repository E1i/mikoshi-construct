import type { Question } from '../../core/ports/question.js'
import type { CardAdmit, RecutOutcome } from '../../nodes/review/pr-close.js'
import type { GhResponse, GitHub, GitHubPut } from '../../ports/github.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { AMEND_SOURCE } from '../../../src/commands/intake/admit.js'
import { admittedRecord } from '../../../src/commands/intake/index.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_PLANNED, MERGE_DONE, OWNER_WAIT_OPENED, PLAN_OPENED, PR_CLOSED, PR_OPENED, REVIEW_RECORDED, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { recutRecordsOf } from '../../core/repositories/pull-request-repository.js'
import * as intake from '../../intake/bus-intake.js'
import { RoundLimitRecutter } from '../../nodes/review/pr-close.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { repeatStopLine, ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionsOnTheCard, REVIEW_ROUNDS_SPENT, roundLimitLine } from '../../nodes/review/review-worker.js'
import { RECUT_ACTOR } from '../../policy/round-limit-decision.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { RECUT_GRACE_MS } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, intakeOnFakeStore, recutBusOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'
import { cardBody, sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, liveBench } from './merge-bench.js'
import { changesRoundsOf } from './rules-on.js'

const RECUT_BUS = recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake)
const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }
const RULE_READS = roundReadsOnFakeStore(Rejection)
const { cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const REVIEW_ROUNDS = RULE_READS.reviewRounds
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const PR = 970
const CARD = PR + 100
const BRANCH = `feat/card-${CARD}`
const FIRST_NEW_CARD = CARD + 1
const HEADS = [sha('b'), sha('c'), sha('d')]
const GOAL_FILE = 'src/commands/board/goal.ts'
const NARROW_FINDING = `${GOAL_FILE}:planLine prints the wrong count`
const ISSUES = 'repos/{owner}/{repo}/issues?'
const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

interface CardTextOptions {
  decision?: string
  body?: string[]
  witness?: string
  touches?: string[]
}

function cardText({ decision = 'auto', body = [], witness = 'pnpm exec vitest run tests/board.test.ts', touches = [GOAL_FILE, 'docs/cli.md'] }: CardTextOptions = {}): string {
  return parkingFileText({
    card: `#${CARD} a-card [implement/netwatch/M/cheap/${decision}] · depends — · blocks —`,
    branch: BRANCH,
    touches,
    continue: 'stop',
    who: 'shift',
    body: ['Make the plan line right.', ...body, '', 'Witnesses:', `- ${witness}`].join('\n'),
  })
}

const SLICEABLE = ['seam: complexity — two concerns', `slice: 1 count — ${GOAL_FILE}`, 'slice: 2 docs — docs/cli.md · depends 1']

function admitCard(bench: MergeBench, text: string, source?: string): void {
  const parsed = parseParkingFile(`${CARD}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  const event = admittedRecord({ id: CARD, file: `${CARD}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', bench.clock.now(), source)
  appendCardEvent(BUS_CONTRACT, bench.db, 'worker:intake:test', event)
  bench.tick()
}

interface Post {
  endpoint: string
  fields: Record<string, string>
}

interface Fixture {
  bench: MergeBench
  worker: ReviewWorkerOnFakeStore
  posts: Post[]
  outcomes: RecutOutcome[]
  reviewer: { verdict: 'changes' | 'pass', findings: string[] }
  decision: string
}

interface FixtureOptions {
  decision?: string
  admit?: CardAdmit
  latestOnGitHub?: GhResponse
  recutThrows?: boolean
  noRecut?: boolean
  recutAs?: RecutOutcome
  patch?: GitHubPut
}

const ROUTED_OUTCOMES: RecutOutcome[] = [
  { kind: 'recut', pr: PR + 1, cards: [CARD], carrier: CARD },
  { kind: 'parked', pr: PR, card: CARD },
]

function fixture(text: string, options: FixtureOptions = {}): Fixture {
  const bench = liveBench()
  benches.push(bench)
  const posts: Post[] = []
  const outcomes: RecutOutcome[] = []
  const reviewer: Fixture['reviewer'] = { verdict: 'changes', findings: [] }
  const post: GitHubPut = (endpoint, fields): GhResponse => {
    posts.push({ endpoint, fields })
    const number = Math.max(...bench.gitHub.pulls.keys()) + 1
    bench.gitHub.open({ number, head: bench.gitHub.pulls.get(PR)!.head, ref: fields.head, body: fields.body })
    return { status: 201, headers: {}, body: { number } }
  }
  const gitHub: GitHub = endpoint => endpoint.startsWith(ISSUES) ? options.latestOnGitHub ?? { status: 200, headers: {}, body: [{ number: Math.max(...bench.gitHub.pulls.keys()) }] } : bench.gitHub.client(endpoint)
  const recutter = new RoundLimitRecutter({ repository: recutRecordsOf(bench.db, RECUT_BUS), gitHub, post, patch: options.patch ?? bench.gitHub.patch, clock: bench.clock.now, cardStates: () => cardStatesOfTheBus(bench.db), closedWaits: () => cardBusOnTheFake(bench.db).closedWaitIds(), admit: options.admit })
  const worker = new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), db: bench.db, gitHub: bench.gitHub.client, publish: bench.gitHub.publish, reviewer: async () => ({ verdict: reviewer.verdict, findings: reviewer.findings, session: 'reviewer-1' }), plan: () => fullReview('a fixed plan'), clock: bench.clock.now, session: 'worker-1', ...(options.noRecut === true
    ? {}
    : { recut: { recut: (at) => {
        if (options.recutThrows === true)
          throw new Error('database is locked')
        const outcome = options.recutAs ?? recutter.recut(at)
        outcomes.push(outcome)
        return outcome
      } } }) })
  admitCard(bench, text)
  return { bench, worker, posts, outcomes, reviewer, decision: options.decision ?? 'auto' }
}

async function reviewHead(fixed: Fixture, head: string): Promise<void> {
  fixed.bench.gitHub.open({ number: PR, head, body: cardBody(PR, fixed.decision) })
  fixed.bench.tick()
  expect(await fixed.worker.step()).toMatchObject({ kind: 'recorded' })
}

const EARLIER_ROUNDS = [['nothing here matters at all yet'], ['wholly different subject comes up']]

async function reviewToTheLimit(fixed: Fixture): Promise<void> {
  const atTheLimit = fixed.reviewer.findings
  for (const [at, head] of HEADS.entries()) {
    fixed.reviewer.findings = EARLIER_ROUNDS[at] ?? atTheLimit
    await reviewHead(fixed, head)
  }
}

function admittedByTheRecut(db: DatabaseSync): { cardId: number, text: string, depends: unknown }[] {
  return (db.prepare(`SELECT card_id, payload FROM events WHERE type = ? AND actor = ? ORDER BY id`).all(CARD_ADMITTED, RECUT_ACTOR) as { card_id: number, payload: string }[])
    .map(row => ({ cardId: row.card_id, text: String((JSON.parse(row.payload) as { text: string }).text), depends: (JSON.parse(row.payload) as { depends: unknown }).depends }))
}

function recutOpened(db: DatabaseSync): { cardId: number, pr: number }[] {
  return (db.prepare(`SELECT card_id, pr FROM events WHERE type = ? AND actor = ? ORDER BY id`).all(PR_OPENED, RECUT_ACTOR) as { card_id: number, pr: number }[]).map(row => ({ cardId: row.card_id, pr: row.pr }))
}

function recordRed(bench: MergeBench, head: string, at: number): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: WITNESS_RECORDED, actor: 'worker:witness:test', cardId: CARD, pr: PR, head, dedupeKey: `${WITNESS_RECORDED}:red-${head}-${at}`, payload: { head, verdict: 'red' }, legacy: false })
}

function ownerWaits(db: DatabaseSync): string[] {
  return eventsOf(db, OWNER_WAIT_OPENED).map(payload => String(payload.text))
}

function questionsAsked(db: DatabaseSync): Question[] {
  return eventsOf(db, OWNER_WAIT_OPENED).map(payload => payload.question as Question)
}

function merges(bench: MergeBench): unknown[] {
  return bench.gitHub.puts.filter(put => put.endpoint.endsWith('/merge'))
}

function untouched(fixed: Fixture): void {
  expect(fixed.bench.gitHub.pulls.get(PR)!.state).toBe('open')
  expect(fixed.bench.gitHub.closes).toEqual([])
  expect(fixed.posts).toEqual([])
  expect(admittedByTheRecut(fixed.bench.db)).toEqual([])
}

describe('the re-cut of a pull request at the review round limit', () => {
  it('three changes with one narrow finding naming its place narrow the card, cut a new card, re-cut the PR and merge nothing', async () => {
    const fixed = fixture(cardText())
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    expect(eventsOf(fixed.bench.db, REVIEW_ROUNDS_SPENT)).toHaveLength(1)
    const admitted = admittedByTheRecut(fixed.bench.db)
    expect(admitted.map(card => card.cardId)).toEqual([CARD, FIRST_NEW_CARD])
    expect(admitted[0]!.text).toContain('narrowed: ')
    expect(admitted[1]!.depends).toEqual([CARD])
    expect(fixed.bench.gitHub.closes).toEqual([{ pr: PR, fields: { state: 'closed' } }])
    expect(fixed.posts).toHaveLength(1)
    expect(fixed.posts[0]!.fields.head).toBe(BRANCH)
    expect(recutOpened(fixed.bench.db)).toEqual([{ cardId: CARD, pr: PR + 1 }])
    expect(fixed.outcomes).toEqual([expect.objectContaining({ kind: 'recut', pr: PR + 1, cards: [CARD, FIRST_NEW_CARD], carrier: CARD })])
    expect(merges(fixed.bench)).toEqual([])
  })

  it('a finding with no unambiguous place or touching the goal witness slices the card with Shredder', async () => {
    const unplaced = ['the count is wrong somewhere']
    const witnessed = [`${GOAL_FILE}:planLine prints the wrong count`]
    for (const [findings, witness] of [[unplaced, undefined], [witnessed, `pnpm exec eslint ${GOAL_FILE}`]] as const) {
      const fixed = fixture(cardText({ body: SLICEABLE, witness }))
      fixed.reviewer.findings = findings
      await reviewToTheLimit(fixed)

      const admitted = admittedByTheRecut(fixed.bench.db)
      expect(admitted.map(card => card.cardId), findings.join()).toEqual([FIRST_NEW_CARD, FIRST_NEW_CARD + 1])
      expect(admitted[0]!.text).toContain(`branch: ${BRANCH}\n`)
      expect(admitted[1]!.text).toContain(`branch: ${BRANCH}-2\n`)
      expect(admitted[1]!.depends).toEqual([FIRST_NEW_CARD])
      expect(eventsOf(fixed.bench.db, CARD_DROPPED)).toEqual([expect.objectContaining({ lane: 'superseded', recut: PR })])
      expect(fixed.bench.gitHub.closes).toEqual([{ pr: PR, fields: { state: 'closed' } }])
      expect(fixed.posts.map(each => each.fields.head)).toEqual([BRANCH])
      expect(recutOpened(fixed.bench.db)).toEqual([{ cardId: FIRST_NEW_CARD, pr: PR + 1 }])
    }
  })

  it('two changes from owner amends and one ordinary changes do not reach the limit', async () => {
    const fixed = fixture(cardText())
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewHead(fixed, HEADS[0]!)
    for (const head of HEADS.slice(1)) {
      admitCard(fixed.bench, cardText({ body: [`Amended for ${head}.`] }), AMEND_SOURCE)
      await reviewHead(fixed, head)
    }

    expect(eventsOf(fixed.bench.db, REVIEW_RECORDED)).toHaveLength(3)
    expect(changesRoundsOf(fixed.bench.db, RULE_READS, PR)).toBe(1)
    expect(eventsOf(fixed.bench.db, REVIEW_ROUNDS_SPENT)).toEqual([])
    expect(fixed.outcomes).toEqual([])
    untouched(fixed)
  })

  it('three red witnesses without a changes review start no re-cut and ask the owner nothing', () => {
    const fixed = fixture(cardText())
    fixed.bench.gitHub.open({ number: PR, head: HEADS[0]!, body: cardBody(PR) })
    fixed.bench.tick()
    for (const at of [1, 2, 3])
      recordRed(fixed.bench, HEADS[0]!, at)
    fixed.bench.tick()
    fixed.bench.tick()

    expect(ownerWaits(fixed.bench.db)).toEqual([])
    expect(eventsOf(fixed.bench.db, REVIEW_ROUNDS_SPENT)).toEqual([])
    expect(eventsOf(fixed.bench.db, PR_CLOSED)).toEqual([])
    expect(fixed.outcomes).toEqual([])
    untouched(fixed)
  })

  it('a failure creating a sub-card leaves the original PR open, the branch intact and an owner wait', async () => {
    const refusals: CardAdmit[] = [
      () => {
        throw new Error('the bus refused the second card')
      },
      () => false,
    ]
    for (const refuse of refusals) {
      let admitted = 0
      const fixed = fixture(cardText(), { admit: (event) => {
        admitted += 1
        if (admitted === 2)
          return refuse(event)
        return appendCardEvent(BUS_CONTRACT, benches.at(-1)!.db, RECUT_ACTOR, event)
      } })
      fixed.reviewer.findings = [NARROW_FINDING]
      await reviewToTheLimit(fixed)

      untouched(fixed)
      expect(admitted).toBe(2)
      expect(fixed.outcomes).toEqual([expect.objectContaining({ kind: 'owner_wait', pr: PR })])
      expect(ownerWaits(fixed.bench.db)).toEqual([expect.stringContaining(`PR #${PR}`)])
      expect(fixed.bench.gitHub.pulls.get(PR)!.head).toBe(HEADS[2])
    }
  })

  it('the new PR after a re-cut has no pass until a new review', async () => {
    const fixed = fixture(cardText())
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)
    const recutPr = PR + 1
    fixed.bench.tick()
    fixed.bench.tick()
    const verdictOnHead = (): unknown => (fixed.bench.db.prepare('SELECT verdict_on_head FROM prs WHERE pr = ?').get(recutPr) as { verdict_on_head: string | null }).verdict_on_head
    const queued = (queue: string): unknown[] => fixed.bench.db.prepare(`SELECT task_key FROM tasks WHERE pr = ? AND queue = ? AND state = 'queued'`).all(recutPr, queue)
    const reviewsOfTheRecutPr = (): unknown[] => fixed.bench.db.prepare('SELECT id FROM events WHERE type = ? AND pr = ?').all(REVIEW_RECORDED, recutPr)

    expect(verdictOnHead()).not.toBe('pass')
    expect(queued('merge')).toEqual([])
    expect(reviewsOfTheRecutPr()).toEqual([])
    expect(eventsOf(fixed.bench.db, MERGE_DONE)).toEqual([])
    expect(merges(fixed.bench)).toEqual([])
  })

  it('an owner PR at the limit opens an owner wait', async () => {
    const fixed = fixture(cardText({ decision: 'owner' }), { decision: 'owner' })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    expect(fixed.outcomes).toEqual([expect.objectContaining({ kind: 'owner_wait', pr: PR })])
    expect(ownerWaits(fixed.bench.db)).toEqual([expect.stringContaining('owner card')])
    untouched(fixed)
  })

  it('a re-cut card in release X puts every new card into X in the same transaction', async () => {
    const fixed = fixture(cardText({ body: SLICEABLE }))
    const { db } = fixed.bench
    const now = fixed.bench.clock.now
    const owner = (type: string, cardId: number | null, payload: Record<string, unknown>): void => {
      appendEvent(db, { ts: now().toISOString(), type, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${type}:${JSON.stringify(payload)}`, payload, legacy: false })
    }
    owner(PLAN_OPENED, null, { id: 'p-1', title: 'Plan', goal: 'a goal', plan_file: '/plans/p-1.md' })
    owner(CARD_PLANNED, CARD, { release: 'p-1', card: CARD })
    fixed.bench.tick()
    const releases = (): unknown => db.prepare('SELECT card_id, release FROM card_releases ORDER BY card_id').all()

    fixed.reviewer.findings = ['the count is wrong somewhere']
    await reviewToTheLimit(fixed)
    fixed.bench.tick()

    expect(releases()).toEqual([CARD, FIRST_NEW_CARD, FIRST_NEW_CARD + 1].map(card_id => ({ card_id, release: 'p-1' })))
    const plannedAt = (cardId: number): number => (db.prepare('SELECT id FROM events WHERE type = ? AND card_id = ?').get(CARD_PLANNED, cardId) as { id: number }).id
    const admittedAt = (cardId: number): number => (db.prepare('SELECT id FROM events WHERE type = ? AND card_id = ? AND actor = ?').get(CARD_ADMITTED, cardId, RECUT_ACTOR) as { id: number }).id
    for (const cardId of [FIRST_NEW_CARD, FIRST_NEW_CARD + 1])
      expect(plannedAt(cardId)).toBeGreaterThan(admittedAt(cardId))
    const plannedActors = db.prepare('SELECT DISTINCT actor FROM events WHERE type = ? AND card_id IN (?, ?)').all(CARD_PLANNED, FIRST_NEW_CARD, FIRST_NEW_CARD + 1) as { actor: string }[]
    expect(plannedActors).toEqual([{ actor: RECUT_ACTOR }])
  })

  it('two red witnesses on a merged PR, a closed PR or an earlier head open no wait to check the proof mechanism', () => {
    for (const merged of [true, false]) {
      const fixed = fixture(cardText())
      fixed.bench.gitHub.open({ number: PR, head: HEADS[0]!, body: cardBody(PR) })
      fixed.bench.tick()
      fixed.bench.gitHub.close(PR, merged)
      fixed.bench.tick()
      for (const at of [1, 2])
        recordRed(fixed.bench, HEADS[0]!, at)
      fixed.bench.tick()
      fixed.bench.tick()

      expect(ownerWaits(fixed.bench.db), `merged: ${merged}`).toEqual([])
    }
    const moved = fixture(cardText())
    moved.bench.gitHub.open({ number: PR, head: HEADS[0]!, body: cardBody(PR) })
    moved.bench.tick()
    moved.bench.gitHub.open({ number: PR, head: HEADS[1]!, body: cardBody(PR) })
    moved.bench.tick()
    for (const at of [1, 2])
      recordRed(moved.bench, HEADS[0]!, at)
    moved.bench.tick()
    moved.bench.tick()

    expect(ownerWaits(moved.bench.db)).toEqual([])
  })

  it('an R1 card at the limit opens an owner wait and is not re-cut', async () => {
    const fixed = fixture(cardText({ touches: ['scripts/core/queue.ts'], body: SLICEABLE }))
    fixed.reviewer.findings = ['scripts/core/queue.ts:roundsOf counts the wrong review']
    await reviewToTheLimit(fixed)

    expect(fixed.outcomes).toEqual([expect.objectContaining({ kind: 'owner_wait', pr: PR, why: expect.stringContaining('is R1') })])
    expect(ownerWaits(fixed.bench.db)).toEqual([expect.stringContaining('is R1')])
    untouched(fixed)
  })

  it('a close of the old PR that is refused after the cards are admitted opens no new PR and one owner wait', async () => {
    const answers: GitHubPut[] = [
      () => ({ status: 500, headers: {}, body: null }),
      () => {
        throw new Error('connection reset')
      },
    ]
    for (const patch of answers) {
      const fixed = fixture(cardText(), { patch })
      fixed.reviewer.findings = [NARROW_FINDING]
      await reviewToTheLimit(fixed)

      expect(admittedByTheRecut(fixed.bench.db).map(card => card.cardId)).toEqual([CARD, FIRST_NEW_CARD])
      expect(fixed.posts).toEqual([])
      expect(eventsOf(fixed.bench.db, PR_CLOSED)).toEqual([])
      expect(fixed.bench.gitHub.pulls.get(PR)!.state).toBe('open')
      expect(fixed.outcomes).toEqual([expect.objectContaining({ kind: 'owner_wait', pr: PR })])
      expect(ownerWaits(fixed.bench.db)).toEqual([expect.stringContaining(`PR #${PR} was not closed`)])
    }
  })

  it('an admit that reports a card admitted the bus does not hold leaves the PR untouched behind an owner wait', async () => {
    const fixed = fixture(cardText(), { admit: () => true })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    untouched(fixed)
    expect(ownerWaits(fixed.bench.db)).toEqual([expect.stringContaining(`the bus holds no card.admitted of #${CARD}, #${FIRST_NEW_CARD}`)])
  })

  it('a change of the card body that is not an owner amend still spends a round', async () => {
    const fixed = fixture(cardText())
    for (const [at, head] of HEADS.entries()) {
      if (at > 0)
        admitCard(fixed.bench, cardText({ body: [`Rewritten for ${head}.`] }))
      fixed.reviewer.findings = EARLIER_ROUNDS[at] ?? [NARROW_FINDING]
      await reviewHead(fixed, head)
    }

    expect(changesRoundsOf(fixed.bench.db, RULE_READS, PR)).toBe(3)
    expect(eventsOf(fixed.bench.db, REVIEW_ROUNDS_SPENT)).toHaveLength(1)
  })

  it('a number taken on GitHub above the bus maximum is not given to a re-cut card', async () => {
    const fixed = fixture(cardText(), { latestOnGitHub: { status: 200, headers: {}, body: [{ number: CARD + 40 }] } })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    expect(admittedByTheRecut(fixed.bench.db).map(card => card.cardId)).toEqual([CARD, CARD + 41])
  })

  it('gitHub numbers that cannot be read allocate no card and leave the PR untouched behind an owner wait', async () => {
    const fixed = fixture(cardText(), { latestOnGitHub: { status: 502, headers: {}, body: null } })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    untouched(fixed)
    expect(ownerWaits(fixed.bench.db)).toEqual([expect.stringContaining('GitHub answered 502')])
  })

  it('a re-cut that stops before its outcome is recorded gets the owner wait of the limit at once, and the queue opens no second after its grace', async () => {
    const fixed = fixture(cardText(), { recutThrows: true })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)
    fixed.bench.tick()

    expect(eventsOf(fixed.bench.db, REVIEW_ROUNDS_SPENT)).toHaveLength(1)
    expect(ownerWaits(fixed.bench.db)).toEqual([roundLimitLine(PR, REVIEW_ROUNDS)])
    fixed.bench.clock.advance(RECUT_GRACE_MS)
    fixed.bench.tick()
    fixed.bench.tick()

    expect(ownerWaits(fixed.bench.db)).toHaveLength(1)
    untouched(fixed)
  })

  it('a review at the limit with no re-cut wired asks by options at the reviewed head, offers the cut its finding allows, and the stopped PR is not reviewed into a second', async () => {
    const fixed = fixture(cardText(), { noRecut: true })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    expect(ownerWaits(fixed.bench.db)).toEqual([roundLimitLine(PR, REVIEW_ROUNDS)])
    const [asked] = questionsAsked(fixed.bench.db)
    expect(asked).toMatchObject({ kind: 'round-limit', card: CARD, at: { pr: PR, head: HEADS.at(-1) }, recommended: 3, why: expect.stringContaining(NARROW_FINDING) })
    expect(asked!.options.map(({ label }) => label)).toEqual(['accept the pull request', 'one more round of fixes', 'cut the rest into a new card', 'close it'])
    expect(await fixed.worker.step()).toEqual({ kind: 'idle' })
    expect(ownerWaits(fixed.bench.db)).toHaveLength(1)
    untouched(fixed)
  })

  it('a review that stops on a repeat opens the same owner wait, naming the repeat', async () => {
    const fixed = fixture(cardText(), { noRecut: true })
    fixed.reviewer.findings = ['the second row is dropped']
    await reviewHead(fixed, HEADS[0]!)
    await reviewHead(fixed, HEADS[1]!)

    expect(ownerWaits(fixed.bench.db)).toEqual([repeatStopLine(PR)])
    const [asked] = questionsAsked(fixed.bench.db)
    expect(asked).toMatchObject({ kind: 'round-limit', at: { pr: PR, head: HEADS[1] }, recommended: 2, why: expect.stringContaining('repeat an earlier round') })
    expect(asked!.options).toHaveLength(3)
  })

  it('a re-cut that ends in its own owner wait leaves exactly one open wait, and it asks about the re-cut at the reviewed head', async () => {
    const fixed = fixture(cardText({ decision: 'owner' }), { decision: 'owner' })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    expect(fixed.outcomes).toEqual([expect.objectContaining({ kind: 'owner_wait', pr: PR })])
    expect(questionsAsked(fixed.bench.db)).toEqual([expect.objectContaining({ kind: 'card-recut', at: { pr: PR, head: HEADS.at(-1) }, recommended: 2, why: expect.stringContaining('the owner decides past the round limit') })])
  })

  it.each(ROUTED_OUTCOMES)('a re-cut that routes the PR ($kind) opens no owner wait at review time', async (outcome) => {
    const fixed = fixture(cardText(), { recutAs: outcome })
    fixed.reviewer.findings = [NARROW_FINDING]
    await reviewToTheLimit(fixed)

    expect(fixed.outcomes.map(each => each.kind)).toEqual([outcome.kind])
    expect(ownerWaits(fixed.bench.db)).toEqual([])
  })

  it('a re-cut that ended in its own owner wait or a new PR gets no second wait from the queue', async () => {
    for (const findings of [[NARROW_FINDING], ['the count is wrong somewhere']]) {
      const fixed = fixture(cardText())
      fixed.reviewer.findings = findings
      await reviewToTheLimit(fixed)
      const waits = ownerWaits(fixed.bench.db).length
      expect(fixed.outcomes.map(outcome => outcome.kind)).toEqual([findings[0] === NARROW_FINDING ? 'recut' : 'owner_wait'])
      fixed.bench.clock.advance(RECUT_GRACE_MS)
      fixed.bench.tick()

      expect(ownerWaits(fixed.bench.db)).toHaveLength(waits)
    }
  })
})
