import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { OWNER_WAIT_OPENED, REVIEW_RECORDED, REVIEW_ROUNDS_SPENT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { answerSourceOf } from '../../nodes/answer/answer-source.js'
import { UNREACHED_FINDING_HEAD } from '../../nodes/review/reachability.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { decisionEventReadsOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'
import { recordDecision } from './decisions-on.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, liveBench } from './merge-bench.js'
import { changesRoundsOf, closedByRounds } from './rules-on.js'

const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }
const RULE_READS = roundReadsOnFakeStore(Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const { bus: ANSWER_BUS } = cardTransitionsOnTheFake()

const PR = 966
const CARD = PR + 100
const CARD_FILE = 'src/card-file.ts'
const MAIN_FILE = 'scripts/main-file.ts'
const UNREACHED_FILE = 'src/nobody-imports.ts'
const FIRST = ['nothing here matters at all yet']
const ASKED = [`${CARD_FILE}: the parser drops the second row`, `${CARD_FILE}: an empty list throws`]
const REWORDED = [`${CARD_FILE}: rows after row one vanish from output`]
const ON_THE_MERGED_BASE = `${MAIN_FILE}: its new caller passes null where this branch expects text`
const ON_UNTOUCHED_CODE = 'docs/untouched.md: names a flag nobody reads'

const [ONE, TWO, TWO_MERGED, TWO_MERGED_AGAIN, THREE] = ['1', '2', '3', '4', '5'].map(sha) as [string, string, string, string, string]
const CARD_DIFFS = new Map([[ONE, 'first'], [TWO, 'second'], [TWO_MERGED, 'second'], [TWO_MERGED_AGAIN, 'second'], [THREE, 'third']])

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function readableDiff(head: string): string {
  return CARD_DIFFS.get(head)!
}

class ReviewedPr {
  readonly bench = liveBench()
  unreached: string[] = []
  private findings: string[] = []
  private readonly worker: ReviewWorkerOnFakeStore

  constructor(cardDiff: (head: string) => string = readableDiff) {
    const { bench } = this
    benches.push(bench)
    this.worker = new ReviewWorkerOnFakeStore(REVIEW, {
      silentMs: SILENT_MS,
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
      db: bench.db,
      gitHub: bench.gitHub.client,
      publish: bench.gitHub.publish,
      reviewer: async () => ({ verdict: this.findings.length === 0 ? 'pass' : 'changes', findings: this.findings, session: 'reviewer-1' }),
      plan: () => fullReview('a fixed plan'),
      clock: bench.clock.now,
      session: 'worker-1',
      cardDiff,
      dripSources: { changed: (from, to) => readableDiff(from) === readableDiff(to) ? [MAIN_FILE] : [MAIN_FILE, CARD_FILE], files: () => [CARD_FILE, MAIN_FILE, 'docs/untouched.md'] },
      reach: () => ({ added: this.unreached, files: () => ['package.json', 'src/cli.ts', ...this.unreached], read: file => file === 'package.json' ? '{"name":"p","bin":"dist/cli.js"}' : '' }),
    })
  }

  async round(head: string, findings: string[]): Promise<Record<string, unknown>> {
    this.findings = findings
    this.bench.gitHub.open({ number: PR, head })
    this.bench.tick()
    expect(await this.worker.step()).toMatchObject({ kind: 'recorded' })
    const recorded = eventsOf(this.bench.db, REVIEW_RECORDED).at(-1)!
    this.bench.gitHub.open({ number: PR, head, review: recorded.verdict === 'pass' ? 'success' : 'failure' })
    this.bench.tick()
    return recorded
  }

  counted(): number {
    return changesRoundsOf(this.bench.db, RULE_READS, PR)
  }

  closed(queue: string, head: string): boolean {
    return closedByRounds(this.bench.db, RULE_READS, this.bench.clock.now().toISOString(), queue, PR, head)
  }

  queuedAnswer(head: string): Lease | null {
    const row = this.bench.db.prepare(`SELECT task_key, lease_gen FROM tasks WHERE pr = ? AND head = ? AND queue = 'answer' AND state = 'queued'`).get(PR, head) as { task_key: string, lease_gen: number } | undefined
    return row === undefined ? null : { taskKey: row.task_key, queue: 'answer', cardId: CARD, pr: PR, head, leaseGen: row.lease_gen, actor: 'worker:answer:test' } as Lease
  }

  askedOn(head: string): unknown {
    const lease = this.queuedAnswer(head)
    return lease === null ? null : answerSourceOf(ANSWER_BUS.answers(this.bench.db), lease, this.bench.clock.now())
  }
}

describe('a review round on a head that only merged the base', () => {
  it('a changes verdict on a head that only merged the base spends no round, opens no owner wait and queues the answer again with the earlier findings', async () => {
    const pr = new ReviewedPr()
    await pr.round(ONE, FIRST)
    await pr.round(TWO, ASKED)
    expect(pr.counted()).toBe(RULE_READS.reviewRounds - 1)

    for (const [head, since, findings] of [[TWO_MERGED, TWO, ASKED], [TWO_MERGED_AGAIN, TWO_MERGED, REWORDED]] as const) {
      expect(await pr.round(head, [...findings])).toMatchObject({ verdict: 'changes', findings: ASKED, merge_only_since: since })

      expect(pr.counted()).toBe(RULE_READS.reviewRounds - 1)
      expect(eventsOf(pr.bench.db, REVIEW_ROUNDS_SPENT)).toEqual([])
      expect(eventsOf(pr.bench.db, OWNER_WAIT_OPENED)).toEqual([])
      expect(pr.askedOn(head)).toMatchObject({ kind: 'changes', findings: ASKED })
    }
  })

  it('a reviewer pass beside code no entry point reaches spends no round on a merged base and keeps the earlier findings', async () => {
    const pr = new ReviewedPr()
    await pr.round(ONE, FIRST)
    pr.unreached = [UNREACHED_FILE]
    const asked = (await pr.round(TWO, ASKED)).findings
    expect(asked).toEqual([expect.stringContaining(UNREACHED_FINDING_HEAD), ...ASKED])

    expect(await pr.round(TWO_MERGED, [])).toMatchObject({ verdict: 'changes', findings: asked, merge_only_since: TWO })
    expect(pr.counted()).toBe(RULE_READS.reviewRounds - 1)
    expect(eventsOf(pr.bench.db, REVIEW_ROUNDS_SPENT)).toEqual([])
    expect(eventsOf(pr.bench.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(pr.askedOn(TWO_MERGED)).toMatchObject({ kind: 'changes', findings: asked })
  })

  it('the next changes verdict on a changed card diff counts and reaches the limit', async () => {
    const pr = new ReviewedPr()
    await pr.round(ONE, FIRST)
    await pr.round(TWO, ASKED)
    await pr.round(TWO_MERGED, ASKED)

    expect(await pr.round(THREE, [`${MAIN_FILE}: a wholly new defect`])).not.toHaveProperty('merge_only_since')
    expect(pr.counted()).toBe(RULE_READS.reviewRounds)
    expect(eventsOf(pr.bench.db, REVIEW_ROUNDS_SPENT)).toHaveLength(1)
    expect(eventsOf(pr.bench.db, OWNER_WAIT_OPENED)).toHaveLength(1)
    expect(pr.queuedAnswer(THREE)).toBeNull()
  })

  it('a new finding on the merged base joins the earlier ones, and one on untouched code stays a drip', async () => {
    const pr = new ReviewedPr()
    await pr.round(TWO, ASKED)

    expect(await pr.round(TWO_MERGED, [ASKED[0]!, ON_THE_MERGED_BASE, ON_UNTOUCHED_CODE])).toMatchObject({ verdict: 'changes', findings: [...ASKED, ON_THE_MERGED_BASE], drip: [ON_UNTOUCHED_CODE] })
  })

  it('a pass on a head that only merged the base stays a pass', async () => {
    const pr = new ReviewedPr()
    await pr.round(TWO, ASKED)
    const recorded = await pr.round(TWO_MERGED, [])

    expect(recorded).toMatchObject({ verdict: 'pass', findings: [] })
    expect(recorded).not.toHaveProperty('merge_only_since')
    expect(pr.queuedAnswer(TWO_MERGED)).toBeNull()
  })

  it('after a pass the first findings on a merged base are asked as they are and spend no round', async () => {
    const pr = new ReviewedPr()
    await pr.round(TWO, [])

    expect(await pr.round(TWO_MERGED, [ON_THE_MERGED_BASE])).toMatchObject({ verdict: 'changes', findings: [ON_THE_MERGED_BASE], merge_only_since: TWO })
    expect(pr.counted()).toBe(0)
  })

  it('counts the round when the card diff cannot be read', async () => {
    const pr = new ReviewedPr(() => {
      throw new Error('unknown revision')
    })
    await pr.round(TWO, FIRST)

    expect(await pr.round(TWO_MERGED, [ON_THE_MERGED_BASE])).not.toHaveProperty('merge_only_since')
    expect(pr.counted()).toBe(2)
  })

  it('past the limit a continue-fixes word holds through a merge-only head, and closes on the next counted round', async () => {
    const pr = new ReviewedPr()
    await pr.round(sha('6'), FIRST)
    await pr.round(ONE, ['wholly different subject comes up'])
    await pr.round(TWO, ASKED)
    expect(pr.closed('answer', TWO)).toBe(true)

    recordDecision(pr.bench.db, { ts: pr.bench.clock.now().toISOString(), decisionId: 121, text: `[owner] continue-fixes PR #${PR} at ${TWO}`, cards: [] }, DECISION_EVENT_READS)
    pr.bench.tick()
    await pr.round(TWO_MERGED, ASKED)

    expect(pr.closed('answer', TWO_MERGED)).toBe(false)
    expect(pr.askedOn(TWO_MERGED)).toMatchObject({ kind: 'changes', findings: ASKED })

    await pr.round(THREE, [`${MAIN_FILE}: a wholly new defect`])
    expect(pr.closed('answer', THREE)).toBe(true)
  })
})
