import type { GitHubPut } from '../../../ports/github.js'
import type { MergeBench } from '../merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAttachRecord } from '../../../../src/commands/attach/record.js'
import { MERGE_DONE, REVIEW_RECORDED } from '../../../core/events.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../../core/pr-live-verdict.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { Rejection } from '../../../core/stored-event.js'
import { mergeCandidates } from '../../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../../nodes/merge/merge-executor.js'
import { mergeScopeOf } from '../../../nodes/merge/merge-worker.js'
import { MERGE_NODE } from '../../../nodes/node-rows.js'
import { updateCandidates } from '../../../nodes/update/update-candidates.js'
import { recordDecision } from '../../../policy/decisions/index.js'
import { requiredCheckOf } from '../../../ports/snapshot.js'
import { windowDecisionOfTheCard } from '../../../supervisor/card-waits.js'
import { reviewCandidates } from '../../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, keyOf, MergeNodeOnFakeStore, nodeSupplyOnFakeStore, windowRequestBusOnFakeStore } from '../bus-fake.js'
import { cardBody, sha } from '../github-fake.js'
import { benchOverlaps, BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from '../merge-bench.js'
import { RULES } from '../merge-detection.js'
import { UPDATE } from '../update-detection.js'

const { reviewInputOf } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, completeTask, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const CARDS = cardTransitionsOnTheFake()
const MERGE_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(CARDS, pullRequests),
  declared: MERGE_NODE,
  scopeOf: mergeScopeOf,
  candidates: (db: DatabaseSync, ts: string) => mergeCandidates(db, ts, RULES),
  executor: MergeExecutor,
  bus: BUS_CONTRACT,
  cards: CARDS,
  rules: RULES,
  overlaps: benchOverlaps,
  requiredCheck: () => requiredCheckOf(readAttachRecord),
  windowDecision: windowDecisionOfTheCard,
  verdict: { read: firstLiveVerdict, absent: noLiveVerdictLine },
}

const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const bench of benches.splice(0))
    bench.close()
})

const COUNT_LINE = '■ 4 □ 1 · 1'
const PR = 505
const CARD = PR + 100
const DECISION = 5320
const HEAD = sha('a')

interface Line {
  bench: MergeBench
  merge: MergeNodeOnFakeStore
  ts: () => string
}

function line(): Line {
  const bench = mergeBench()
  benches.push(bench)
  const ts = (): string => bench.clock.now().toISOString()
  appendEvent(bench.db, { ts: ts(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: 1, pr: 1, head: sha('f'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('f'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  recordDecision(bench.db, { ts: ts(), decisionId: 1, text: '[owner] allow-live merge', cards: [] }, DECISION_EVENT_READS)
  const put: GitHubPut = (endpoint, fields) => bench.gitHub.put(endpoint, fields)
  const merge = new MergeNodeOnFakeStore(MERGE_WIRING, { silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, publish: bench.gitHub.publish, clock: bench.clock.now, mode: 'live', env: {}, put, session: 'merge-1', run: null })
  bench.gitHub.open({ number: PR, head: HEAD, review: 'success', files: ['docs/guide/o4-decided.md'], body: `${cardBody(PR)}\n\n${COUNT_LINE}` })
  bench.tick()
  return { bench, merge, ts }
}

async function once(node: MergeNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function merged(bench: MergeBench): number[] {
  return [...bench.gitHub.pulls.values()].filter(pull => pull.merged === true).map(pull => pull.number)
}

function stateOf(bench: MergeBench, key: string): unknown {
  return (bench.db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(key) as { state: unknown } | undefined)?.state
}

function decide(line: Line, decisionId: number): void {
  recordDecision(line.bench.db, { ts: line.ts(), decisionId, text: `[owner] card #${CARD}: read this before it merges`, cards: [CARD] }, DECISION_EVENT_READS)
}

function reviewed(line: Line): void {
  appendEvent(line.bench.db, { ts: line.ts(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-2', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${REVIEW_RECORDED}:${PR}:after-the-decision`, payload: { head: HEAD, verdict: 'pass', reviewer_session: 'reviewer-2', findings: [] }, legacy: false })
}

describe('conveyor O4: a decision scoped to a card supersedes its merge and update tasks', () => {
  it('scenario 05: after decision.recorded scope:[card] while a merge is queued with a carried pass, the PR is not merged until a review under the decision key, then merged', async () => {
    const o4 = line()
    const { bench } = o4
    const [carried] = mergeCandidates(bench.db, o4.ts(), RULES)
    expect(carried).toMatchObject({ queue: 'merge', cardId: CARD, pr: PR, head: HEAD })
    expect(keyOf(carried!)).not.toContain(':decision-')
    expect(queueTask(bench.db, o4.ts(), carried!)).toBe(true)

    decide(o4, DECISION)
    bench.tick()

    expect(stateOf(bench, keyOf(carried!))).toBe('superseded')
    expect(mergeCandidates(bench.db, o4.ts(), RULES)).toEqual([])
    expect(reviewCandidates(bench.db, o4.ts(), RULES)).toEqual([expect.objectContaining({ queue: 'review', pr: PR, head: HEAD })])
    await once(o4.merge)
    expect(merged(bench)).toEqual([])

    reviewed(o4)
    bench.tick()
    expect(mergeCandidates(bench.db, o4.ts(), RULES).map(keyOf)).toEqual([`${keyOf(carried!)}:decision-${DECISION}`])
    await once(o4.merge)

    expect(merged(bench)).toEqual([PR])
    expect(eventsOf(bench.db, MERGE_DONE)).toEqual([expect.objectContaining({ task_key: `${keyOf(carried!)}:decision-${DECISION}` })])
  })

  it('a review the card\'s head completed before the decision is queued again under it, once', () => {
    const o4 = line()
    const { bench } = o4
    const { body_sha: prBody } = bench.db.prepare('SELECT body_sha FROM prs WHERE pr = ?').get(PR) as { body_sha: string }
    const review = { queue: 'review' as const, cardId: CARD, pr: PR, head: HEAD, input: reviewInputOf(prBody, null) }
    queueTask(bench.db, o4.ts(), review)
    const lease = leaseNext(bench.db, pullRequests(bench.db), o4.ts(), 'review', 'worker:review:reviewer-1')!
    completeTask(bench.db, CARDS, o4.ts(), lease, [])
    expect(stateOf(bench, keyOf(review))).toBe('completed')

    decide(o4, DECISION)
    bench.tick()
    expect(stateOf(bench, keyOf(review))).toBe('queued')
    const again = leaseNext(bench.db, pullRequests(bench.db), o4.ts(), 'review', 'worker:review:reviewer-1')!
    completeTask(bench.db, CARDS, o4.ts(), again, [])
    bench.tick()
    expect(stateOf(bench, keyOf(review))).toBe('completed')

    reviewed(o4)
    bench.tick()
    expect(stateOf(bench, keyOf(review))).toBe('completed')
    const afterThePass = reviewCandidates(bench.db, o4.ts(), RULES).filter(task => task.pr === PR)
    expect(afterThePass.map(keyOf)).toEqual([keyOf(review)])
    expect(afterThePass.map(task => queueTask(bench.db, o4.ts(), task))).toEqual([false])
    expect(stateOf(bench, keyOf(review))).toBe('completed')
  })

  it('an update task carries the latest decision naming its card, and a later one supersedes it', () => {
    const o4 = line()
    const { bench } = o4
    decide(o4, DECISION)
    const update = { queue: 'update' as const, cardId: CARD, pr: PR, head: HEAD, decision: DECISION }
    expect(queueTask(bench.db, o4.ts(), update)).toBe(true)
    bench.tick()
    expect(stateOf(bench, keyOf(update))).toBe('queued')

    decide(o4, DECISION + 1)
    bench.tick()

    expect(stateOf(bench, keyOf(update))).toBe('superseded')
    expect(updateCandidates(bench.db, o4.ts(), UPDATE).every(task => task.decision === DECISION + 1)).toBe(true)
  })
})
