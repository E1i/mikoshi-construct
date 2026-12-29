import type { HeadReading } from '../../nodes/review/reachability.js'
import type { DepthSources, ReviewDepth, ReviewPlan, ReviewPlanner } from '../../nodes/review/review-depth.js'
import type { CardBodyOf } from '../../nodes/review/review-worker.js'
import type { LeftoverTree, Reviewer, TreeTools } from '../../nodes/review/reviewer.js'
import type { ChangedFile } from '../../policy/morse/rules.js'
import type { ReviewStatus, StatusPublisher } from '../../ports/github-status.js'
import type { GitHub } from '../../ports/github.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { Poll } from '../../ports/netwatch.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { Heartbeat, SessionMeasure } from '../../supervisor/heartbeat.js'
import type { Lease, ReviewNodePartsOnFakeStore as ReviewNodeParts, ReviewRunOnFakeStore as ReviewRun, WorkerPartsOnFakeStore as WorkerParts } from './bus-fake.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import * as prs from '../../core/pr/pr-readings.js'
import { verdictRecordsOf } from '../../core/repositories/pull-request-repository.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { shadowReading } from '../../core/session/report.js'
import { importJournal as importJournalOn } from '../../intake/import.js'
import { intakeWritesOf } from '../../intake/intake-repository.js'
import { REVIEW_NODE } from '../../nodes/node-rows.js'
import { recordForeignDivergences } from '../../nodes/review/divergence-alarm.js'
import { UNREACHED_FINDING_HEAD } from '../../nodes/review/reachability.js'
import { fullReview, planReview } from '../../nodes/review/review-depth.js'
import { recordLeftovers, REVIEW_RULES_VERSION, ReviewExecutor } from '../../nodes/review/review-executor.js'
import { BUS_FINDINGS_LINE, reviewPrompt } from '../../nodes/review/review-prompt.js'
import { GIT_TREE_TOOLS, ReviewTrees } from '../../nodes/review/review-trees.js'
import * as reviewWorker from '../../nodes/review/review-worker.js'
import { claudeReviewer, ReviewFailed } from '../../nodes/review/reviewer.js'
import { classify } from '../../policy/morse/rules.js'
import { instructionShaOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { withinTouches } from '../../policy/touch-scope.js'
import { GhBudgetWindow, GhFailed, ghPort } from '../../ports/gh.js'
import { cardIdOfDescription, prBodySha } from '../../ports/identifier-shapes.js'
import { pollLine } from '../../ports/netwatch.js'
import { clientInvocation } from '../../ports/session.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { derivedQueues, reviewCandidates } from '../../supervisor/derive-queues.js'
import { measureCardSession } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { busTickOver } from './bound-run.js'
import { recordHeartbeatOn } from './bound-supervisor.js'
import { answererBusOnFakeStore, busCardBodyOnFakeStore, busOnFakeStore, dryRunOnFakeStore, eventsStampOnFakeStore, keyOf, LEASE_MS, netWatchBusOnFakeStore, nodeSupplyOnFakeStore, readOnlyPortOnFakeStore, registerFakeQueueFunctions, RENEW_MS, reportBusOnFakeStore, reviewExecutorBusOnFakeStore, ReviewNodeOnFakeStore, ReviewWorkerOnFakeStore, runReviewOnFakeStore, sparingLiveLeasesOnFakeStore, FakeStaleLease as StaleLease, startReviewWorkersOnFakeStore, supervisorDbOnFakeStore, taskKey } from './bus-fake.js'
import { cardBody, Clock, FakeGitHub, sha } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake as cardTransitions, ownerInbox, projectionsOnTheFake } from './merge-bench.js'
import { candidatesOnTheFake, queuePassOnTheFake } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'
import { detectReview, earlierVerdictOf, reviewReadingsOnTheFake, reviewStartOnTheFake } from './review-detection.js'

const { all: pullRequests } = prs
const { ghNotePr, gitHubPrBody, reviewIsolationCommand, reviewMode, reviewsDir, ShadowNotClean, stepLine } = reviewWorker
const { appendEvent, completeTask, expireLeases, failTask, leaseNext, openBus, projectionDump, queueTaskWithin, reduce, renewLease } = busOnFakeStore(DatabaseSync, Rejection)
const STAMP = eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} })
const PROJECTIONS = projectionsOnTheFake()
const REPORTED_PROJECTIONS = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }
const busProjections = (): typeof REPORTED_PROJECTIONS => REPORTED_PROJECTIONS
const IMPORT_BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const CARDS = cardTransitions()
const { heartbeats: HEARTBEAT_BUS } = answererBusOnFakeStore(DatabaseSync, Rejection, CARDS.bus)
const portAt = readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly)
const TICK_BUS = {
  supervisor: supervisorDbOnFakeStore(DatabaseSync, Rejection, STAMP),
  compose: (db: DatabaseSync): DatabaseSync => {
    registerFakeQueueFunctions(Rejection, db, prs.mergedCards)
    return db
  },
  deriveQueues: (db: DatabaseSync, ts: string) => derivedQueues(queuePassOnTheFake(db), ts),
  pollLine: (poll: { kind: string }) => pollLine(poll as Poll),
}

function refuseWhatIsNotClean(problems: string[]): void {
  if (problems.length > 0)
    throw new ShadowNotClean(problems)
}

const EXECUTOR_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)

const REVIEW_WIRING = {
  rejection: Rejection,
  supply: { ...nodeSupplyOnFakeStore(CARDS, pullRequests), timers: globalThis },
  declared: REVIEW_NODE,
  scopeOf: reviewWorker.reviewScopeOf,
  candidates: (db: DatabaseSync, ts: string) => reviewCandidates(candidatesOnTheFake(db), ts),
  review: { rejection: Rejection, bus: EXECUTOR_BUS, executor: ReviewExecutor, cards: CARDS, pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard: reviewWorker.decisionsOnTheCard, textSha },
  lineOf: stepLine,
  gate: (db: DatabaseSync, actor: string, ts: string) => {
    const { problems, foreign } = shadowReading(db, REPORTED_PROJECTIONS, reviewWorker.REVIEW_READS)
    recordForeignDivergences(reviewReadingsOnTheFake(db), actor, ts, foreign)
    refuseWhatIsNotClean(problems)
  },
  recordLeftovers,
}
const RUN_WIRING = { node: REVIEW_WIRING, open: openBus, stamp: STAMP, silentMs: SILENT_MS, portAt, failed: ReviewFailed, worker: reviewWorker, shapes: { cardIdOfDescription, prBodySha } }

class ReviewNode extends ReviewNodeOnFakeStore {
  constructor(parts: ReviewNodeParts) {
    super(REVIEW_WIRING, parts)
  }
}

class ReviewWorker extends ReviewWorkerOnFakeStore {
  constructor(parts: WorkerParts) {
    super(REVIEW_WIRING.review, parts)
  }
}

function startReviewWorkers(parts: WorkerParts, slots: number): ReviewWorkerOnFakeStore[] {
  return startReviewWorkersOnFakeStore(REVIEW_WIRING.review, db => refuseWhatIsNotClean(shadowReading(db, REPORTED_PROJECTIONS).problems), parts, slots)
}

async function runReview(argv: string[], run: ReviewRun): Promise<number> {
  return runReviewOnFakeStore(RUN_WIRING, argv, run)
}

async function dryRun(gitHub: GitHub, reviewer: Reviewer, plan: ReviewPlanner, pr: number, cardBodyOf?: CardBodyOf): Promise<string[]> {
  return dryRunOnFakeStore(RUN_WIRING, { gitHub, reviewer, plan, pr, cardBodyOf })
}

function busCardBody(busPath: string): CardBodyOf {
  return busCardBodyOnFakeStore(Rejection, portAt, busPath)
}

function sparingLiveLeases(busPath: string, tools: TreeTools): TreeTools {
  return sparingLiveLeasesOnFakeStore(Rejection, portAt, busPath, tools)
}

function importJournal(db: DatabaseSync, journal: string): void {
  importJournalOn(intakeWritesOf(db, IMPORT_BUS), journal)
}

function recordHeartbeat(db: DatabaseSync, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  recordHeartbeatOn(HEARTBEAT_BUS, db, ts, beat, measure)
}

const DRY_RUN_ACTOR = 'worker:review:dry-run'
const TREE_LEFT = 'tree_left'

const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })

const roots: string[] = []
const WRITING_TRANSCRIPT = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'planted.txt' } }] } })}\n`

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Bench {
  db: DatabaseSync
  busPath: string
  gitHub: FakeGitHub
  clock: Clock
  statuses: ReviewStatus[]
  tick: () => void
  worker: (reviewer: Reviewer, publish?: StatusPublisher, plan?: ReviewPlanner, clearLeftovers?: () => LeftoverTree[]) => ReviewWorker
}

const fixedPlan: ReviewPlanner = () => fullReview('a fixed plan')

function setUp(): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-review-worker-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  const busTick = busTickOver(TICK_BUS, db, busProjections(), benchNetWatch(db, gitHub.client, clock.now), clock.now)
  const statuses: ReviewStatus[] = []
  const posted: StatusPublisher = (status) => {
    statuses.push(status)
    const pull = [...gitHub.pulls.values()].find(candidate => candidate.head === status.commit)
    if (pull !== undefined)
      pull.review = status.state
  }
  return {
    db,
    busPath,
    gitHub,
    clock,
    statuses,
    tick: () => {
      busTick.run()
      detectReview({ db, gitHub, clock })
      clock.advance(TICK_MS)
    },
    worker: (reviewer, publish = posted, plan = fixedPlan, clearLeftovers) => new ReviewWorker({ silentMs: SILENT_MS, db, gitHub: gitHub.client, publish, reviewer, plan, clock: clock.now, session: 'worker-1', clearLeftovers, isolation: sandboxed }),
  }
}

const reviewing = (session = 'reviewer-1', verdict: 'pass' | 'changes' = 'pass'): Reviewer => async () => ({ verdict, findings: verdict === 'pass' ? [] : ['a finding'], session })

const unreachable: StatusPublisher = () => {
  throw new Error('gh api: HTTP 502 Bad Gateway')
}

const review = (pr: number, head = sha('a')): string => taskKey({ queue: 'review', cardId: pr + 100, pr, head, input: { prBody: prBodySha(cardBody(pr)), cardBody: null } })

function task(db: DatabaseSync, key: string): { state: string, lease_gen: number, failures: number } {
  return db.prepare('SELECT state, lease_gen, failures FROM tasks WHERE task_key = ?').get(key) as { state: string, lease_gen: number, failures: number }
}

function events(db: DatabaseSync, type: string): Record<string, unknown>[] {
  return db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => JSON.parse(String(row.payload)) as Record<string, unknown>)
}

const cleanTree: Pick<TreeTools, 'prepare' | 'state'> = { prepare: () => {}, state: () => ({ head: sha('a'), status: [] }) }

function gitRun(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function oneCommitRepo(root: string): { repo: string, head: string } {
  const repo = path.join(root, 'repo')
  mkdirSync(repo)
  gitRun(repo, 'init', '-q')
  writeFileSync(path.join(repo, 'a.txt'), 'a\n')
  gitRun(repo, 'add', 'a.txt')
  gitRun(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'a')
  return { repo, head: gitRun(repo, 'rev-parse', 'HEAD').trim() }
}

function localTrees(onGit: (args: string[]) => void = () => {}): TreeTools {
  return {
    ...GIT_TREE_TOOLS,
    prepare: () => {},
    git: (cwd, args) => {
      onGit(args)
      if (args[0] !== 'fetch')
        GIT_TREE_TOOLS.git(cwd, args)
    },
  }
}

function eventCount(db: DatabaseSync): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n)
}

function expectReplayIdentical(db: DatabaseSync): void {
  const live = projectionDump(db)
  reduce(db, 'pending', busProjections())
  expect(projectionDump(db)).toBe(live)
}

describe('review worker', () => {
  it('a pass is recorded as a success review status on the leased head', async () => {
    const { db, gitHub, statuses, tick, worker } = setUp()
    gitHub.open({ number: 939 })
    tick()

    expect(await worker(reviewing()).step()).toEqual({ kind: 'recorded', taskKey: review(939), verdict: 'pass', depth: 'full' })
    expect(statuses.map(status => status.state)).toEqual(['success'])
    expect(events(db, 'review.recorded')).toEqual([{ head: sha('a'), card_body: null, verdict: 'pass', rules_version: REVIEW_RULES_VERSION, depth: 'full', depth_why: 'a fixed plan', review_ms: 0, reviewer_session: 'reviewer-1', findings: [], isolation: 'full', isolationGaps: [] }])
    expectReplayIdentical(db)
    db.close()
  })

  it('review.recorded and its review.log line carry the model the review session ran', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 941 })
    tick()
    const ran: Reviewer = async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1', model: 'claude-haiku-5-5' })

    const step = await worker(ran).step()
    expect(step).toEqual({ kind: 'recorded', taskKey: review(941), verdict: 'pass', depth: 'full', model: 'claude-haiku-5-5' })
    expect(stepLine(step)).toBe(`[bus:review] ${review(941)}: pass recorded, review depth full, model claude-haiku-5-5`)
    expect(events(db, 'review.recorded')).toEqual([{ head: sha('a'), card_body: null, verdict: 'pass', rules_version: REVIEW_RULES_VERSION, depth: 'full', depth_why: 'a fixed plan', review_ms: 0, reviewer_session: 'reviewer-1', model: 'claude-haiku-5-5', findings: [], isolation: 'full', isolationGaps: [] }])
    expectReplayIdentical(db)
    db.close()
  })

  it('a changes verdict is recorded as a review status on the leased head and as review.recorded', async () => {
    const { db, gitHub, statuses, tick, worker } = setUp()
    gitHub.open({ number: 940 })
    tick()

    expect(await worker(reviewing('reviewer-1', 'changes')).step()).toEqual({ kind: 'recorded', taskKey: review(940), verdict: 'changes', depth: 'full' })
    expect(statuses).toEqual([{ commit: sha('a'), state: 'failure', context: 'review', description: 'review verdict changes for card #1040 by reviewer-1' }])
    expect(events(db, 'review.recorded')).toEqual([{ head: sha('a'), card_body: null, verdict: 'changes', rules_version: REVIEW_RULES_VERSION, depth: 'full', depth_why: 'a fixed plan', review_ms: 0, reviewer_session: 'reviewer-1', findings: ['a finding'], isolation: 'full', isolationGaps: [] }])
    expect(task(db, review(940))).toEqual({ state: 'completed', lease_gen: 1, failures: 0 })

    tick()
    expect(await worker(reviewing()).step()).toEqual({ kind: 'idle' })
    expectReplayIdentical(db)
    db.close()
  })

  it('a lease with a stale lease_gen cannot complete', () => {
    const { db, gitHub, clock, tick } = setUp()
    gitHub.open({ number: 941 })
    tick()
    const old = leaseNext(db, pullRequests(db), clock.now().toISOString(), 'review', 'worker:review:old')!
    clock.advance(LEASE_MS + 1)
    expect(expireLeases(db, cardTransitions(), clock.now().toISOString(), SILENT_MS)).toEqual([review(941)])
    const current = leaseNext(db, pullRequests(db), clock.now().toISOString(), 'review', 'worker:review:new')!
    expect([old.leaseGen, current.leaseGen]).toEqual([1, 2])

    const before = eventCount(db)
    const ts = clock.now().toISOString()
    expect(() => completeTask(db, cardTransitions(), ts, old, [])).toThrow(StaleLease)
    expect(() => renewLease(db, ts, old)).toThrow(StaleLease)
    expect(() => failTask(db, cardTransitions(), ts, old, { reason: 'stale_head', withdraw: false }, SILENT_MS)).toThrow(StaleLease)
    expect(eventCount(db)).toBe(before)
    expect(task(db, review(941))).toEqual({ state: 'leased', lease_gen: 2, failures: 1 })

    completeTask(db, cardTransitions(), ts, current, [])
    expect(task(db, review(941)).state).toBe('completed')
    expectReplayIdentical(db)
    db.close()
  })

  it('a verdict is not recorded when the head moved since the lease', async () => {
    const { db, gitHub, statuses, tick, worker } = setUp()
    gitHub.open({ number: 942 })
    tick()
    const moving: Reviewer = async () => {
      gitHub.open({ number: 942, head: sha('b') })
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    const step = await worker(moving).step()
    expect(step).toMatchObject({ kind: 'denied', taskKey: review(942), denial: { kind: 'technical', reason: 'stale_head' }, next: 'superseded' })
    expect(statuses).toEqual([])
    expect(events(db, 'review.recorded')).toEqual([])

    tick()
    expect(task(db, review(942)).state).toBe('superseded')
    expect(task(db, review(942, sha('b'))).state).toBe('queued')
    expectReplayIdentical(db)
    db.close()
  })

  it('the reviewer session may not be the author session', async () => {
    const { db, gitHub, clock, statuses, tick, worker } = setUp()
    gitHub.open({ number: 943 })
    tick()
    appendEvent(db, { ts: clock.now().toISOString(), type: 'card.started', actor: 'worker:launch:author-1', cardId: 1043, pr: null, head: null, dedupeKey: 'card.started:1043', payload: { session: 'author-1' }, legacy: false })
    importJournal(db, JSON.stringify({ event: 'path', task: '1043', card: { id: 1043 }, sessions: [{ id: 'author-2' }] }))
    expect(verdictRecordsOf(db, EXECUTOR_BUS).authorSessions(1043)).toEqual(new Set(['author-1', 'author-2']))

    const step = await worker(reviewing('author-2')).step()
    expect(step).toMatchObject({ kind: 'denied', denial: { kind: 'authority', rule: 'reviewer_is_author' }, next: 'withdrawn' })
    expect(statuses).toEqual([])
    expect(task(db, review(943)).state).toBe('withdrawn')
    expect(ownerInbox(db)).toHaveLength(1)
    expect(await worker(reviewing('reviewer-1')).step()).toEqual({ kind: 'idle' })
    db.close()
  })

  it('a technical denial requeues the task and writes nothing to the owner inbox', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 944 })
    tick()

    expect(await worker(reviewing(), unreachable).step()).toMatchObject({ kind: 'denied', denial: { kind: 'technical', reason: 'github_error' }, next: 'queued' })
    expect(task(db, review(944))).toEqual({ state: 'queued', lease_gen: 1, failures: 1 })
    expect(events(db, 'policy.denied')).toMatchObject([{ command: 'record_verdict', kind: 'technical', reason: 'github_error' }])

    const unready: Reviewer = async () => {
      gitHub.pulls.get(944)!.required = 'pending'
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }
    expect(await worker(unready).step()).toMatchObject({ kind: 'denied', denial: { kind: 'technical', reason: 'ci_not_ready' }, next: 'queued' })
    expect(ownerInbox(db)).toEqual([])
    expectReplayIdentical(db)
    db.close()
  })

  it('three failures in a row stop the card with fault and raise a board alarm', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 945 })
    tick()
    const failing = worker(reviewing(), unreachable)

    for (const next of ['queued', 'queued', 'stopped'])
      expect(await failing.step()).toMatchObject({ kind: 'denied', next })
    expect(task(db, review(945))).toEqual({ state: 'stopped', lease_gen: 3, failures: 3 })
    expect(events(db, 'card.stopped')).toEqual([{ reason: 'fault', detail: `3 failures in a row on ${review(945)}, the last: github_error` }])
    expect(events(db, 'board.alarm')).toMatchObject([{ task_key: review(945), reason: 'fault', failures: 3 }])
    expect(ownerInbox(db)).toEqual([])
    expect(await failing.step()).toEqual({ kind: 'idle' })
    tick()
    expect(await failing.step()).toEqual({ kind: 'idle' })
    expectReplayIdentical(db)
    db.close()
  })

  it('no timer renews the lease while the review runs; the session heartbeat does', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { db, gitHub, clock, tick, worker } = setUp()
    gitHub.open({ number: 946 })
    tick()
    let finish: () => void = () => {}
    const slow: Reviewer = async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    const step = worker(slow).step()
    for (let beat = 0; beat < 2; beat += 1) {
      clock.advance(RENEW_MS)
      await vi.advanceTimersByTimeAsync(RENEW_MS)
    }
    expect(events(db, 'task.renewed')).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    const { card_id: card, task_key: taskKey, lease_gen: leaseGen } = db.prepare('SELECT card_id, task_key, lease_gen FROM tasks').get() as { card_id: number, task_key: string, lease_gen: number }
    recordHeartbeat(db, clock.now().toISOString(), { card, pr: 946, head: sha('a'), step: 'review', session: 'reviewer-1', lease: { taskKey, leaseGen } }, measureCardSession(claudeClient, {}))
    expect((db.prepare('SELECT lease_until FROM tasks').get() as { lease_until: string }).lease_until).toBe(new Date(clock.ms + LEASE_MS).toISOString())
    finish()
    expect(await step).toMatchObject({ kind: 'recorded' })
    expectReplayIdentical(db)
    db.close()
  })

  it('the worker refuses to start while the replay of the projection is not clean', () => {
    const { db, gitHub, clock, tick } = setUp()
    const parts = { silentMs: SILENT_MS, db, gitHub: gitHub.client, publish: unreachable, reviewer: reviewing(), plan: fixedPlan, clock: clock.now, session: 'worker-1', isolation: sandboxed }
    gitHub.open({ number: 947 })
    tick()
    expect(startReviewWorkers(parts, 3).map(worker => worker.actor)).toEqual(['worker:review:worker-1-1', 'worker:review:worker-1-2', 'worker:review:worker-1-3'])

    db.prepare(`INSERT INTO events (ts, type, actor, pr, head, dedupe_key, payload) VALUES (?, 'pr.observed', 'netwatch', 947, ?, 'pr:947:unreduced', ?)`)
      .run(clock.now().toISOString(), sha('d'), JSON.stringify({ base: 'main', head: sha('d'), mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }))
    expect(startReviewWorkers(parts, 1).map(worker => worker.actor)).toEqual(['worker:review:worker-1-1'])

    db.prepare(`UPDATE prs SET state = 'closed' WHERE pr = 947`).run()
    expect(() => startReviewWorkers(parts, 1)).toThrow(ShadowNotClean)
    expect(() => startReviewWorkers(parts, 1)).toThrow(/replay byte-diff: prs 947: state live "closed", replay "open"/)
    db.close()
  })

  it('a note on a pull request goes through the gh port, and a refusal of the port is thrown', () => {
    const spawned: { args: string[], input?: string }[] = []
    const port = ghPort({ spawn: (_command, args, options) => {
      spawned.push({ args, input: options.input })
      return { status: 0, stdout: 'the body\n', stderr: '' }
    }, pause: () => {}, budget: new GhBudgetWindow({ calls: 2, windowMs: 1000 }, () => 0) })

    ghNotePr('/repo', port)(970, 'a note')

    expect(spawned).toEqual([{ args: ['pr', 'view', '970', '--json', 'body', '-q', '.body'], input: undefined }, { args: ['pr', 'edit', '970', '--body-file', '-'], input: 'the body\n\na note\n' }])
    expect(() => ghNotePr('/repo', port)(970, 'a note')).toThrow(GhFailed)
  })

  it('review starts from the prs projection with no GitHub call', async () => {
    const { db, gitHub, clock, tick } = setUp()
    gitHub.open({ number: 961 })
    tick()
    gitHub.open({ number: 961, head: sha('c') })
    gitHub.open({ number: 962 })
    gitHub.failing = true
    const before = gitHub.calls.length
    const callsAtStart: number[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      if (String(line).includes('the review node worker:review:node-1 takes the review queue'))
        callsAtStart.push(gitHub.calls.length - before)
    })
    const parts = { silentMs: SILENT_MS, db, gitHub: gitHub.client, publish: unreachable, reviewer: reviewing(), plan: fixedPlan, clock: clock.now, session: 'node-1', isolation: sandboxed }
    const controller = new AbortController()

    await new ReviewNode({ ...parts, mode: 'shadow', env: {} }).run({ pause: async () => controller.abort(), signal: controller.signal })
    const workerCalls = gitHub.calls.length
    expect(startReviewWorkers(parts, 1)).toHaveLength(1)

    expect(callsAtStart).toEqual([0])
    expect(gitHub.calls).toHaveLength(workerCalls)
    db.close()
  })

  describe('a divergence on a table the review node does not read', () => {
    const insertRole = (db: DatabaseSync): void => {
      const eventId = Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
      db.prepare(`INSERT INTO roles (role, handoff, status, reason, state, event_id) VALUES ('window', 'miko.md', 'CONTINUE', 'context', 'idle', ?)`).run(eventId)
    }
    const startOnce = async (bench: Bench): Promise<string[]> => {
      const printed = vi.spyOn(console, 'log').mockImplementation(() => {})
      const node = new ReviewNode({ silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, publish: unreachable, reviewer: reviewing(), plan: fixedPlan, clock: bench.clock.now, session: 'node-1', mode: 'shadow', env: {}, isolation: sandboxed })
      const controller = new AbortController()
      await node.run({ pause: async () => controller.abort(), signal: controller.signal })
      const lines = printed.mock.calls.map(call => String(call[0]))
      printed.mockRestore()
      return lines
    }
    const divergent = (): Bench => {
      const bench = setUp()
      bench.tick()
      insertRole(bench.db)
      return bench
    }

    it('a roles divergence raises one alarm and the review node still starts', async () => {
      const bench = divergent()

      const lines = await startOnce(bench)

      expect(events(bench.db, 'board.alarm')).toMatchObject([{ reason: 'foreign-divergence', detail: 'replay byte-diff: roles window: live only' }])
      expect(lines.some(line => line.includes('the review node worker:review:node-1 takes the review queue'))).toBe(true)
      bench.db.close()
    })

    it('a second check of the same divergence adds no event and no alarm', async () => {
      const bench = divergent()
      await startOnce(bench)
      const divergenceEvents = (): number => events(bench.db, 'board.alarm').length + events(bench.db, 'board.alarm.cleared').length
      const before = divergenceEvents()

      await startOnce(bench)

      expect(divergenceEvents()).toBe(before)
      expect(events(bench.db, 'board.alarm')).toHaveLength(1)
      bench.db.close()
    })

    it('a divergence that is gone clears its alarm with an event', async () => {
      const bench = divergent()
      await startOnce(bench)
      const [alarm] = events(bench.db, 'board.alarm')

      bench.db.prepare(`DELETE FROM roles WHERE role = 'window'`).run()
      await startOnce(bench)
      expect(events(bench.db, 'board.alarm.cleared')).toEqual([{ reason: 'foreign-divergence', digest: alarm!.digest, alarm: `board.alarm:foreign-divergence:${String(alarm!.digest)}:0` }])

      await startOnce(bench)
      expect(events(bench.db, 'board.alarm.cleared')).toHaveLength(1)

      insertRole(bench.db)
      await startOnce(bench)
      expect(events(bench.db, 'board.alarm')).toHaveLength(2)
      bench.db.close()
    })
  })

  it('review reads the card from bus.db with GitHub offline', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const card = '#1065 a-card-held-by-the-bus [implement/netwatch/S/cheap/auto] · depends — · blocks —\n\nThe card text the bus holds.\n'
    appendEvent(db, { ts: '2026-10-20T10:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:s1', cardId: 1065, pr: null, head: null, dedupeKey: 'admitted-1065', payload: { card: 1065, lane: 'lane-1', text: card, textSha: textSha(card) }, legacy: false })
    gitHub.open({ number: 965 })
    tick()
    const prompts: string[] = []
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees('/repo', path.join(tmpdir(), 'bus-review-card'), { git: () => {}, worktrees: () => [], ...cleanTree }), reviewStartOnTheFake(), async (params) => {
      gitHub.failing = true
      prompts.push(params.prompt)
      throw new Error('stop after the spawn')
    })

    await worker(reviewer).step()

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(`<card>\n${card.trimEnd()}\n</card>`)
    expect(prompts[0]).toContain('do not read the card from GitHub')
    expect(prompts[0]).not.toContain('pull request description')
    db.close()
  })

  it('a review prompt carries the card body its task key names', async () => {
    const { db, gitHub, clock, tick, worker } = setUp()
    const older = '#1067 a-card-amended [implement/netwatch/S/cheap/auto] · depends — · blocks —\n\nThe body before the amend.\n'
    const newer = '#1067 a-card-amended [implement/netwatch/S/cheap/auto] · depends — · blocks —\n\nThe body after the amend.\n'
    const admit = (text: string, bodySha: string): void => {
      appendEvent(db, { ts: clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:s1', cardId: 1067, pr: null, head: null, dedupeKey: `admitted-1067-${bodySha}`, payload: { card: 1067, lane: 'lane-1', text, textSha: textSha(text), bodySha }, legacy: false })
    }
    admit(older, 'aaaa1111bbbb2222')
    gitHub.open({ number: 967 })
    tick()
    admit(newer, 'cccc3333dddd4444')
    const ts = clock.now().toISOString()
    const amended = reviewCandidates(candidatesOnTheFake(db), ts).find(candidate => candidate.pr === 967)!
    queueTaskWithin(db, ts, amended)
    const prompts: string[] = []
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees('/repo', path.join(tmpdir(), 'bus-review-keyed-card'), { git: () => {}, worktrees: () => [], ...cleanTree }), reviewStartOnTheFake(), async (params) => {
      prompts.push(params.prompt)
      throw new Error('stop after the spawn')
    })

    await worker(reviewer).stepOn(keyOf(amended))

    expect(keyOf(amended)).toMatch(/:card-body-cccc3333dddd4444$/)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(`<card>\n${newer.trimEnd()}\n</card>`)
    expect(prompts[0]).not.toContain('The body before the amend.')
    db.close()
  })

  it('a review of a card the bus holds no body for falls back to the pull request description', () => {
    const lease: Lease = { taskKey: review(966), queue: 'review', cardId: 1066, pr: 966, head: sha('a'), leaseGen: 1, actor: 'worker:review:w' }
    expect(reviewPrompt(claudeClient, lease, fixedPlan(lease, null), '/t', '/v.json')).toContain('the first line of the pull request description')
    expect(reviewPrompt(claudeClient, lease, fixedPlan(lease, null), '/t', '/v.json')).not.toContain('<card>')
  })

  it('a review with no runtime isolation is refused', async () => {
    const { db, gitHub, statuses, tick, clock } = setUp()
    gitHub.open({ number: 960 })
    tick()
    const reviewer = vi.fn<Reviewer>(async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' }))
    const unconfined: IsolationReader = () => ({ level: 'none', why: 'sandbox.enabled is not true' })
    const worker = new ReviewWorker({ silentMs: SILENT_MS, db, gitHub: gitHub.client, publish: () => {}, reviewer, plan: fixedPlan, clock: clock.now, session: 'worker-1', isolation: unconfined })

    const step = await worker.step()
    expect(step).toMatchObject({ kind: 'denied', taskKey: review(960), denial: { kind: 'technical', reason: 'no_isolation' }, next: 'queued' })
    expect(reviewer).not.toHaveBeenCalled()
    expect(statuses).toEqual([])
    expect(events(db, 'review.recorded')).toEqual([])
    expect(events(db, 'policy.denied')).toMatchObject([{ command: 'record_verdict', kind: 'technical', reason: 'no_isolation' }])
    expect(task(db, review(960))).toMatchObject({ state: 'queued', failures: 0 })
    expectReplayIdentical(db)
    db.close()
  })

  it('a review whose client is refused starts no reviewer, and its task is released with no failure counted', async () => {
    const { db, gitHub, tick, clock } = setUp()
    gitHub.open({ number: 960 })
    tick()
    const reviewer = vi.fn<Reviewer>(async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' }))
    const worker = new ReviewWorker({ silentMs: SILENT_MS, db, gitHub: gitHub.client, publish: () => {}, reviewer, plan: fixedPlan, clock: clock.now, session: 'worker-1', isolation: sandboxed, clientRefusal: () => 'no client adapter for id "x"' })

    const step = await worker.step()
    expect(step).toMatchObject({ kind: 'denied', taskKey: review(960), denial: { kind: 'technical', reason: 'client_refused', detail: expect.stringContaining('no client adapter for id "x"') as unknown }, next: 'queued' })
    expect(reviewer).not.toHaveBeenCalled()
    expect(events(db, 'policy.denied')).toMatchObject([{ command: 'record_verdict', kind: 'technical', reason: 'client_refused' }])
    expect(task(db, review(960))).toMatchObject({ state: 'queued', failures: 0 })
    db.close()
  })

  it('a review under a partial sandbox records the level and its gap', async () => {
    const { db, gitHub, tick, clock } = setUp()
    gitHub.open({ number: 962 })
    tick()
    const gap = 'sandbox.excludedCommands names docker; they run outside the sandbox'
    const partial: IsolationReader = () => ({ level: 'partial', mechanism: 'claude-code-sandbox', gaps: [gap] })
    const worker = new ReviewWorker({ silentMs: SILENT_MS, db, gitHub: gitHub.client, publish: () => {}, reviewer: reviewing(), plan: fixedPlan, clock: clock.now, session: 'worker-1', isolation: partial })

    expect(await worker.step()).toMatchObject({ kind: 'recorded', taskKey: review(962) })
    expect(events(db, 'review.recorded')).toMatchObject([{ isolation: 'partial', isolationGaps: [gap] }])
    expectReplayIdentical(db)
    db.close()
  })

  it('a dry run with no runtime isolation starts no reviewer', async () => {
    const { busPath, gitHub } = setUp()
    gitHub.open({ number: 961 })
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reviewer = vi.fn<Reviewer>(async () => ({ verdict: 'pass', findings: [], session: 'reviewer-dry' }))
    const run: ReviewRun = {
      busPath,
      isolation: () => ({ level: 'none', why: 'sandbox.enabled is not true' }),
      gitHub: gitHub.client,
      publish: () => {},
      reviewer,
      plan: fixedPlan,
      session: 'main-1',
      slots: 1,
      pause: async () => {},
      clearLeftovers: () => [],
    }

    expect(await runReview(['--dry-run', '961'], run)).toBe(1)
    expect(reviewer).not.toHaveBeenCalled()
    expect(String(failed.mock.calls[0]?.[0])).toMatch(/no runtime isolation: .*; nothing reviewed$/)
  })

  it('a dry run prints the review and writes nothing to the bus or GitHub', async () => {
    const { db, busPath, gitHub, statuses, tick } = setUp()
    importJournal(db, JSON.stringify({ event: 'intake', task: '1049', card: '#1049 a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —', confirmation: 'auto', corrections: [], bodySha: '0123abcd4567ef89', source: 'admit', ts: '2026-10-11T14:00:00.000Z' }))
    gitHub.open({ number: 949 })
    tick()
    gitHub.open({ number: 949, head: sha('e') })
    const before = { events: eventCount(db), tasks: projectionDump(db) }
    gitHub.calls.length = 0
    const leases: Lease[] = []
    const reviewer: Reviewer = async (lease) => {
      leases.push(lease)
      return { verdict: 'changes', findings: ['the first finding', 'the second finding'], session: 'reviewer-dry' }
    }

    const lines = await dryRun(gitHub.client, reviewer, fixedPlan, 949, busCardBody(busPath))
    const queued = taskKey({ queue: 'review', cardId: 1049, pr: 949, head: sha('e'), input: { prBody: prBodySha(cardBody(949)), cardBody: '0123abcd4567ef89' } })
    expect(leases).toEqual([{ taskKey: queued, queue: 'review', cardId: 1049, pr: 949, head: sha('e'), leaseGen: 0, actor: DRY_RUN_ACTOR }])
    expect(lines.join('\n')).toContain(sha('e'))
    expect(lines.join('\n')).toContain('verdict: changes')
    expect(lines.join('\n')).toContain('reviewer session: reviewer-dry')
    expect(lines.filter(line => line.includes('finding: '))).toHaveLength(2)
    expect(gitHub.calls).toEqual(['repos/{owner}/{repo}/pulls/949'])
    expect(statuses).toEqual([])
    expect(gitHub.pulls.get(949)!.review).toBeUndefined()
    expect({ events: eventCount(db), tasks: projectionDump(db) }).toEqual(before)
    expect(reviewMode(['--dry-run', '949'])).toEqual({ kind: 'dry-run', pr: 949 })
    tick()
    expect(task(db, queued).state).toBe('queued')
    db.close()
  })

  it('a review whose session makes no turn for a lease term is fenced once its lease expires', async () => {
    const { db, gitHub, clock, tick, worker } = setUp()
    gitHub.open({ number: 950 })
    tick()
    let finish: () => void = () => {}
    const slow: Reviewer = async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    const step = worker(slow).step()
    clock.advance(LEASE_MS + 1)
    expect(expireLeases(db, cardTransitions(), clock.now().toISOString(), SILENT_MS)).toEqual([review(950)])
    finish()
    expect(await step).toEqual({ kind: 'fenced', taskKey: review(950) })
    db.close()
  })

  it('a pending CI before the review leaves the task queued without counting a failure', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 951 })
    tick()
    const leases: Lease[] = []
    const counting: Reviewer = async (lease) => {
      leases.push(lease)
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    gitHub.pulls.get(951)!.required = 'pending'
    for (let lease = 1; lease <= 4; lease++) {
      const step = await worker(counting).step()
      expect(step).toMatchObject({ kind: 'waiting', taskKey: review(951) })
      expect(stepLine(step)).toContain('the task is queued again with no failure counted')
      expect(task(db, review(951))).toEqual({ state: 'queued', lease_gen: lease, failures: 0 })
    }
    expect(leases).toEqual([])
    expect(events(db, 'policy.denied')).toEqual([])
    expect(events(db, 'card.stopped')).toEqual([])
    expect(events(db, 'board.alarm')).toEqual([])
    expect(events(db, 'task.released')).toMatchObject([1, 2, 3, 4].map(lease_gen => ({ lease_gen, reason: 'ci_not_ready' })))

    gitHub.pulls.get(951)!.required = 'success'
    expect(await worker(counting).step()).toEqual({ kind: 'recorded', taskKey: review(951), verdict: 'pass', depth: 'full' })
    expect(leases).toHaveLength(1)
    expectReplayIdentical(db)
    db.close()
  })

  it('a red CI before the review counts a failure each time and stops the card on the third', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 953 })
    tick()
    const leases: Lease[] = []
    const counting: Reviewer = async (lease) => {
      leases.push(lease)
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    gitHub.pulls.get(953)!.required = 'failure'
    for (const next of ['queued', 'queued', 'stopped'])
      expect(await worker(counting).step()).toMatchObject({ kind: 'denied', taskKey: review(953), denial: { kind: 'technical', reason: 'ci_red' }, next })
    expect(leases).toEqual([])
    expect(task(db, review(953))).toEqual({ state: 'stopped', lease_gen: 3, failures: 3 })
    expect(events(db, 'task.released')).toEqual([])
    expect(events(db, 'policy.denied')).toHaveLength(3)
    expect(events(db, 'card.stopped')).toEqual([{ reason: 'fault', detail: `3 failures in a row on ${review(953)}, the last: ci_red` }])
    expect(events(db, 'board.alarm')).toMatchObject([{ task_key: review(953), reason: 'fault', failures: 3 }])
    tick()
    expectReplayIdentical(db)
    db.close()
  })

  it('a task waiting on a pending CI does not hold back a green one queued behind it', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 954 })
    gitHub.open({ number: 955, head: sha('b') })
    tick()
    const reviewed: (number | null)[] = []
    const counting: Reviewer = async (lease) => {
      reviewed.push(lease.pr)
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    gitHub.pulls.get(954)!.required = 'pending'
    expect(await worker(counting).step()).toMatchObject({ kind: 'waiting', taskKey: review(954) })
    expect(await worker(counting).step()).toEqual({ kind: 'recorded', taskKey: review(955, sha('b')), verdict: 'pass', depth: 'full' })
    expect(await worker(counting).step()).toMatchObject({ kind: 'waiting', taskKey: review(954) })
    expect(reviewed).toEqual([955])
    expect(task(db, review(954))).toEqual({ state: 'queued', lease_gen: 2, failures: 0 })
    expect(task(db, review(955, sha('b'))).state).toBe('completed')
    expectReplayIdentical(db)
    db.close()
  })

  it('a lease whose head moved is denied as stale_head before the reviewer runs', async () => {
    const { db, gitHub, tick, worker } = setUp()
    gitHub.open({ number: 952 })
    tick()
    const leases: Lease[] = []
    const counting: Reviewer = async (lease) => {
      leases.push(lease)
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    gitHub.pulls.get(952)!.head = sha('b')
    expect(await worker(counting).step()).toMatchObject({ kind: 'denied', taskKey: review(952), denial: { kind: 'technical', reason: 'stale_head' }, next: 'superseded' })
    expect(leases).toEqual([])
    expect(events(db, 'review.recorded')).toEqual([])
    expect(events(db, 'policy.denied')).toMatchObject([{ command: 'record_verdict', kind: 'technical', reason: 'stale_head' }])
    expect(task(db, review(952))).toEqual({ state: 'superseded', lease_gen: 1, failures: 0 })
    expectReplayIdentical(db)
    db.close()
  })

  it('main dispatches off, dry run and on', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-review-main-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    const printed = vi.spyOn(console, 'log').mockImplementation(() => {})
    const gitHub = new FakeGitHub()
    gitHub.open({ number: 952 })
    const leases: Lease[] = []
    const statuses: ReviewStatus[] = []
    class Stopped extends Error {}
    const run: ReviewRun = {
      busPath,
      isolation: sandboxed,
      gitHub: gitHub.client,
      publish: (status) => {
        statuses.push(status)
      },
      reviewer: async (lease) => {
        leases.push(lease)
        return { verdict: 'pass', findings: [], session: 'reviewer-main' }
      },
      plan: fixedPlan,
      session: 'main-1',
      slots: 1,
      pause: async () => {
        throw new Stopped()
      },
      clearLeftovers: () => [],
    }
    const output = (): string => printed.mock.calls.map(call => String(call[0])).join('\n')

    expect(await runReview([], run)).toBe(0)
    expect(output()).toContain('switched off')
    expect(leases).toEqual([])
    expect(existsSync(busPath)).toBe(false)

    expect(await runReview(['--dry-run', '952'], run)).toBe(0)
    expect(leases.map(lease => lease.actor)).toEqual([DRY_RUN_ACTOR])
    expect(output()).toContain('nothing recorded')
    expect(statuses).toEqual([])
    expect(existsSync(busPath)).toBe(false)

    gitHub.pulls.clear()
    await expect(runReview(['--on'], run)).rejects.toThrow(Stopped)
    expect(output()).toContain('the review node worker:review:main-1 takes the review queue')
    expect(existsSync(busPath)).toBe(true)
  })

  it('a leftover tree whose removal failed at the end of a review is freed on the next lease without a restart, and the tree of that lease is untouched', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const dir = mkdtempSync(path.join(tmpdir(), 'bus-review-next-lease-'))
    roots.push(dir)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const listed = new Set<string>()
    let removals = 0
    const trees = new ReviewTrees('/repo', dir, {
      git: (_cwd, args) => {
        if (args[1] === 'add')
          listed.add(args[3]!)
        if (args[1] === 'remove') {
          removals += 1
          if (removals === 1)
            throw new Error('error: unable to remove the tree: Resource busy')
          listed.delete(args[3]!)
        }
      },
      worktrees: () => ['/repo', ...listed],
      ...cleanTree,
    })
    const seen: string[][] = []
    const reviewer = claudeReviewer(claudeClient, trees, reviewStartOnTheFake(), async (params) => {
      seen.push([...listed])
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    const running = worker(reviewer, undefined, undefined, () => trees.clearLeftovers())
    gitHub.open({ number: 939 })
    gitHub.open({ number: 940 })
    tick()
    expect(await running.step()).toMatchObject({ kind: 'recorded' })
    const [stuck] = [...listed]

    expect(await running.step()).toMatchObject({ kind: 'recorded' })
    expect(seen[1]).toHaveLength(1)
    expect(seen[1]).not.toContain(stuck)
    expect(listed.size).toBe(0)
    expect(events(db, 'artifact.removed')).toEqual([{ path: stuck, by: 'worker:review:worker-1' }])
    db.close()
  })

  it('a live lease refuses a tree removal by another node', () => {
    const { db, busPath, gitHub, clock, tick } = setUp()
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'bus-review-live-lease-')))
    roots.push(dir)
    gitHub.open({ number: 941 })
    tick()
    const held = leaseNext(db, pullRequests(db), clock.now().toISOString(), 'review', 'worker:review:holder')!
    recordHeartbeat(db, clock.now().toISOString(), { card: held.cardId, pr: held.pr, head: held.head, step: 'review', session: 'held-session', lease: { taskKey: held.taskKey, leaseGen: held.leaseGen } }, measureCardSession(claudeClient, {}))
    const heldTree = path.join(dir, 'held-session')
    const leftTree = path.join(dir, 'left-session')
    const listed = new Set([heldTree, leftTree])
    const removed: string[] = []
    const other = new ReviewTrees('/repo', dir, sparingLiveLeases(busPath, {
      git: (_cwd, args) => {
        if (args[1] === 'remove') {
          removed.push(args[3]!)
          listed.delete(args[3]!)
        }
      },
      worktrees: () => ['/repo', ...listed],
      ...cleanTree,
    }))

    expect(other.clearLeftovers()).toEqual([{ path: leftTree, left: null }])
    expect(removed).toEqual([leftTree])

    completeTask(db, cardTransitions(), clock.now().toISOString(), held, [])
    expect(other.clearLeftovers()).toEqual([{ path: heldTree, left: null }])
    expect(removed).toEqual([leftTree, heldTree])
    db.close()
  })

  it('a leftover review tree is cleared when the worker starts on, before any lease, and off or a dry run clears nothing', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-review-leftover-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const gitHub = new FakeGitHub()
    gitHub.open({ number: 952 })
    const order: string[] = []
    const leftovers: LeftoverTree[] = [
      { path: '/reviews/killed', left: null },
      { path: '/reviews/held-open', left: 'error: unable to remove /reviews/held-open/node_modules: Resource busy' },
    ]
    class Stopped extends Error {}
    const run: ReviewRun = {
      busPath,
      isolation: sandboxed,
      gitHub: gitHub.client,
      publish: () => {},
      reviewer: async (lease) => {
        order.push(`review ${lease.actor}`)
        return { verdict: 'pass', findings: [], session: 'reviewer-leftover' }
      },
      plan: fixedPlan,
      session: 'leftover-1',
      slots: 1,
      pause: async () => {
        throw new Stopped()
      },
      clearLeftovers: () => {
        order.push('clear')
        return leftovers
      },
    }

    expect(await runReview([], run)).toBe(0)
    expect(await runReview(['--dry-run', '952'], run)).toBe(0)
    expect(order).toEqual([`review ${DRY_RUN_ACTOR}`])

    gitHub.pulls.clear()
    await expect(runReview(['--on'], run)).rejects.toThrow(Stopped)
    expect(order).toEqual([`review ${DRY_RUN_ACTOR}`, 'clear'])
    const db = openBus(busPath)
    expect(events(db, 'artifact.removed')).toEqual([{ path: '/reviews/killed', by: 'worker:review:leftover-1' }])
    expect(events(db, 'board.alarm')).toEqual([{ reason: TREE_LEFT, path: '/reviews/held-open', detail: 'error: unable to remove /reviews/held-open/node_modules: Resource busy' }])
    db.close()
    vi.restoreAllMocks()
  })

  it('a file planted in the review tree gives treeMutated with its path and a verdict that is not pass', async () => {
    const { db, gitHub, statuses, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    const dir = path.join(roots.at(-1)!, 'reviews')
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      writeFileSync(params.stdoutPath, WRITING_TRANSCRIPT)
      writeFileSync(path.join(dir, params.sessionId, 'planted.txt'), 'planted\n')
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 961, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded', verdict: 'changes' })
    const [recorded] = events(db, 'review.recorded')
    expect(recorded).toMatchObject({ verdict: 'changes', treeBefore: { head, status: [] }, treeAfter: { head, status: ['?? planted.txt'] }, treeMutated: ['planted.txt'] })
    expect(recorded!.findings).toEqual([expect.stringContaining('planted.txt')])
    expect(statuses.map(status => status.state)).not.toContain('success')
    db.close()
  })

  it('a mutated tree under a changes verdict adds a finding that names no verdict', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    const dir = path.join(roots.at(-1)!, 'reviews')
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      writeFileSync(params.stdoutPath, WRITING_TRANSCRIPT)
      writeFileSync(path.join(dir, params.sessionId, 'planted.txt'), 'planted\n')
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"changes","findings":["a finding"]}')
      return 0
    })
    gitHub.open({ number: 961, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded', verdict: 'changes' })
    const [recorded] = events(db, 'review.recorded')
    expect(recorded!.findings).toEqual(['a finding', 'the review session changed its tree, so its verdict does not count as pass: planted.txt'])
    db.close()
  })

  it('review.recorded carries cache_w and cache_r for the round', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    const dir = path.join(roots.at(-1)!, 'reviews')
    const usage = { input_tokens: 40, cache_creation_input_tokens: 12_000, cache_read_input_tokens: 340_000, output_tokens: 900 }
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      writeFileSync(params.stdoutPath, `${JSON.stringify({ type: 'result', usage })}\n`)
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    const silent = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 961, head })
    gitHub.open({ number: 962, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded', verdict: 'pass' })
    expect(await worker(silent).step()).toMatchObject({ kind: 'recorded', verdict: 'pass' })
    expect(events(db, 'review.recorded').map(payload => [payload.cache_w, payload.cache_r])).toEqual([[12_000, 340_000], [null, null]])
    db.close()
  })

  it('review.recorded names the version of the review contract and the hash of its instruction', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    const dir = path.join(roots.at(-1)!, 'reviews')
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 963, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded', verdict: 'pass' })
    const [recorded] = events(db, 'review.recorded')
    expect(recorded).toMatchObject({ role: 'review', role_version: ROLE_CONTRACTS.review.version, instruction_sha: instructionShaOf('review', file => readFileSync(file, 'utf8')) })
    expect(recorded).not.toHaveProperty('instruction_unread')
    db.close()
  })

  it('a commit made in the review tree gives treeMutated HEAD and a verdict that is not pass', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    const dir = path.join(roots.at(-1)!, 'reviews')
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      const tree = path.join(dir, params.sessionId)
      writeFileSync(params.stdoutPath, WRITING_TRANSCRIPT)
      writeFileSync(path.join(tree, 'a.txt'), 'b\n')
      gitRun(tree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-am', 'b')
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 966, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded', verdict: 'changes' })
    expect(events(db, 'review.recorded')).toEqual([expect.objectContaining({ verdict: 'changes', treeAfter: { head: expect.not.stringMatching(head), status: [] }, treeMutated: ['HEAD'] })])
    db.close()
  })

  it('a worktree add that fails gives no review.tree.orphaned and removes nothing', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const dir = mkdtempSync(path.join(tmpdir(), 'bus-review-add-'))
    roots.push(dir)
    const removed: string[] = []
    const trees = new ReviewTrees('/repo', dir, {
      git: (_cwd, args) => {
        if (args[1] === 'add')
          throw new Error('fatal: invalid reference')
        if (args[1] === 'remove')
          removed.push(args[3]!)
      },
      worktrees: () => [],
      ...cleanTree,
    })
    gitHub.open({ number: 967 })
    tick()

    expect(await worker(claudeReviewer(claudeClient, trees, reviewStartOnTheFake(), async () => 0)).step()).toMatchObject({ kind: 'denied', denial: { reason: 'review_failed' } })
    expect(removed).toEqual([])
    expect(events(db, 'review.tree.orphaned')).toEqual([])
    db.close()
  })

  it('a worktree add that fails during its checkout leaves no directory and no worktree', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    writeFileSync(path.join(repo, '.git', 'info', 'attributes'), 'a.txt filter=failing\n')
    gitRun(repo, 'config', 'filter.failing.smudge', 'false')
    gitRun(repo, 'config', 'filter.failing.required', 'true')
    const dir = path.join(roots.at(-1)!, 'reviews')
    const sessions: string[] = []
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, localTrees()), reviewStartOnTheFake(), async (params) => {
      sessions.push(params.sessionId)
      return 0
    })
    gitHub.open({ number: 967, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'denied', denial: { reason: 'review_failed' } })
    expect(sessions).toEqual([])
    expect(readdirSync(dir)).toEqual([])
    expect(GIT_TREE_TOOLS.worktrees(repo).map(tree => realpathSync(tree))).toEqual([realpathSync(repo)])
    expect(events(db, 'review.tree.orphaned')).toEqual([])
    db.close()
  })

  it('after review.recorded the review tree is gone', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const { repo, head } = oneCommitRepo(roots.at(-1)!)
    const dir = path.join(roots.at(-1)!, 'reviews')
    const recordedAtRemoval: number[] = []
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees(repo, dir, { ...localTrees((args) => {
      if (args[0] === 'worktree' && args[1] === 'remove')
        recordedAtRemoval.push(events(db, 'review.recorded').length)
    }), freeTrees: 0 }), reviewStartOnTheFake(), async (params) => {
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 962, head })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded', verdict: 'pass' })
    expect(recordedAtRemoval).toEqual([1])
    expect(GIT_TREE_TOOLS.worktrees(repo).map(tree => realpathSync(tree))).toEqual([realpathSync(repo)])
    expect(events(db, 'review.recorded')).toEqual([expect.objectContaining({ treeMutated: [] })])
    db.close()
  })

  it('a failed removal gives review.tree.orphaned with the path', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const dir = mkdtempSync(path.join(tmpdir(), 'bus-review-orphaned-'))
    roots.push(dir)
    const trees = new ReviewTrees('/repo', dir, {
      git: (_cwd, args) => {
        if (args[1] === 'remove')
          throw new Error('error: unable to remove the tree: Resource busy')
      },
      worktrees: () => [],
      ...cleanTree,
    })
    const sessions: string[] = []
    const reviewer = claudeReviewer(claudeClient, trees, reviewStartOnTheFake(), async (params) => {
      sessions.push(params.sessionId)
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 963 })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded' })
    expect(events(db, 'review.tree.orphaned')).toEqual([{ path: path.join(dir, sessions[0]!), detail: 'error: unable to remove the tree: Resource busy' }])
    db.close()
  })

  it('a failing prune gives review.tree.orphaned', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const dir = mkdtempSync(path.join(tmpdir(), 'bus-review-prune-'))
    roots.push(dir)
    const trees = new ReviewTrees('/repo', dir, {
      git: (_cwd, args) => {
        if (args[1] === 'prune')
          throw new Error('error: could not lock the worktrees directory')
      },
      worktrees: () => [],
      ...cleanTree,
    })
    const sessions: string[] = []
    const reviewer = claudeReviewer(claudeClient, trees, reviewStartOnTheFake(), async (params) => {
      sessions.push(params.sessionId)
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    })
    gitHub.open({ number: 963 })
    tick()

    expect(await worker(reviewer).step()).toMatchObject({ kind: 'recorded' })
    expect(events(db, 'review.tree.orphaned')).toEqual([{ path: path.join(dir, sessions[0]!), detail: 'error: could not lock the worktrees directory' }])
    db.close()
  })

  it('a review session that fails still has its review tree removed', async () => {
    const { db, gitHub, tick, worker } = setUp()
    const dir = mkdtempSync(path.join(tmpdir(), 'bus-review-failed-'))
    roots.push(dir)
    const removed: string[] = []
    const trees = new ReviewTrees('/repo', dir, {
      git: (_cwd, args) => {
        if (args[1] === 'remove')
          removed.push(args[3]!)
      },
      worktrees: () => [],
      ...cleanTree,
    })
    const sessions: string[] = []
    gitHub.open({ number: 964 })
    tick()

    expect(await worker(claudeReviewer(claudeClient, trees, reviewStartOnTheFake(), async (params) => {
      sessions.push(params.sessionId)
      return 1
    })).step()).toMatchObject({ kind: 'denied', denial: { reason: 'review_failed' } })
    expect(removed).toEqual([path.join(dir, sessions[0]!)])
    db.close()
  })

  it('a dry run removes its review tree after the review', async () => {
    const { db, gitHub, tick } = setUp()
    const dir = mkdtempSync(path.join(tmpdir(), 'bus-review-dry-tree-'))
    roots.push(dir)
    const removed: string[] = []
    const trees = new ReviewTrees('/repo', dir, {
      git: (_cwd, args) => {
        if (args[1] === 'remove')
          removed.push(args[3]!)
      },
      worktrees: () => [],
      ...cleanTree,
    })
    const sessions: string[] = []
    gitHub.open({ number: 965 })
    tick()

    await dryRun(gitHub.client, claudeReviewer(claudeClient, trees, reviewStartOnTheFake(), async (params) => {
      sessions.push(params.sessionId)
      writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
      return 0
    }), fixedPlan, 965)
    expect(removed).toEqual([path.join(dir, sessions[0]!)])
    db.close()
  })

  it('the review session runs in the mode the contract names, not the window SHIFT_CLAUDE', async () => {
    vi.stubEnv('SHIFT_CLAUDE', 'claude --permission-mode bypassPermissions')
    const spawned: SpawnSessionParams[] = []
    const reviewer = claudeReviewer(claudeClient, new ReviewTrees('/repo', path.join(tmpdir(), 'bus-review-mode'), { git: () => {}, worktrees: () => [], ...cleanTree }), reviewStartOnTheFake(), async (params) => {
      spawned.push(params)
      throw new Error('stop after the spawn')
    })

    await expect(reviewer({ taskKey: review(960), queue: 'review', cardId: 1060, pr: 960, head: sha('a'), leaseGen: 1, actor: 'worker:review:w' }, fullReview('a fixed plan'))).rejects.toThrow('stop after the spawn')
    const { role, policy, sessionId, cwd, prompt } = spawned[0]!
    const argv = clientInvocation(claudeClient, { kind: 'start', role, session: sessionId, cwd, prompt, addDirs: [], pick: { model: null }, policy }).args
    expect(argv[argv.indexOf('--permission-mode') + 1]).toBe('auto')
    expect(argv.join(' ')).not.toContain('bypassPermissions')
    vi.unstubAllEnvs()
  })

  it('the reviewer reads the pull request body from GitHub, and no body where GitHub answers none', () => {
    const answers: Record<number, { status: number, headers: Record<string, string>, body: unknown }> = { 1: { status: 200, headers: {}, body: { body: 'the body' } }, 2: { status: 200, headers: {}, body: { body: null } }, 3: { status: 404, headers: {}, body: { message: 'Not Found' } } }
    const asked: string[] = []
    const bodyOf = gitHubPrBody((endpoint) => {
      asked.push(endpoint)
      return answers[Number(endpoint.split('/').pop())]!
    })

    expect({ bodies: [1, 2, 3].map(bodyOf), asked }).toEqual({ bodies: ['the body', null, null], asked: ['repos/{owner}/{repo}/pulls/1', 'repos/{owner}/{repo}/pulls/2', 'repos/{owner}/{repo}/pulls/3'] })
  })

  it('a dry run takes only a decimal pull request number', () => {
    for (const given of ['0x10', '1e3', '16.0', ' 16', '-16', '0', ''])
      expect(reviewMode(['--dry-run', given])).toMatchObject({ kind: 'refused' })
    expect(reviewMode(['--dry-run', '16'])).toEqual({ kind: 'dry-run', pr: 16 })
  })

  it('a dry run together with the switch is refused', () => {
    for (const argv of [['--dry-run', '949', '--on'], ['--on', '--dry-run', '949']])
      expect(reviewMode(argv)).toMatchObject({ kind: 'refused', reason: expect.stringContaining('not both') })
    expect(reviewMode(['--dry-run'])).toMatchObject({ kind: 'refused' })
    expect(reviewMode(['--on'])).toEqual({ kind: 'on' })
    expect(reviewMode([])).toEqual({ kind: 'off' })
  })

  it('a dry run started while the switch is on keeps its tree through the switched-on worker\'s leftover pass', () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'bus-review-dry-run-')))
    const run = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    try {
      const repo = path.join(root, 'repo')
      const bus = path.join(root, 'bus')
      mkdirSync(repo)
      run(repo, 'init', '-q')
      writeFileSync(path.join(repo, 'a.txt'), 'a\n')
      run(repo, 'add', 'a.txt')
      run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'a')
      const head = run(repo, 'rev-parse', 'HEAD').trim()
      const switchedOn = new ReviewTrees(repo, reviewsDir(bus, reviewMode(['--on'])), localTrees())
      const dry = new ReviewTrees(repo, reviewsDir(bus, reviewMode(['--dry-run', '949'])), localTrees())
      const dryTree = path.join(dry.dir, 'dry-run-session')
      mkdirSync(dry.dir, { recursive: true })
      dry.add(dryTree, head)

      expect(switchedOn.clearLeftovers()).toEqual([])
      expect(existsSync(dryTree)).toBe(true)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

const MERGE_BASE = sha('0')
const READING_MS: Record<ReviewDepth, number> = { full: 20 * 60_000, diff: 2 * 60_000 }

function edited(file: string, additions = 1, deletions = 1): ChangedFile {
  return { path: file, status: 'M', additions, deletions }
}

class DepthWorld {
  readonly ranges = new Map<string, ChangedFile[]>()
  readonly touches = new Map<number, string[]>()
  readonly runs = new Map<number, string[]>()
  readonly asked: string[] = []
  readonly predictions: { task: string, verdict: string, rule: string }[] = []

  change(from: string, to: string, files: ChangedFile[]): this {
    this.ranges.set(`${from}..${to}`, files)
    return this
  }

  card(cardId: number, touches: string[], runs: string[] = []): this {
    this.touches.set(cardId, touches)
    this.runs.set(cardId, runs)
    return this
  }

  private files(from: string, to: string): ChangedFile[] {
    this.asked.push(`${from}..${to}`)
    const files = this.ranges.get(`${from}..${to}`)
    if (files === undefined)
      throw new Error(`no diff ${from}..${to} in the world`)
    return files
  }

  readonly sources: DepthSources = {
    base: () => MERGE_BASE,
    changed: (from, to) => this.files(from, to).map(file => file.path),
    predict: (task, base, head) => {
      const files = this.files(base, head)
      const prediction = classify(files)
      this.predictions.push({ task, verdict: prediction.verdict, rule: prediction.rule })
      return { prediction, files: files.map(file => file.path), added: files.filter(file => file.status === 'A').map(file => file.path) }
    },
    scope: (cardId) => {
      const touches = this.touches.get(cardId)
      return touches === undefined ? null : { touches, creates: [], runs: this.runs.get(cardId) ?? [] }
    },
  }

  readonly planner: ReviewPlanner = (lease, earlier) => planReview(lease, earlier, this.sources)
}

interface Seen {
  lease: Lease
  plan: ReviewPlan
}

function timedReviewer(clock: Clock, seen: Seen[], verdict: 'pass' | 'changes' = 'pass', findings: string[] = []): Reviewer {
  return async (lease, plan) => {
    seen.push({ lease, plan })
    clock.advance(READING_MS[plan.depth])
    return { verdict, findings, session: 'reviewer-1' }
  }
}

function recordedMs(db: DatabaseSync): number[] {
  return events(db, 'review.recorded').map(payload => Number(payload.review_ms))
}

async function reviewOnce(pr: number, files: ChangedFile[], touches: string[], plan: 'depth' | 'today'): Promise<{ bench: Bench, world: DepthWorld, seen: Seen[] }> {
  const bench = setUp()
  const world = new DepthWorld().change(MERGE_BASE, sha('a'), files).card(pr + 100, touches)
  const seen: Seen[] = []
  bench.gitHub.open({ number: pr })
  bench.tick()
  expect(await bench.worker(timedReviewer(bench.clock, seen), undefined, plan === 'depth' ? world.planner : fixedPlan).step()).toMatchObject({ kind: 'recorded' })
  return { bench, world, seen }
}

async function changesThenNewHead(pr: number, finding: string, fix: ChangedFile[]): Promise<{ bench: Bench, world: DepthWorld, seen: Seen[] }> {
  const bench = setUp()
  const world = new DepthWorld()
    .change(MERGE_BASE, sha('a'), [edited('docs/guide.md', 30, 0), edited('docs/cli.md', 12, 0)])
    .change(sha('a'), sha('b'), fix)
    .change(MERGE_BASE, sha('b'), [edited('docs/guide.md', 30, 0), edited('docs/cli.md', 12, 0)])
    .card(pr + 100, ['docs/**'])
  const seen: Seen[] = []
  bench.gitHub.open({ number: pr })
  bench.tick()
  expect(await bench.worker(timedReviewer(bench.clock, seen, 'changes', [finding]), undefined, world.planner).step()).toMatchObject({ kind: 'recorded', verdict: 'changes' })
  bench.gitHub.open({ number: pr, head: sha('b') })
  bench.tick()
  expect(await bench.worker(timedReviewer(bench.clock, seen), undefined, world.planner).step()).toMatchObject({ kind: 'recorded', taskKey: review(pr, sha('b')), verdict: 'pass' })
  return { bench, world, seen }
}

describe('review depth by MORSE', () => {
  const DOCS = [edited('docs/guide.md'), edited('docs/cli.md')]

  it('a first review is a diff review, faster than a full review on the same set, timed in the journal', async () => {
    const diff = await reviewOnce(961, DOCS, ['docs/**'], 'depth')
    const today = await reviewOnce(961, DOCS, ['docs/**'], 'today')

    expect(diff.world.predictions).toEqual([{ task: review(961), verdict: 'cheap', rule: 'docs-only' }])
    expect(diff.seen.map(each => each.plan)).toEqual([{ depth: 'diff', round: 'first', why: 'MORSE predicts cheap by rule docs-only, and only the instructions rule takes the full review', since: MERGE_BASE, touchFindings: [], touchNotes: [] }])
    expect(reviewPrompt(claudeClient, diff.seen[0]!.lease, diff.seen[0]!.plan, '/t', '/v.json')).toContain(`Read only the diff ${MERGE_BASE}..${sha('a')} against the card, its witnesses, its touches, its creates and its runs (the tests the card's Runs: line names); do not walk the modules it touches.`)
    expect(today.seen.map(each => each.plan.depth)).toEqual(['full'])
    const [diffMs] = recordedMs(diff.bench.db)
    const [fullMs] = recordedMs(today.bench.db)
    expect(diffMs).toBe(READING_MS.diff)
    expect(fullMs).toBe(READING_MS.full)
    expect(diffMs!).toBeLessThan(fullMs!)
    diff.bench.db.close()
    today.bench.db.close()
  })

  it('a ladder PR by any rule but instructions gets the diff review', async () => {
    const { bench, world, seen } = await reviewOnce(962, [edited('scripts/core/queue.ts'), edited('scripts/tests/bus/queue.test.ts', 4, 0)], ['scripts/core/**', 'scripts/tests/bus/**'], 'depth')

    expect(world.predictions).toEqual([{ task: review(962), verdict: 'ladder', rule: 'doubt' }])
    expect(seen.map(each => each.plan)).toEqual([{ depth: 'diff', round: 'first', why: 'MORSE predicts ladder by rule doubt, and only the instructions rule takes the full review', since: MERGE_BASE, touchFindings: [], touchNotes: [] }])
    expect(reviewPrompt(claudeClient, seen[0]!.lease, seen[0]!.plan, '/t', '/v.json')).not.toContain('Review the whole pull request')
    expect(events(bench.db, 'review.recorded')).toMatchObject([{ depth: 'diff', review_ms: READING_MS.diff }])
    bench.db.close()
  })

  it('an instructions PR gets the full review', async () => {
    const { bench, world, seen } = await reviewOnce(970, [edited('.claude/agents/review.md'), edited('scripts/core/queue.ts')], ['.claude/agents/review.md', 'scripts/core/**'], 'depth')

    expect(world.predictions).toEqual([{ task: review(970), verdict: 'ladder', rule: 'instructions' }])
    expect(seen.map(each => each.plan)).toMatchObject([{ depth: 'full', why: 'MORSE predicts ladder by rule instructions', prediction: { verdict: 'ladder', rule: 'instructions' } }])
    const prompt = reviewPrompt(claudeClient, seen[0]!.lease, seen[0]!.plan, '/t', '/v.json')
    expect(prompt).toContain('Review the whole pull request and walk every module it touches.')
    expect(prompt).toContain('cheap is the default path (D-224)')
    expect(events(bench.db, 'review.recorded')).toMatchObject([{ depth: 'full', review_ms: READING_MS.full }])
    bench.db.close()
  })

  it('a file outside the card touches stays a diff review and becomes a note of it', async () => {
    const { bench, world, seen } = await reviewOnce(963, [...DOCS, edited('architecture/window.md')], ['docs/**'], 'depth')

    expect(world.predictions).toEqual([{ task: review(963), verdict: 'cheap', rule: 'docs-only' }])
    expect(seen.map(each => each.plan)).toMatchObject([{ depth: 'diff', round: 'first', touchFindings: [], touchNotes: ['architecture/window.md is outside the touches of card #1063 (docs/**)'] }])
    expect(reviewPrompt(claudeClient, seen[0]!.lease, seen[0]!.plan, '/t', '/v.json')).toContain('Note in the report, not as a finding and no reason for changes; the pull request names it: architecture/window.md is outside the touches of card #1063 (docs/**)')
    expect(events(bench.db, 'review.recorded')).toMatchObject([{ depth: 'diff' }])
    bench.db.close()
  })

  it('review.recorded carries the depth beside the verdict', async () => {
    const { bench } = await reviewOnce(964, DOCS, ['docs/**'], 'depth')

    expect(events(bench.db, 'review.recorded')).toEqual([{
      head: sha('a'),
      card_body: null,
      verdict: 'pass',
      rules_version: REVIEW_RULES_VERSION,
      depth: 'diff',
      depth_why: 'MORSE predicts cheap by rule docs-only, and only the instructions rule takes the full review',
      review_ms: READING_MS.diff,
      reviewer_session: 'reviewer-1',
      findings: [],
      isolation: 'full',
      isolationGaps: [],
    }])
    expect(stepLine({ kind: 'recorded', taskKey: review(964), verdict: 'pass', depth: 'diff' })).toContain('pass recorded, review depth diff')
    expect(stepLine({ kind: 'recorded', taskKey: review(964), verdict: 'pass', depth: 'diff' })).toContain('model not reported by the session')
    expectReplayIdentical(bench.db)
    bench.db.close()
  })

  it('a re-review after changes reads the diff from the merge-base, names the last verdict head and checks its findings are closed', async () => {
    const finding = 'docs/guide.md: the example names a flag the CLI does not have'
    const { bench, world, seen } = await changesThenNewHead(965, finding, [edited('docs/guide.md')])

    expect(seen.map(each => each.plan.depth)).toEqual(['diff', 'diff'])
    expect(seen[1]!.plan).toEqual({ depth: 'diff', round: 'again', why: `${sha('a')}..${sha('b')} changes only files the earlier changes verdict's findings name`, since: MERGE_BASE, reviewed: sha('a'), findings: [finding] })
    expect(world.asked).toEqual([`${MERGE_BASE}..${sha('a')}`, `${MERGE_BASE}..${sha('b')}`, `${sha('a')}..${sha('b')}`])
    expect(world.predictions).toHaveLength(1)
    const prompt = reviewPrompt(claudeClient, seen[1]!.lease, seen[1]!.plan, '/t', '/v.json')
    expect(prompt).toContain(`check that each finding of the earlier verdict is closed, one still open stays a finding, and explore the diff ${MERGE_BASE}..${sha('b')}`)
    expect(prompt).toContain('a regression outside the diff that the change causes')
    expect(prompt).toContain('a new finding on code the change neither touches nor affects, which the first pass already read, is not allowed')
    expect(prompt).toContain(`Earlier finding: ${finding}`)
    expect(events(bench.db, 'review.recorded').map(payload => [payload.head, payload.verdict, payload.depth])).toEqual([[sha('a'), 'changes', 'diff'], [sha('b'), 'pass', 'diff']])
    expectReplayIdentical(bench.db)
    bench.db.close()
  })

  it('a re-review whose diff touches a file outside the last findings stays a re-review of the diff with the earlier findings', async () => {
    const finding = 'docs/guide.md: the heading is wrong'
    const { bench, seen } = await changesThenNewHead(966, finding, [edited('docs/guide.md'), edited('docs/cli.md')])

    expect(seen[1]!.plan).toEqual({ depth: 'diff', round: 'again', why: `${sha('a')}..${sha('b')} also changes docs/cli.md, which no finding of the earlier changes verdict names`, since: MERGE_BASE, reviewed: sha('a'), findings: [finding] })
    const prompt = reviewPrompt(claudeClient, seen[1]!.lease, seen[1]!.plan, '/t', '/v.json')
    expect(prompt).toContain(`explore the diff ${MERGE_BASE}..${sha('b')}`)
    expect(prompt).toContain(`Earlier finding: ${finding}`)
    expect(prompt).not.toContain('Review the whole pull request')
    expect(events(bench.db, 'review.recorded').map(payload => payload.depth)).toEqual(['diff', 'diff'])
    bench.db.close()
  })

  it('a PR whose earlier review was superseded gets a first review, not a re-review', async () => {
    const bench = setUp()
    const world = new DepthWorld()
      .change(MERGE_BASE, sha('b'), [edited('scripts/core/queue.ts')])
      .change(sha('a'), sha('b'), [edited('scripts/core/queue.ts')])
      .card(1067, ['scripts/bus/**'])
    const seen: Seen[] = []
    bench.gitHub.open({ number: 967 })
    bench.tick()
    bench.gitHub.open({ number: 967, head: sha('b') })
    bench.tick()

    expect(await bench.worker(timedReviewer(bench.clock, seen), undefined, world.planner).step()).toMatchObject({ kind: 'recorded', taskKey: review(967, sha('b')), depth: 'diff' })
    expect(task(bench.db, review(967)).state).toBe('superseded')
    expect(earlierVerdictOf(bench.db, seen[0]!.lease)).toBeNull()
    expect(world.asked).toEqual([`${MERGE_BASE}..${sha('b')}`])
    expect(seen[0]!.plan).toMatchObject({ depth: 'diff', round: 'first', since: MERGE_BASE })
    bench.db.close()
  })

  it('a two-line fix after changes is re-reviewed by diff in less journal time than a full review', async () => {
    const { bench } = await changesThenNewHead(968, 'docs/guide.md: two lines contradict the CLI', [edited('docs/guide.md', 2, 2)])
    const today = setUp()
    today.gitHub.open({ number: 968, head: sha('b') })
    today.tick()
    expect(await today.worker(timedReviewer(today.clock, []), undefined, fixedPlan).step()).toMatchObject({ kind: 'recorded', depth: 'full' })

    const [, diffMs] = recordedMs(bench.db)
    const [fullMs] = recordedMs(today.db)
    expect(events(bench.db, 'review.recorded')[1]).toMatchObject({ head: sha('b'), depth: 'diff' })
    expect(diffMs).toBe(READING_MS.diff)
    expect(diffMs!).toBeLessThan(fullMs!)
    bench.db.close()
    today.db.close()
  })

  it('a depth that cannot be planned falls back to the full review instead of failing the task', async () => {
    const bench = setUp()
    const seen: Seen[] = []
    bench.gitHub.open({ number: 969 })
    bench.tick()

    expect(await bench.worker(timedReviewer(bench.clock, seen), undefined, new DepthWorld().planner).step()).toMatchObject({ kind: 'recorded', depth: 'full' })
    expect(seen[0]!.plan).toEqual({ depth: 'full', why: `the depth could not be planned: no diff ${MERGE_BASE}..${sha('a')} in the world`, prediction: null })
    bench.db.close()
  })

  it('a test the card runs is neither finding nor note; a test it does not run is a note; a helper under its runs and code its runs name are notes', () => {
    const changed = ['scripts/bus/a.ts', 'scripts/tests/bus/a.test.ts', 'scripts/tests/bus/helper.ts', 'scripts/tests/other/x.test.ts', 'src/foo.ts']
    const world = new DepthWorld().change(MERGE_BASE, sha('a'), changed.map(file => edited(file))).card(1071, ['scripts/bus/a.ts'], ['scripts/tests/bus/**', 'src/foo.ts'])
    const lease = { taskKey: review(971), queue: 'review' as const, cardId: 1071, pr: 971, head: sha('a'), leaseGen: 1, actor: 'worker:review:w' }
    const outside = (file: string): string => `${file} is outside the touches of card #1071 (scripts/bus/a.ts)`
    expect(planReview(lease, null, world.sources)).toMatchObject({ depth: 'diff', round: 'first', touchFindings: [], touchNotes: ['scripts/tests/bus/helper.ts', 'scripts/tests/other/x.test.ts', 'src/foo.ts'].map(outside) })
  })

  it('touches that cannot be read stay a diff review and become a finding of it', () => {
    const world = new DepthWorld().change(MERGE_BASE, sha('a'), DOCS)
    const lease = { taskKey: review(970), queue: 'review' as const, cardId: 1070, pr: 970, head: sha('a'), leaseGen: 1, actor: 'worker:review:w' }
    expect(planReview(lease, null, world.sources)).toMatchObject({ depth: 'diff', round: 'first', touchFindings: ['the touches of card #1070 could not be read, so no changed file is shown inside them'] })
    expect(withinTouches('docs/a/b.md', ['docs/**'])).toBe(true)
    expect(withinTouches('docs.md', ['docs/**'])).toBe(false)
    expect(withinTouches('README.md', ['README.md'])).toBe(true)
  })
})

describe('the review isolation command', () => {
  it('is claude with the headless flags the reviewer is spawned with', () => {
    expect(reviewIsolationCommand(claudeClient)).toEqual(['claude', '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--permission-prompts', 'none', '--strict-mcp-config', '--session-id'])
  })
})

describe('the review executor and the reach of new code', () => {
  const unreachedHead: HeadReading = {
    added: ['src/feature/shiny.ts'],
    files: () => ['package.json', 'src/cli.ts', 'src/feature/shiny.ts'],
    read: file => file === 'package.json' ? JSON.stringify({ bin: { demo: 'dist/cli.js' } }) : '',
  }

  function reachWorker(bench: Bench, reviewer: Reviewer, head: HeadReading | (() => never), said: string[] = []): ReviewWorker {
    return new ReviewWorker({ silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, publish: () => {}, reviewer, plan: fixedPlan, clock: bench.clock.now, session: 'worker-1', isolation: sandboxed, say: line => said.push(line), reach: typeof head === 'function' ? head : () => head })
  }

  it('records changes with the reachability finding over a reviewer pass, and says it before the session', async () => {
    const bench = setUp()
    bench.gitHub.open({ number: 2237 })
    bench.tick()
    const said: string[] = []

    expect(await reachWorker(bench, reviewing(), unreachedHead, said).step()).toMatchObject({ kind: 'recorded', verdict: 'changes' })
    const [recorded] = events(bench.db, 'review.recorded') as { findings: string[] }[]
    expect(recorded!.findings).toEqual([expect.stringContaining(UNREACHED_FINDING_HEAD)])
    expect(recorded!.findings[0]).toContain('src/feature/shiny.ts')
    expect(said.some(line => line.includes(UNREACHED_FINDING_HEAD))).toBe(true)
    bench.db.close()
  })

  it('puts the reachability finding into the reviewer\'s prompt as a bus finding no opinion clears, through the keyed-body wrapper', async () => {
    const bench = setUp()
    bench.gitHub.open({ number: 2239 })
    bench.tick()
    const prompts: string[] = []
    const capturing: Reviewer = async (lease, plan, card, proven, decisions) => {
      prompts.push(reviewPrompt(claudeClient, lease, plan, '/tmp/t', '/tmp/v.json', card ?? null, null, proven, decisions))
      return { verdict: 'pass', findings: [], session: 'reviewer-1' }
    }

    await reachWorker(bench, capturing, unreachedHead).step()
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(BUS_FINDINGS_LINE)
    expect(prompts[0]).toMatch(new RegExp(`<bus-findings>\\n${UNREACHED_FINDING_HEAD}[^\\n]*src/feature/shiny\\.ts[^\\n]*\\n</bus-findings>`))
    bench.db.close()
  })

  it('a head whose reading fails keeps the reviewer\'s verdict and says why on stderr', async () => {
    const bench = setUp()
    bench.gitHub.open({ number: 2238 })
    bench.tick()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await reachWorker(bench, reviewing(), () => {
      throw new Error('no such ref')
    }).step()).toMatchObject({ kind: 'recorded', verdict: 'pass' })
    expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be read'))
    bench.db.close()
  })
})
