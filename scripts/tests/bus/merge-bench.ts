import type { EventType } from '../../core/events.js'
import type { InboxLine } from '../../core/inbox.js'
import type { OverlapDeclarations } from '../../core/order/overlap.js'
import type { MergeOutcome } from '../../nodes/merge/merge-executor.js'
import type { Lease } from './bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TICK_MS } from '../../core/cadence.js'
import { readDeclarations } from '../../core/declarations.js'
import { CARD_VERIFIED, REDUCED, REVIEW_RECORDED, SHARD_USED } from '../../core/events.js'
import { ownerInboxOn, runInboxOn } from '../../core/inbox.js'
import { overlapDeclarationsOf, overlaps } from '../../core/order/overlap.js'
import { orderEventsFrom, PrOrderTick } from '../../core/order/turn.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { MAIN_FILES_CAP } from '../../ports/snapshot.js'
import { busContract, busProjections, candidateRules, cardBusOfTheBus, cardReadsOfTheBus, cardTransitions, composeBus, deriveQueuesOfTheBus, INBOX_PR_READINGS, requiredCheckAt, RULE_READS, WINDOW_SESSION_BUS, windowDecisionOfTheBus } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, latestStoredEvent, mergeReadsOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub, sha } from './github-fake.js'
import { detectMerge } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'
import { detectReview } from './review-detection.js'

const { appendEvent, leaseNext, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

export const RUN = '/shift/run-1'

export interface MergeBench {
  db: DatabaseSync
  busPath: string
  gitHub: FakeGitHub
  clock: Clock
  tick: () => void
  lease: (actor?: string) => Lease | null
  merge: (lease: Lease) => MergeOutcome
  issueShard: () => void
  close: () => void
}

type Intake = (db: DatabaseSync, clock: Clock) => () => void

type LiveNodes = (bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>) => void

const NO_NODES: LiveNodes = () => {}

function reviewAndMergeNodes(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>): void {
  detectReview(bench)
  detectMerge(bench)
}

export function liveBench(intake?: Intake): MergeBench {
  return mergeBench(intake, reviewAndMergeNodes)
}

export const BENCH_DECLARATIONS: OverlapDeclarations = overlapDeclarationsOf(readDeclarations())

export function benchOverlaps(pr: readonly string[], main: readonly string[]): boolean {
  return overlaps(pr, main, BENCH_DECLARATIONS)
}

export function benchOrderTick(db: DatabaseSync, clock: Clock): PrOrderTick {
  const events = orderEventsFrom((type, fields, after) => WINDOW_SESSION_BUS.slicesOf(db).where({ from: after + 1 }).slice(type as EventType, fields as never))
  return new PrOrderTick(busContract(), db, events, () => clock.now().toISOString(), () => BENCH_DECLARATIONS, '', () => cardReadsOfTheBus(db).openOwnerWaits())
}

function reducedOnTheFake(db: DatabaseSync, ts: string): void {
  const before = reduce(db, 'pending', busProjections())
  const through = latestStoredEvent(db).id
  const after = reduce(db, 'pending', busProjections())
  appendEvent(db, { ts, type: REDUCED, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${REDUCED}:${ts}`, payload: { through_event_id: through, applied: before.applied + after.applied, rejected: before.rejected + after.rejected }, legacy: false })
}

function benchBusTick(db: DatabaseSync, gitHub: FakeGitHub, clock: Clock): () => void {
  composeBus(db)
  const netWatch = benchNetWatch(db, gitHub.client, clock.now)
  return () => {
    if (netWatch.poll()?.kind !== 'ticked')
      return
    const ts = clock.now().toISOString()
    reducedOnTheFake(db, ts)
    deriveQueuesOfTheBus(db, ts)
  }
}

function mergeRulesOnTheFake(): ReturnType<typeof candidateRules> {
  const rules = candidateRules()
  return { ...rules, bus: mergeReadsOnFakeStore(Rejection, rules.bus.cardReads, rules) }
}

export function mergeBench(intake: Intake = () => () => {}, liveNodes: LiveNodes = NO_NODES): MergeBench {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-merge-'))
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  const busTick = benchBusTick(db, gitHub, clock)
  const seed = intake(db, clock)
  const executor = new MergeExecutor({ bus: busContract(), cards: cardTransitions(), rules: mergeRulesOnTheFake(), silentMs: SILENT_MS, db, gitHub: gitHub.client, put: gitHub.put, publish: gitHub.publish, clock: clock.now, run: RUN, overlaps: benchOverlaps, requiredCheck: () => requiredCheckAt(), windowDecision: windowDecisionOfTheBus })
  const order = benchOrderTick(db, clock)
  const tick = (): void => {
    seed()
    busTick()
    order.step()
    liveNodes({ db, gitHub, clock })
    clock.advance(TICK_MS)
  }
  tick()
  return {
    db,
    busPath,
    gitHub,
    clock,
    tick,
    lease: (actor = 'worker:merge:worker-1') => leaseNext(db, pullRequests(db), clock.now().toISOString(), 'merge', actor),
    merge: lease => executor.merge(lease),
    issueShard: () => {
      appendEvent(db, { ts: clock.now().toISOString(), type: SHARD_USED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_USED}:shard-1`, payload: { id: 'shard-1', run: RUN }, legacy: false })
    },
    close: () => {
      db.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

const MAINS_PAST_EVERY_PR = ['5', '6', '7', '8', '9'].map(sha)

export function mainMovesPastEveryPr(bench: Pick<MergeBench, 'gitHub' | 'tick'>): string {
  const next = MAINS_PAST_EVERY_PR.find(main => main > bench.gitHub.main)!
  bench.gitHub.mainFiles[next] = Array.from({ length: MAIN_FILES_CAP }, (_, at) => `docs/moved/${next.slice(0, 1)}-${at}.md`)
  bench.gitHub.main = next
  bench.tick()
  return next
}

export function cardVerified(db: DatabaseSync, ts: string, cardId: number, pr: number, verification = 'run'): void {
  appendEvent(db, { ts, type: CARD_VERIFIED, actor: 'worker:task-close:window', cardId, pr, head: null, dedupeKey: `${CARD_VERIFIED}:${cardId}:${pr}:${verification}`, payload: { path: 'cheap', pr, verification }, legacy: false })
}

export function spendReviewRounds(bench: MergeBench, pr: number, head: string): void {
  for (let round = 1; round <= RULE_READS.reviewRounds; round += 1) {
    const reviewed = round === RULE_READS.reviewRounds ? head : sha(String(round))
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: `worker:review:session-${round}`, cardId: pr + 100, pr, head: reviewed, dedupeKey: `${REVIEW_RECORDED}:round-${round}`, payload: { head: reviewed, verdict: 'changes', reviewer_session: `session-${round}`, findings: [] }, legacy: false })
  }
}

export function ownerInbox(db: DatabaseSync): InboxLine[] {
  return ownerInboxOn(cardBusOfTheBus(db), cardId => INBOX_PR_READINGS.mergedAt(db, cardId))
}

export function runInbox(db: DatabaseSync, out: (line: string) => void): number {
  return runInboxOn(cardBusOfTheBus(db), cardId => INBOX_PR_READINGS.mergedAt(db, cardId), out)
}

export function eventsOf(db: DatabaseSync, type: string): Record<string, unknown>[] {
  return db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => JSON.parse(String(row.payload)) as Record<string, unknown>)
}

export function eventCount(db: DatabaseSync): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n)
}

export function taskState(db: DatabaseSync, key: string): { state: string, lease_gen: number, failures: number } {
  return db.prepare('SELECT state, lease_gen, failures FROM tasks WHERE task_key = ?').get(key) as { state: string, lease_gen: number, failures: number }
}
