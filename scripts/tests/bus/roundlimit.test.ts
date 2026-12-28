import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STOPPED, REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { answerSourceOf } from '../../nodes/answer/answer-source.js'
import { continueFixesDecisionOf } from '../../policy/decisions/read.js'
import { pushedAfterContinueFixes } from '../../policy/round-limit-decision.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, roundReadsOnFakeStore, taskKey } from './bus-fake.js'
import { recordDecision } from './decisions-on.js'
import { sha } from './github-fake.js'
import { cardTransitionsOnTheFake, liveBench } from './merge-bench.js'
import { closedByRounds } from './rules-on.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const { bus: ANSWER_BUS } = cardTransitionsOnTheFake()
const { appendEvent, completeTask, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW_ROUNDS = RULE_READS.reviewRounds

const PR = 971
const CARD = PR + 100
const HEAD = sha('a')
const PUSHED = sha('b')
const DECISION = 121
const FINDING = 'scripts/a.ts:run drops the second row'
const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function review(bench: MergeBench, head: string, verdict: 'changes' | 'pass', round: string, findings: string[] = []): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: `worker:review:${round}`, cardId: CARD, pr: PR, head, dedupeKey: `${REVIEW_RECORDED}:${round}`, payload: { head, verdict, reviewer_session: round, findings }, legacy: false })
}

function roundLimited(): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  bench.gitHub.open({ number: PR, head: HEAD, review: 'failure' })
  for (let round = 1; round < REVIEW_ROUNDS; round += 1)
    review(bench, sha(String(round)), 'changes', `round-${round}`)
  review(bench, HEAD, 'changes', `round-${REVIEW_ROUNDS}`, [FINDING])
  bench.tick()
  return bench
}

function decide(bench: MergeBench, text: string): void {
  recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: DECISION, text, cards: [] }, DECISION_EVENT_READS)
}

function queued(bench: MergeBench): { queue: string, head: string }[] {
  return bench.db.prepare(`SELECT queue, head FROM tasks WHERE pr = ? AND state = 'queued' ORDER BY queue`).all(PR) as { queue: string, head: string }[]
}

function leaseOf(bench: MergeBench): Lease {
  const row = bench.db.prepare(`SELECT task_key, lease_gen FROM tasks WHERE pr = ? AND queue = 'answer' AND state = 'queued'`).get(PR) as { task_key: string, lease_gen: number }
  return { taskKey: row.task_key, queue: 'answer', cardId: CARD, pr: PR, head: HEAD, leaseGen: row.lease_gen, actor: 'worker:answer:test' } as Lease
}

describe('continue-fixes past the review round limit', () => {
  it('continue after the round limit queues an answer on the current head', () => {
    const bench = roundLimited()

    expect(queued(bench)).toEqual([])

    decide(bench, `[owner] continue-fixes PR #${PR} at ${HEAD}`)
    bench.tick()

    expect(queued(bench)).toEqual([{ queue: 'answer', head: HEAD }])
    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), leaseOf(bench), bench.clock.now())).toMatchObject({ kind: 'changes', findings: [FINDING] })
    expect(closedByRounds(bench.db, RULE_READS, bench.clock.now().toISOString(), 'merge', PR, HEAD)).toBe(true)
  })

  it('the push after a continue gets a review, and merges only after a pass on it', () => {
    const bench = roundLimited()
    decide(bench, `[owner] continue-fixes PR #${PR} at ${HEAD}`)
    bench.tick()
    bench.gitHub.open({ number: PR, head: PUSHED, review: 'failure' })
    bench.tick()
    const ts = (): string => bench.clock.now().toISOString()

    expect(closedByRounds(bench.db, RULE_READS, ts(), 'review', PR, PUSHED)).toBe(false)
    expect(closedByRounds(bench.db, RULE_READS, ts(), 'answer', PR, PUSHED)).toBe(true)
    expect(queued(bench).filter(task => task.queue === 'merge')).toEqual([])

    review(bench, PUSHED, 'pass', 'after-continue')
    bench.gitHub.open({ number: PR, head: PUSHED, review: 'success' })
    bench.tick()

    expect(queued(bench).filter(task => task.queue === 'merge')).toEqual([{ queue: 'merge', head: PUSHED }])
  })

  it('a changes review on the push after a continue closes the rounds again', () => {
    const bench = roundLimited()
    decide(bench, `[owner] continue-fixes PR #${PR} at ${HEAD}`)
    bench.tick()
    bench.gitHub.open({ number: PR, head: PUSHED, review: 'failure' })
    bench.tick()
    review(bench, PUSHED, 'changes', 'after-continue', [FINDING])
    bench.gitHub.open({ number: PR, head: sha('c'), review: 'failure' })
    bench.tick()
    const ts = bench.clock.now().toISOString()

    for (const queue of ['review', 'answer', 'merge'] as const)
      expect(closedByRounds(bench.db, RULE_READS, ts, queue, PR, sha('c')), queue).toBe(true)
    expect(closedByRounds(bench.db, RULE_READS, ts, 'answer', PR, PUSHED)).toBe(true)
  })

  it('a decision on another head or PR, or under allow-merge, continues nothing', () => {
    for (const text of [`continue-fixes PR #${PR} at ${sha('e')}`, `continue-fixes PR #${PR + 1} at ${HEAD}`, `continue-fixes PR #${PR} at ${HEAD.slice(0, 12)}`, `[owner] do not continue-fixes PR #${PR} at ${HEAD}`]) {
      const bench = roundLimited()
      decide(bench, text)
      bench.tick()

      expect(queued(bench), text).toEqual([])
    }
  })

  it('a card decision past the round limit queues exactly one continuation task without an amend', () => {
    const bench = roundLimited()
    const admissions = (): unknown => bench.db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_ADMITTED}' AND card_id = ?`).get(CARD)
    const before = admissions()
    expect(queued(bench)).toEqual([])

    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: DECISION, text: '[owner] keep fixing the second row, one more round', cards: [CARD] }, DECISION_EVENT_READS)
    bench.tick()
    bench.tick()

    const decided = `${taskKey({ queue: 'answer', cardId: CARD, pr: PR, head: HEAD })}:decision-${DECISION}`
    expect(bench.db.prepare(`SELECT task_key, state FROM tasks WHERE pr = ? AND queue IN ('answer', 'review', 'witness') ORDER BY task_key`).all(PR)).toEqual([{ task_key: decided, state: 'queued' }])
    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), leaseOf(bench), bench.clock.now())).toMatchObject({ kind: 'decision', decisionId: DECISION })
    expect(admissions()).toEqual(before)
  })

  it('past the round limit a faulted decision task is set again, and a faulted plain answer task is not', () => {
    const faulted = (bench: MergeBench, key: string): string => {
      const lease = leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'answer', 'worker:answer:test')!
      expect(lease.taskKey).toBe(key)
      completeTask(bench.db, cardTransitionsOnTheFake(), bench.clock.now().toISOString(), lease, [{ ts: bench.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:answer:test', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${CARD_STOPPED}:${key}:${lease.leaseGen}`, payload: { reason: 'fault', detail: 'the chain fell' }, legacy: false }])
      bench.tick()
      return (bench.db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(key) as { state: string }).state
    }
    const plain = taskKey({ queue: 'answer', cardId: CARD, pr: PR, head: HEAD })

    const decided = roundLimited()
    recordDecision(decided.db, { ts: decided.clock.now().toISOString(), decisionId: DECISION, text: '[owner] keep fixing the second row, one more round', cards: [CARD] }, DECISION_EVENT_READS)
    decided.tick()
    expect(closedByRounds(decided.db, RULE_READS, decided.clock.now().toISOString(), 'answer', PR, HEAD)).toBe(true)
    expect(faulted(decided, `${plain}:decision-${DECISION}`)).toBe('queued')

    const undecided = roundLimited()
    expect(queueTask(undecided.db, undecided.clock.now().toISOString(), { queue: 'answer', cardId: CARD, pr: PR, head: HEAD })).toBe(true)
    expect(faulted(undecided, plain)).toBe('completed')
  })

  it('past the round limit a decision whose continuation already ran queues no second one on the pushed head', () => {
    const bench = roundLimited()
    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: DECISION, text: '[owner] keep fixing the second row, one more round', cards: [CARD] }, DECISION_EVENT_READS)
    bench.tick()
    const lease = leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'answer', 'worker:answer:test')!
    expect(lease.taskKey).toBe(`${taskKey({ queue: 'answer', cardId: CARD, pr: PR, head: HEAD })}:decision-${DECISION}`)
    completeTask(bench.db, cardTransitionsOnTheFake(), bench.clock.now().toISOString(), lease, [])
    bench.gitHub.open({ number: PR, head: PUSHED, review: 'failure' })
    bench.tick()
    bench.tick()

    expect(bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND task_key LIKE '%:decision-%' ORDER BY task_key`).all()).toEqual([{ task_key: lease.taskKey }])
  })

  it('past the round limit a card decision recorded before the last review continues nothing', () => {
    const bench = liveBench()
    benches.push(bench)
    bench.gitHub.open({ number: PR, head: HEAD, review: 'failure' })
    for (let round = 1; round < REVIEW_ROUNDS; round += 1)
      review(bench, sha(String(round)), 'changes', `round-${round}`)
    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: DECISION, text: '[owner] keep fixing the second row, one more round', cards: [CARD] }, DECISION_EVENT_READS)
    review(bench, HEAD, 'changes', `round-${REVIEW_ROUNDS}`, [FINDING])
    bench.tick()
    bench.tick()

    expect(closedByRounds(bench.db, RULE_READS, bench.clock.now().toISOString(), 'answer', PR, HEAD)).toBe(true)
    expect(queued(bench)).toEqual([])
  })

  it('reads the continued head through clean updates and counts one round after it', () => {
    const decisions = [{ decisionId: DECISION, text: `continue-fixes PR #${PR} at ${HEAD}`, cards: [] }]
    const observedHeads = [sha('1'), HEAD, sha('d'), PUSHED, sha('c')]
    const cleanUpdates = [{ from: HEAD, to: sha('d') }]

    expect(continueFixesDecisionOf(decisions, PR, sha('d'), cleanUpdates)).toBe(DECISION)
    expect(continueFixesDecisionOf(decisions, PR, PUSHED, cleanUpdates)).toBeNull()
    expect(pushedAfterContinueFixes(decisions, PR, PUSHED, { observedHeads, cleanUpdates, changesHeads: new Set([HEAD]) })).toBe(true)
    expect(pushedAfterContinueFixes(decisions, PR, sha('d'), { observedHeads, cleanUpdates, changesHeads: new Set() })).toBe(false)
    expect(pushedAfterContinueFixes(decisions, PR, sha('c'), { observedHeads, cleanUpdates, changesHeads: new Set([PUSHED]) })).toBe(false)
    expect(pushedAfterContinueFixes(decisions, PR, sha('1'), { observedHeads, cleanUpdates, changesHeads: new Set() })).toBe(false)
    expect(pushedAfterContinueFixes(decisions, PR, sha('f'), { observedHeads, cleanUpdates, changesHeads: new Set() })).toBe(false)
  })
})
