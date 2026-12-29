import type { AnswerParts } from '../../nodes/answer/answer-executor.js'
import type { AnswerNodeOnTheBus } from '../../nodes/answer/answer-root.js'
import type { AnswerSource } from '../../nodes/answer/answer-source.js'
import type { Answerer, AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../nodes/launch/launch-starter.js'
import type { LawCell, LawCells, LawId, LawNode, LawSite } from '../../nodes/laws.js'
import type { Reviewer, ReviewStart, SessionDescendants } from '../../nodes/review/reviewer.js'
import type { TimedShell, WitnessTrees } from '../../nodes/witness/witness-executor.js'
import type { GitHub } from '../../ports/github.js'
import type { InMemoryProcesses, ProcessRow } from '../../ports/process-table.js'
import type { BgResult, DetachedLaunch, RunningProcess } from '../../supervisor/bg.js'
import type { OverTime } from '../../supervisor/stalled-sessions.js'
import type { BusWorker } from '../../supervisor/workers.js'
import type { WatchDeps, BusEvent as WatchEvent } from '../../window/watch.js'
import type { Lease, NodeStep, QueuedTask } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { ABANDONED_TITLE } from '../../../src/ci-state.js'
import { NODE_DECLARATIONS } from '../../contract/factory/nodes.js'
import { LAW_GAP_PREFIX, lawGapNumbers, ratchetBreaks, readRatchet } from '../../contract/ratchet.js'
import { cardBodyText } from '../../core/card/card-bodies.js'
import { HOLD_RECHECK_MS, LIVE_SESSION_IN_THE_TREE } from '../../core/card/card-hold.js'
import { ownerMoveCommand } from '../../core/command-registry/owner-commands.js'
import { OWNER } from '../../core/decisions/inbox.js'
import { ARTIFACT_KEPT, BOARD_ALARM, BUS_PULSE, CARD_ADMITTED, CARD_ANSWERED, CARD_CONTINUED, CARD_DROPPED, CARD_HELD, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, CI_RERUN_REQUESTED, COMMAND_EXECUTED, DECISION_RECORDED, LANE_HELD, MERGE_DONE, NETWATCH_SKIPPED, OPEN_QUESTION, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, POLICY_DENIED, PR_OBSERVED, PR_OPENED, QUESTION_AGENT, REVIEW_RECORDED, SCOPE_WIDENED, SESSION_HEARTBEAT, SESSION_STALLED, SHARD_ISSUED, TASK_FAILED, TASK_RELEASED, UPDATE_DONE, WITNESS_RECORDED, WORKER_STARTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { nodeRepositoryOf } from '../../core/repositories/node-repository.js'
import { stalledRoundsOf } from '../../core/repositories/round-repository.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { observeChain } from '../../core/session/chain.js'
import { answerCandidates } from '../../nodes/answer/answer-candidates.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { carriedTreeOf } from '../../nodes/answer/answer-source.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { gitTreeRemover } from '../../nodes/close/close-executor.js'
import { handoffBuilder, handoffWrittenSince, reportSince } from '../../nodes/launch/launch-root.js'
import { ANSWER_STOP_SPENDS_NO_RESTART, DECISION_LIFTS_STOP_QUEUES_ANSWER, DIRECT_IMPORTER_WIDENED, DIRTY_TREE_HAS_A_WAY_BACK, EVERY_LAUNCH_WRITES_ITS_EVENT, gapRows, INFRASTRUCTURE_RETRIED, INTAKE_WAIT_RECORD, INTAKE_WITNESS_TRANSFER, LAUNCH_BODY_FROM_LATEST_ADMISSION, LAUNCH_STOP_SPENDS_NO_CONTINUATION, LAW_CELLS, LAW_NODES, LAW_SITES, lawIds, LAWS, LEAVING_NODE_KEEPS_ITS_CHILDREN, LIVE_SESSION_WAIT_LIFTED, LIVENESS_FROM_TWO_SIGNALS, MERGE_OUTSIDE_TOUCHES_REFUSED, NODE_WAIT_RECORDED_AND_LIFTED, OWNER_LAUNCH_PAST_CONDITIONS, RESTART_KEEPS_SESSION, REVIEW_KEEPS_SESSION_AND_LEAVES_NO_DESCENDANT, sourceOf, WINDOW_DECISION_UNDER_A_SHARD, WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER } from '../../nodes/laws.js'
import { HEAD_OUTSIDE_TOUCHES } from '../../nodes/merge/merge-executor.js'
import { restartRepositoriesOf, RestartWorker } from '../../nodes/restart/restart-root.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { dryRun } from '../../nodes/review/review-root.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { claudeReviewer } from '../../nodes/review/reviewer.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { updateRepositoriesOf } from '../../nodes/update/update-root.js'
import { UNFIT } from '../../nodes/witness/witness-executor.js'
import { DECISIONS_SCOPE, WINDOW_SHARD_HOURS } from '../../policy/shards.js'
import { GREEN, WITNESS_REASON } from '../../policy/witness-denial.js'
import { mainMergeInCardTree } from '../../ports/main-merge.js'
import { NetWatch, NETWATCH_SCRIPT } from '../../ports/netwatch.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { SetupTurns, withWorktreeAsync } from '../../ports/worktree.js'
import { launchName } from '../../supervisor/bg.js'
import { ANSWER_BUS, answerParts, busContract, busProjections, cardTransitions, DECISION_EVENT_READS, LAUNCH_BUS, LEASE_HOLDER_BUS, NETWATCH_BUS, nodeSupply, requiredCheckAt, reviewLaunch, ROLE_BUS, RULE_READS, SESSION_BUS, SUPERVISOR_BUS } from '../../supervisor/composition.js'
import { leaseHeartbeat } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { BusTick } from '../../supervisor/run.js'
import { slotsVariable } from '../../supervisor/scheduler.js'
import { STALLED_AFTER_MS, StalledSessions } from '../../supervisor/stalled-sessions.js'
import { BusSupervisor } from '../../supervisor/supervisor.js'
import { workerLaunches } from '../../supervisor/workers.js'
import { productionDeps } from '../../window/watch-root.js'
import { busLine, selectOnce, wakesTheWindow, watchState } from '../../window/watch.js'
import { watchedOn } from '../bus/bound-netwatch.js'
import { busDrainOn, freeLeasesOf, lastProcessBeatsOn, recordHeartbeatOn, withoutRetiringOn } from '../bus/bound-supervisor.js'
import { busOnFakeStore, FAILURES_TO_STOP, keyOf, latestStoredEvent, LEASE_MS } from '../bus/bus-fake.js'
import { detectClose } from '../bus/close-detection.js'
import { recordDecision as recordDecisionWith } from '../bus/decisions-on.js'
import { gateLines, ranTheGreenGate } from '../bus/gate-stream.js'
import { Clock, FakeGitHub, sha } from '../bus/github-fake.js'
import { cardVerified, eventsOf, liveBench, mergeBench } from '../bus/merge-bench.js'
import { benchNetWatch } from '../bus/net-watch-bench.js'
import { detectReview } from '../bus/review-detection.js'
import { activeDecisionsShard } from '../bus/rules-on.js'
import { detectUpdate } from '../bus/update-detection.js'
import { claudeClient } from '../client/claude-client.js'
import { waitFor } from '../wait-for.js'
import { reachesSite } from './law-reach.js'
import { AnswerNode, CloseNode, LaunchNode, MergeNode, ReviewNode, UpdateNode, WitnessNode } from './nodes-over-their-bus.js'
import { questionBlock, widening, writtenQuestion } from './question-report.js'

const { appendEvent, completeTask, failTask, leaseNext, leaseQueued, openBus, queueTask, queueTaskWithin, recordWorkerStarted, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { Node } = LAUNCH_BUS
const { needsUpdate: NEEDS_UPDATE } = busContract()

type NodeKind = ConstructorParameters<typeof Node>[0]
type NodeContext = Parameters<InstanceType<typeof Node>['run']>[0]

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const OWNER_LAWS = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7', 'Z8', 'Z9', 'Z10']

interface Witness {
  law: LawId
  run: (site: LawSite) => Promise<void>
}

function onNodes(run: (node: LawNode) => Promise<void>): (site: LawSite) => Promise<void> {
  return async (site) => {
    if (!(LAW_NODES as readonly LawSite[]).includes(site))
      throw new Error(`no witness of this law is wired beyond the nodes, on ${site}`)
    return run(site as LawNode)
  }
}

type Witnesses = Readonly<Record<string, Witness>>

type Reaches = (site: LawSite, run: () => unknown) => Promise<boolean>

const OLD_MAIN = 'a'.repeat(40)
const NEW_MAIN = 'b'.repeat(40)
const SHARED_FILE = 'scripts/core/db.ts'
const SESSION_WRAPPER_PID = 599
const SESSION_PID = 600
const CLOSE_PID = 610
const PROMISE_TURNS = 10_000
const MINUTE = 60_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function recordDecision(db: DatabaseSync, decision: Parameters<typeof recordDecisionWith>[1]): void {
  recordDecisionWith(db, decision, DECISION_EVENT_READS)
}

class LiveSession extends Node<NodeStep> {
  readonly taken: string[] = []
  private readonly rounds: (() => void)[] = []

  constructor(kind: NodeKind, private readonly db: DatabaseSync, clock: () => Date) {
    super(kind, { silentMs: SILENT_MS, repository: nodeRepositoryOf(db), clock, session: 'old', mode: 'live', env: { [slotsVariable(kind)]: '1' }, self: { pid: SESSION_PID, started: clock().toISOString() }, supply: nodeSupply() })
  }

  override async run(ctx: NodeContext): Promise<void> {
    return super.run({ ...ctx, codeSha: () => OLD_MAIN })
  }

  protected candidates(): QueuedTask[] {
    return []
  }

  protected async handle(lease: Lease): Promise<NodeStep> {
    this.taken.push(lease.taskKey)
    await new Promise<void>((resolve) => {
      this.rounds.push(resolve)
    })
    completeTask(this.db, cardTransitions(), this.clockIso(), lease, [])
    return { kind: 'completed', taskKey: lease.taskKey }
  }

  private clockIso(): string {
    return this.parts.clock().toISOString()
  }

  finish(): void {
    for (const round of this.rounds.splice(0))
      round()
  }
}

async function untilTrue(condition: () => boolean): Promise<void> {
  for (let turns = 0; turns < PROMISE_TURNS && !condition(); turns++)
    await Promise.resolve()
  if (!condition())
    throw new Error('the session never took its lease')
}

async function restartKeepsSession(node: LawNode): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), 'z1-restart-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  const date = (): Date => new Date('2026-11-09T18:45:26.000Z')
  const ts = (): string => date().toISOString()
  const launches = workerLaunches(reviewLaunch(() => []))
  const { close } = launches
  const sessionLaunch = launches[node as BusWorker]
  let alive: RunningProcess[] = [
    { pid: CLOSE_PID, args: `node pnpm.cjs --silent ${launchName(close)}` },
    { pid: SESSION_WRAPPER_PID, args: `node pnpm.cjs --silent ${launchName(sessionLaunch)}` },
    { pid: SESSION_PID, args: `node --import tsx ${sessionLaunch.markers[0]}` },
  ]
  const stopped: number[] = []
  const kind = node as NodeKind
  const session = new LiveSession(kind, db, date)
  recordWorkerStarted(db, ts(), session.actor, { pid: SESSION_PID, started: ts() })
  const task: QueuedTask = { queue: kind, cardId: 1776 }
  let head = OLD_MAIN
  const known: DetachedLaunch[] = [close, sessionLaunch]
  const supervisor = new BusSupervisor({
    known,
    wanted: () => known,
    start: (launch): BgResult => {
      alive = [...alive, { pid: 701, args: `node pnpm.cjs --silent ${launchName(launch)}` }]
      return { stdout: [], stderr: [], exitCode: 0 }
    },
    stop: async (instance, launch) => {
      if (launch === close) {
        queueTaskWithin(db, ts(), task)
        await untilTrue(() => session.taken.length === 1)
      }
      stopped.push(instance.pid)
      alive = alive.filter(each => each.pid !== instance.pid)
    },
    freeLeases: list => freeLeasesOf(LEASE_HOLDER_BUS, db, cardTransitions(), ts(), list),
    drain: busDrainOn({ supervisor: SUPERVISOR_BUS, cards: cardTransitions }, db, ts),
    processes: withoutRetiringOn(SUPERVISOR_BUS, () => alive, db),
    mainSince: () => [{ id: 1, sha: NEW_MAIN }],
    code: {
      head: () => head,
      holds: sha => sha === head,
      pull: () => {
        head = NEW_MAIN
      },
      changedSince: sha => sha === head ? [] : [SHARED_FILE],
      runs: () => new Set([SHARED_FILE]),
    },
    journal: () => {},
    now: () => date().getTime(),
  }, 0)
  const controller = new AbortController()
  const running = session.run({ pause: async () => {}, signal: controller.signal })
  try {
    await supervisor.step()
  }
  finally {
    session.finish()
    controller.abort()
    await running.catch(() => {})
  }
  const state = db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(keyOf(task))
  db.close()
  if (stopped.includes(SESSION_PID) || stopped.includes(SESSION_WRAPPER_PID))
    throw new Error(`the restart signalled the live ${node} session (stopped ${stopped.join(', ')})`)
  if ((state as { state?: string } | undefined)?.state !== 'completed')
    throw new Error(`the ${node} session did not finish its round: ${JSON.stringify(state)}`)
}

const BEATING_CARD = 1838
const BEATING_PR = 1738
const LEASING_NODES = ['answer', 'launch', 'review', 'witness'] as const

type LeasingNode = typeof LEASING_NODES[number]

interface RunsOnce { run: (ctx: NodeContext) => Promise<void> }

function untouched(part: string): never {
  throw new Error(`the ${part} ran on a lease the witness only lets lapse`)
}

type NodeBench = ReturnType<typeof mergeBench>

const LAPSING_NODES: Record<LeasingNode, (made: NodeBench, session: string) => RunsOnce & { readonly actor: string }> = {
  answer: (made, session) => new AnswerNode({ silentMs: SILENT_MS, db: made.db, answerer: async () => untouched('answerer'), ownerMerges: () => '', cardText: () => null, clock: made.clock.now, session, mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: scratchDir('z7-answer-'), exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, liveSession: () => null }),
  launch: (made, session) => new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter: { start: () => untouched('starter'), stop: () => {} }, clock: made.clock.now, session, mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, reportOf: reportSince(scratchDir('z7-launch-dir-')), machine: new MachineSessions(scratchDir('z7-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) }),
  review: (made, session) => new ReviewNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, publish: made.gitHub.publish, reviewer: async () => untouched('reviewer'), plan: () => fullReview('a fixed plan'), clock: made.clock.now, session, mode: 'shadow', env: {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) }),
  witness: (made, session) => new WitnessNode({ silentMs: SILENT_MS, db: made.db, clock: made.clock.now, session, mode: 'live', env: {}, shell: async () => untouched('witness shell'), trees: { baseOf: async () => untouched('witness tree'), withTree: async () => untouched('witness tree') } }),
}

function lapsingTask(node: LeasingNode): QueuedTask {
  return node === 'review' || node === 'witness' ? { queue: node, cardId: BEATING_CARD, pr: BEATING_PR, head: sha('7') } : { queue: node, cardId: BEATING_CARD }
}

function leaseOf(db: DatabaseSync, ts: string, task: QueuedTask, actor: string): Lease {
  const lease = leaseQueued(db, ts, keyOf(task), actor)
  if (lease === null)
    throw new Error(`the ${task.queue} task of #${task.cardId} was not leased`)
  return lease
}

interface LapseOutcome { stopped: number, waits: number }

async function lastLeaseLapses(node: LeasingNode, sessionBeats: boolean): Promise<LapseOutcome> {
  const made = mergeBench()
  try {
    const ts = (): string => made.clock.now().toISOString()
    const task = lapsingTask(node)
    const actor = `worker:${node}:worker-1`
    queueTask(made.db, ts(), task)
    let earlier: Lease | null = null
    for (let failure = 1; failure < FAILURES_TO_STOP; failure++) {
      earlier = leaseOf(made.db, ts(), task, actor)
      failTask(made.db, cardTransitions(), ts(), earlier, { reason: 'z7-earlier-round', withdraw: false }, SILENT_MS)
      made.clock.advance(MINUTE)
    }
    leaseOf(made.db, ts(), task, actor)
    made.clock.advance(LEASE_MS + MINUTE)
    if (sessionBeats && earlier !== null)
      recordHeartbeatOn(SESSION_BUS, made.db, ts(), leaseHeartbeat(earlier, `z7-${node}-session`), () => ({ context: 1000 }))
    made.clock.advance(MINUTE)
    const controller = new AbortController()
    await LAPSING_NODES[node](made, `${node}-node-1`).run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    return { stopped: eventsOf(made.db, CARD_STOPPED).length, waits: eventsOf(made.db, TASK_RELEASED).filter(release => typeof release.until === 'string').length }
  }
  finally {
    made.close()
  }
}

async function lapsedLeaseHeldByItsBeat(node: LeasingNode): Promise<void> {
  const beating = await lastLeaseLapses(node, true)
  if (beating.stopped !== 0 || beating.waits !== 1)
    throw new Error(`the ${node} node read a lapsed lease alone as a dead session and stopped a card whose session still beats: ${JSON.stringify(beating)}`)
  const silent = await lastLeaseLapses(node, false)
  if (silent.stopped !== 1)
    throw new Error(`the ${node} node did not stop a card whose lease lapsed and whose session is silent too: ${JSON.stringify(silent)}`)
}

function netwatchBeatsBesideItsPulse(): void {
  const db = openBus(path.join(scratchDir('z7-netwatch-'), 'bus.db'))
  try {
    const clock = new Clock()
    const gitHub = new FakeGitHub()
    let reachable = false
    const client: GitHub = (endpoint) => {
      if (!reachable)
        throw new Error('GitHub cannot be reached')
      return gitHub.client(endpoint)
    }
    const netWatch = new NetWatch(NETWATCH_BUS, ...watchedOn({ ...NETWATCH_BUS, heartbeats: SESSION_BUS }, db), client, clock.now, NETWATCH_SCRIPT, () => requiredCheckAt())
    const beat = (): string | undefined => lastProcessBeatsOn(SESSION_BUS, db).find(each => each.process === NETWATCH_SCRIPT)?.ts
    netWatch.poll()
    if (eventsOf(db, BUS_PULSE).length !== 0 || eventsOf(db, NETWATCH_SKIPPED).length !== 1 || beat() !== clock.now().toISOString())
      throw new Error('a netwatch that cannot reach GitHub left its liveness to the missing pulse alone, with no beat of its own')
    reachable = true
    clock.advance(TICK_MS)
    netWatch.poll()
    if (eventsOf(db, BUS_PULSE).length !== 1 || beat() !== clock.now().toISOString())
      throw new Error('a netwatch that reached GitHub did not beat beside its pulse')
  }
  finally {
    db.close()
  }
}

async function livenessFromTwoSignals(site: LawSite): Promise<void> {
  if (site === 'netwatch')
    return netwatchBeatsBesideItsPulse()
  if (!(LEASING_NODES as readonly LawSite[]).includes(site))
    throw new Error(`no reading of liveness is wired on ${site}`)
  await lapsedLeaseHeldByItsBeat(site as LeasingNode)
}

function scratchDir(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  roots.push(root)
  return root
}

class RelaunchingStarter implements CardStarter, SessionContinuer {
  started = 0
  continued = 0

  start(card: QueuedCard): CardStart {
    this.started += 1
    return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}

  continueFrom(card: QueuedCard, from: StartedCard): CardStart {
    this.continued += 1
    return { kind: 'started', card: { ...from, session: `s-${card.cardId}-c${this.continued}` } }
  }
}

type AnswerNodeRun = AnswerNodeOnTheBus & Pick<AnswerParts, 'dirty' | 'liveSession' | 'prepare' | 'mergeMain' | 'changedInTheTree' | 'treeState' | 'ownTree'>

async function runAnswerNode(parts: AnswerNodeRun): Promise<void> {
  const controller = new AbortController()
  await new AnswerNode(parts).run({ pause: async () => controller.abort(), signal: controller.signal })
}

class UpdateNodeUnderWitness extends UpdateNode {
  handleUnderWitness(lease: Lease): void {
    this.handle(lease)
  }

  candidatesUnderWitness(): QueuedTask[] {
    return this.candidates()
  }
}

type LaunchCheck = (made: ReturnType<typeof mergeBench>, starter: RelaunchingStarter) => void

async function usageLimitWaitsForItsReset(check: LaunchCheck = () => {}): Promise<void> {
  const made = mergeBench()
  try {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: 1711, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1711`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1711' }, legacy: false })
    made.tick()
    const starter = new RelaunchingStarter()
    const reset = new Date(made.clock.now().getTime() + 3_600_000).toISOString()
    const launchDir = scratchDir('z2-launch-dir-')
    const node = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, resulted: () => false, handedOff: handoffWrittenSince(launchDir), reportOf: reportSince(launchDir), collected: () => 'report-missing: no report was written', usageLimitedUntil: () => reset, machine: new MachineSessions(scratchDir('z2-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    made.tick()
    node.stopOverdue()
    made.clock.advance(3_600_000 + TICK_MS)
    node.stopOverdue()
    if (eventsOf(made.db, CARD_STOPPED).length > 0 || eventsOf(made.db, BOARD_ALARM).length > 0)
      throw new Error('a session that ended on the usage limit stopped as a fault')
    if (!eventsOf(made.db, CARD_WAITING).some(wait => wait.reason === 'usage-limit') || starter.continued !== 1)
      throw new Error('a session that ended on the usage limit was not launched again after its reset')
    check(made, starter)
  }
  finally {
    made.close()
  }
}

async function loadTimeoutIsPushed(): Promise<void> {
  const made = mergeBench()
  try {
    const trees = scratchDir('z2-answer-')
    const ts = made.clock.now().toISOString()
    const text = 'card: #1775 a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-1775\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n'
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: 1775, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:1775`, payload: { card: '#1775', lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 1775, pr: null, head: null, dedupeKey: `${CARD_STARTED}:1775`, payload: { session: 'card-session-1', worktree: path.join(trees, 'mc-1775'), branch: 'feat/card-1775', base: sha('1') }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: 1775, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:1775`, payload: { reason: 'question.agent', detail: 'a question' }, legacy: false })
    made.tick()
    const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
    queueTask(made.db, ts, { queue: 'answer', cardId: 1775, stop })
    const worktree = path.join(trees, 'mc-1775')
    mkdirSync(worktree)
    writeFileSync(path.join(worktree, 'construct.json'), JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: ['pnpm run gate'] } }))
    const answers = path.join(trees, 'answers')
    const answerer = claudeAnswerer(answers, {
      client: claudeClient,
      cardText: () => text,
      available: () => true,
      remoteHead: () => sha('a'),
      spawn: async (run) => {
        gateLines(['pnpm run gate'], false, 'outside the change: scripts/tests/supervisor/stalled-sessions.test.ts > holds — Test timed out in 5000ms.; CI judges').forEach(line => run.onLine?.(line))
        writeFileSync(ownerQuestionPath(answers, 'card-session-1', 1), writtenQuestion('stalled-sessions: timeout; may the bus push?'))
        writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
        return 0
      },
      newSession: () => 'answer-1',
      now: Date.now,
      publish: () => {},
      pending: () => [],
      underLoad: LAUNCH_BUS,
    })
    let pushed = 0
    const publish = (): void => {
      pushed += 1
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:1', cardId: 1775, pr: 9775, head: null, dedupeKey: `${PR_OPENED}:1775:9775`, payload: { pr: 9775 }, legacy: false })
    }
    await runAnswerNode({ silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, publishing: { committed: () => true, publish } })
    if (pushed !== 1 || eventsOf(made.db, OWNER_WAIT_OPENED).length > 0 || eventsOf(made.db, CARD_STOPPED).length !== 1)
      throw new Error('a timeout under load outside the touches was asked of the owner instead of pushed')
  }
  finally {
    made.close()
  }
}

const ABANDONED_PR = 1493

interface AbandonedRunBench { db: DatabaseSync, gitHub: FakeGitHub, clock: Clock, client: GitHub, busTick: BusTick }

function abandonedRunBench(): AbandonedRunBench {
  const db = openBus(path.join(scratchDir('z2-update-'), 'bus.db'))
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  const url = 'https://api.github.com/repos/{owner}/{repo}/check-runs/77/annotations'
  const client: GitHub = (endpoint) => {
    if (endpoint === 'repos/{owner}/{repo}/check-runs/77/annotations')
      return { status: 200, headers: {}, body: [{ title: ABANDONED_TITLE }] }
    const response = gitHub.client(endpoint)
    if (!endpoint.includes('/check-runs'))
      return response
    const body = response.body as { check_runs: { name: string, conclusion: string | null }[] }
    return { ...response, body: { check_runs: body.check_runs.map(check => check.name === 'required' && check.conclusion === 'failure' ? { ...check, id: 77, output: { annotations_count: 1, annotations_url: url } } : check) } }
  }
  const busTick = new BusTick(db, busProjections(), benchNetWatch(db, client, clock.now), clock.now)
  busTick.run()
  clock.advance(TICK_MS)
  gitHub.open({ number: ABANDONED_PR, required: 'failure', failed: [], runs: [{ id: 4343, run_attempt: 1, status: 'completed', conclusion: 'failure' }] })
  busTick.run()
  clock.advance(TICK_MS)
  return { db, gitHub, clock, client, busTick }
}

function updateNodeOn({ db, gitHub, clock, client }: AbandonedRunBench): UpdateNodeUnderWitness {
  return new UpdateNodeUnderWitness({ silentMs: SILENT_MS, db, gitHub: client, put: gitHub.put, post: gitHub.post, publish: gitHub.publish, clock: clock.now, settle: () => {}, session: 'update-node-1', mode: 'live', env: {} })
}

function abandonedRunIsRerun(): void {
  const bench = abandonedRunBench()
  const { db, gitHub, clock } = bench
  try {
    const ts = clock.now().toISOString()
    if (answerCandidates(answerParts().answers(db), ts, answerParts()).some(task => task.pr === ABANDONED_PR))
      throw new Error('a required red only from abandoned jobs queued an answer')
    for (const task of updateCandidates(updateRepositoriesOf(db, cardTransitions(), SILENT_MS).repository, ts).filter(each => each.pr === ABANDONED_PR))
      queueTaskWithin(db, ts, task)
    const lease = leaseNext(db, pullRequests(db), ts, 'update', 'worker:update:worker-1')
    if (lease === null)
      throw new Error('a required red only from abandoned jobs queued no rerun')
    updateNodeOn(bench).handleUnderWitness(lease)
    if (gitHub.reruns.join() !== '4343' || db.prepare('SELECT 1 FROM events WHERE type = ?').get(CI_RERUN_REQUESTED) === undefined)
      throw new Error('the abandoned run was not re-run')
  }
  finally {
    db.close()
  }
}

type LaunchedNode = RunsOnce & { readonly actor: string }

function restartLaunched(made: NodeBench, session: string): LaunchedNode {
  const worker = new RestartWorker({ ...restartRepositoriesOf(made.db, SILENT_MS), processes: { commandLine: () => null, signalGroup: () => {} }, launchSwitchedOn: () => true, clock: made.clock.now, session })
  return { actor: worker.actor, run: async () => {
    worker.step()
    worker.step()
  } }
}

const LIVE_REVIEWED_PR = 1739

function afterALiveReview(made: NodeBench): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:worker-1', cardId: LIVE_REVIEWED_PR + 100, pr: LIVE_REVIEWED_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:z5:${LIVE_REVIEWED_PR}`, payload: { head: sha('a'), verdict: 'pass', findings: [] }, legacy: false })
}

const LAUNCHED_NODES: Record<LawNode, (made: NodeBench, session: string) => LaunchedNode> = {
  ...LAPSING_NODES,
  close: (made, session) => new CloseNode({ silentMs: SILENT_MS, db: made.db, reported: () => 'run', clock: made.clock.now, session, parking: scratchDir('z5-close-parking-'), mode: 'shadow', env: {} }),
  merge: (made, session) => {
    afterALiveReview(made)
    return new MergeNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session, run: null, mode: 'shadow', env: {} })
  },
  restart: restartLaunched,
  update: (made, session) => {
    afterALiveReview(made)
    return new UpdateNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session, mode: 'live', env: {} })
  },
}

const RELAUNCHED_SESSIONS = ['z5-first-launch', 'z5-second-launch']

async function eachNodeLaunchWritesItsOwnStart(node: LawNode): Promise<void> {
  const made = mergeBench()
  const quiet = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const before = eventsOf(made.db, WORKER_STARTED).length
    for (const [earlier, session] of RELAUNCHED_SESSIONS.entries()) {
      const launched = LAUNCHED_NODES[node](made, session)
      const controller = new AbortController()
      await launched.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
      const starts = eventsOf(made.db, WORKER_STARTED)
      const own = starts.filter(start => start.worker === launched.actor)
      if (starts.length - before !== earlier + 1 || own.length !== 1)
        throw new Error(`launch ${earlier + 1} of the ${node} node as ${launched.actor} wrote ${own.length} ${WORKER_STARTED} of its own, ${starts.length - before} in all`)
    }
  }
  finally {
    quiet.mockRestore()
    made.close()
  }
}

async function everyLaunchWritesItsEvent(node: LawNode): Promise<void> {
  await eachNodeLaunchWritesItsOwnStart(node)
  if (node !== 'launch')
    return
  return usageLimitWaitsForItsReset((made, starter) => {
    const starts = eventsOf(made.db, CARD_STARTED).length
    const continuations = eventsOf(made.db, CARD_CONTINUED).length
    if (starter.started !== 1 || starts !== starter.started || continuations !== starter.continued)
      throw new Error(`launches and their events differ: ${starter.started} starts wrote ${starts} ${CARD_STARTED}, ${starter.continued} continuations wrote ${continuations} ${CARD_CONTINUED}`)
  })
}

const OWNER_LAUNCHED_CARD = 1819

async function ownerLaunchPastConditions(node: LawNode): Promise<void> {
  if (node !== 'launch')
    throw new Error(`no owner launch is wired on ${node}`)
  const made = mergeBench()
  try {
    const ts = (): string => made.clock.now().toISOString()
    const text = `card: #${OWNER_LAUNCHED_CARD} held [implement/construct/S/cheap/auto] · depends — · blocks —\n\nLaunch it.\n`
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: OWNER_LAUNCHED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:z10`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'z10', text, textSha: textSha(text) }, legacy: false })
    made.tick()
    appendEvent(made.db, { ts: ts(), type: CARD_HELD, actor: OWNER, cardId: OWNER_LAUNCHED_CARD, pr: null, head: null, dedupeKey: `${CARD_HELD}:z10`, payload: { request: 1, reason: 'held' }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: COMMAND_EXECUTED, actor: OWNER, cardId: OWNER_LAUNCHED_CARD, pr: null, head: null, dedupeKey: `${COMMAND_EXECUTED}:z10`, payload: { command: ownerMoveCommand('launch', OWNER_LAUNCHED_CARD), event_id: 1, ok: true }, legacy: false })
    reduce(made.db, 'pending', busProjections())
    let started = 0
    const starter: CardStarter = { start: (card) => {
      started += 1
      return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
    }, stop: () => {} }
    const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, reportOf: reportSince(scratchDir('z10-launch-dir-')), machine: new MachineSessions(scratchDir('z10-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    if (started !== 1 || eventsOf(made.db, CARD_STARTED).length !== 1)
      throw new Error(`the owner's launch of held card #${OWNER_LAUNCHED_CARD} started ${started} sessions`)
  }
  finally {
    made.close()
  }
}

const HELD_CARD = 1754
const HELD_PR = 1654

async function liveSessionWaitIsRecordedAndLifted(node: LawNode): Promise<void> {
  if (node !== 'answer')
    throw new Error(`no wait of the ${node} node is wired to its record and the one who lifts it`)
  const made = mergeBench()
  try {
    const trees = scratchDir('z4-answer-')
    const worktree = path.join(trees, `mc-${HELD_CARD}`)
    mkdirSync(worktree, { recursive: true })
    const text = `card: #${HELD_CARD} a-held-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${HELD_CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
    const ts = (): string => made.clock.now().toISOString()
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: HELD_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${HELD_CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${HELD_CARD}` }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: HELD_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${HELD_CARD}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${HELD_CARD}`, base: sha('1') }, legacy: false })
    made.gitHub.open({ number: HELD_PR, review: 'failure' })
    appendEvent(made.db, { ts: ts(), type: REVIEW_RECORDED, actor: 'worker:review:worker-1', cardId: HELD_CARD, pr: HELD_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:${HELD_CARD}:${sha('a')}`, payload: { head: sha('a'), verdict: 'changes', findings: [] }, legacy: false })
    made.tick()
    let live: string | null = `a live session runs in ${worktree}`
    const answers: string[] = []
    const answered = (): number => answers.length
    const parts: AnswerNodeRun = { silentMs: SILENT_MS, db: made.db, answerer: async () => {
      answers.push('answer-session')
      return { session: 'card-session-1', resumed: true, before: sha('a'), after: sha('e'), owner: null }
    }, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: path.join(trees, 'worktrees'), exists: existsSync, branchOf: () => `feat/card-${HELD_CARD}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => live, prepare: () => {}, mergeMain: () => () => ({ kind: 'refused', why: 'no main in the bench' }) }
    await runAnswerNode(parts)
    const record = eventsOf(made.db, TASK_RELEASED).find(wait => wait.reason === LIVE_SESSION_IN_THE_TREE)
    if (answered() !== 0 || record === undefined || typeof record.until !== 'string')
      throw new Error('an answer held by a live session in the card tree left no wait record with its until')
    live = null
    made.clock.advance(HOLD_RECHECK_MS)
    made.tick()
    await runAnswerNode(parts)
    if (answered() !== 1 || eventsOf(made.db, CARD_ANSWERED).length !== 1)
      throw new Error('the answer wait was not lifted once the live session in the card tree ended')
  }
  finally {
    made.close()
  }
}

const RETRIED_CARD = 1837
const RETRIED_PR = 1737
const RETRY_AFTER_MS = 60 * MINUTE

function noOwnerQuestion(db: DatabaseSync, site: LawSite): void {
  for (const type of [BOARD_ALARM, OWNER_WAIT_OPENED, CARD_STOPPED, SESSION_STALLED]) {
    if (eventsOf(db, type).length > 0)
      throw new Error(`an infrastructure failure in ${site} was raised as ${type}, not retried`)
  }
}

function queuedAgain(db: DatabaseSync, queue: string, site: LawSite): void {
  const states = (db.prepare('SELECT state FROM tasks WHERE queue = ?').all(queue) as { state: string }[]).map(row => row.state)
  if (states.join() !== 'queued')
    throw new Error(`the ${queue} task of ${site} is ${states.join() || 'gone'} after an infrastructure failure, not queued again`)
}

async function reviewFailureIsRetried(): Promise<void> {
  const made = mergeBench()
  try {
    made.gitHub.open({ number: RETRIED_PR })
    made.tick()
    detectReview(made)
    const sessions: number[] = []
    const reviewed = (): number => sessions.length
    const reviewer: Reviewer = async (lease) => {
      sessions.push(lease.leaseGen)
      if (sessions.length === 1)
        throw new Error('the reviewer session ended on its usage limit')
      return { verdict: 'pass', findings: [], session: `reviewer-${lease.pr}` }
    }
    const review = async (): Promise<void> => {
      const controller = new AbortController()
      await new ReviewNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, publish: made.gitHub.publish, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'review-node-1', mode: 'shadow', env: {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) }).run({ pause: async () => controller.abort(), signal: controller.signal })
    }
    await review()
    if (reviewed() !== 1 || eventsOf(made.db, REVIEW_RECORDED).length > 0)
      throw new Error(`a failed reviewer session was recorded as a verdict after ${reviewed()} sessions`)
    noOwnerQuestion(made.db, 'review')
    queuedAgain(made.db, 'review', 'review')
    made.clock.advance(RETRY_AFTER_MS)
    made.tick()
    await review()
    if (reviewed() !== 2 || eventsOf(made.db, REVIEW_RECORDED).length !== 1)
      throw new Error('the review that failed on its usage limit was not run again')
  }
  finally {
    made.close()
  }
}

const LEFT_CARD = 1836
const LEFT_PR = 1736

interface WitnessedCard { db: DatabaseSync, trees: WitnessTrees }

const WITNESSED_BODY = 'Write done.txt.\n\nWitnesses:\n- `test -f done.txt` exits 0; red on main'

function witnessedText(touches: string[], body: string): string {
  return parkingFileText({ card: `#${LEFT_CARD} witnessed [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/witnessed', touches, continue: 'stop', who: 'shift', body })
}

interface WitnessedWorld { body?: string, amend?: (db: DatabaseSync) => void }

async function onAWitnessedCard(run: (card: WitnessedCard) => Promise<void>, world: WitnessedWorld = {}): Promise<void> {
  const root = scratchDir('witnessed-card-')
  const repo = path.join(root, 'repo')
  const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  const commit = (file: string): string => {
    writeFileSync(path.join(repo, file), `${file}\n`)
    git('add', file)
    git('commit', '-q', '-m', file)
    return git('rev-parse', 'HEAD')
  }
  execFileSync('git', ['init', '-q', repo])
  const base = commit('README.md')
  const head = commit('done.txt')
  const db = openBus(path.join(root, 'bus.db'))
  try {
    const text = witnessedText(['done.txt'], world.body ?? WITNESSED_BODY)
    appendEvent(db, { ts: '2026-10-21T10:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: LEFT_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${LEFT_CARD}`, payload: { card: `#${LEFT_CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
    world.amend?.(db)
    appendEvent(db, { ts: '2026-10-21T10:01:00.000Z', type: PR_OBSERVED, actor: 'netwatch', cardId: LEFT_CARD, pr: LEFT_PR, head, dedupeKey: `${PR_OBSERVED}:${LEFT_PR}:${head}`, payload: { card_id: LEFT_CARD, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, body_sha: 'a'.repeat(64) }, legacy: false })
    reduce(db, 'pending', busProjections())
    const turns = new SetupTurns()
    await run({ db, trees: { baseOf: async () => base, withTree: async (at, inTree) => withWorktreeAsync(repo, at, inTree, turns) } })
  }
  finally {
    db.close()
  }
}

async function witnessTimeoutIsRetried(): Promise<void> {
  await onAWitnessedCard(async ({ db, trees }) => {
    let now = Date.parse('2026-10-21T10:02:00.000Z')
    let runs = 0
    const shell: TimedShell = async (_command, cwd) => {
      runs += 1
      return runs === 1 ? { status: null, output: '', timedOut: true } : { status: existsSync(path.join(cwd, 'done.txt')) ? 0 : 1, output: '', timedOut: false }
    }
    const witness = async (): Promise<void> => {
      const controller = new AbortController()
      await new WitnessNode({ silentMs: SILENT_MS, db, clock: () => new Date(now), session: 'witness-1', mode: 'live', env: {}, shell, trees }).run({ pause: async () => controller.abort(), signal: controller.signal })
    }
    await witness()
    if (runs === 0 || eventsOf(db, WITNESS_RECORDED).length > 0)
      throw new Error('a witness command that timed out under load was recorded as a verdict')
    noOwnerQuestion(db, 'witness')
    queuedAgain(db, 'witness', 'witness')
    const timedOut = runs
    now += RETRY_AFTER_MS
    await witness()
    if (runs === timedOut || eventsOf(db, WITNESS_RECORDED).length !== 1)
      throw new Error('the witness that timed out under load was not run again')
  })
}

type WatchMemoryDeps = Pick<WatchDeps, 'lastBusId' | 'deniedUpTo' | 'releasedUpTo' | 'windowPrs' | 'ownRequest' | 'stalls' | 'stuck' | 'wokenSignals'>

function windowWakesOnARunNotOnOneFailure(): void {
  const deps: WatchMemoryDeps = { lastBusId: () => 0, deniedUpTo: () => [], releasedUpTo: () => [], windowPrs: () => new Set(), ownRequest: () => false, stalls: () => [], stuck: () => [], wokenSignals: () => new Map() }
  const state = watchState(deps as WatchDeps)
  const denial = (id: number): WatchEvent => ({ id, type: POLICY_DENIED, cardId: RETRIED_CARD, pr: RETRIED_PR, head: sha('d'), payload: JSON.stringify({ command: 'record_witness', kind: 'technical', reason: 'witness_unrun' }) })
  const release = (id: number): WatchEvent => ({ id, type: TASK_RELEASED, cardId: RETRIED_CARD, pr: null, head: null, payload: JSON.stringify({ queue: 'launch', task_key: `launch:${RETRIED_CARD}`, reason: 'usage-limit' }) })
  const denials = [1, 2].map(id => wakesTheWindow(state, denial(id)))
  if (denials.join() !== 'false,true')
    throw new Error(`technical denials in a row woke the window as ${denials.join()}, not on the second`)
  if (busLine(denial(2)).includes('owner'))
    throw new Error(`a technical denial reads as the owner's: ${busLine(denial(2))}`)
  const releases = [3, 4, 5].map(id => wakesTheWindow(state, release(id)))
  if (releases.join() !== 'false,false,true')
    throw new Error(`usage-limit releases in a row woke the window as ${releases.join()}, not on the third`)
}

function deadSilentSessionIsRequeued(): void {
  const db = openBus(path.join(scratchDir('z2-supervisor-'), 'bus.db'))
  try {
    const leasedAt = Date.parse('2026-11-09T08:00:00.000Z')
    const task: QueuedTask = { queue: 'launch', cardId: RETRIED_CARD, generation: 'g1' }
    queueTask(db, new Date(leasedAt).toISOString(), task)
    const lease = leaseQueued(db, new Date(leasedAt).toISOString(), keyOf(task), 'worker:launch:worker-1')
    if (lease === null)
      throw new Error('the launch task was not leased')
    appendEvent(db, { ts: new Date(leasedAt + MINUTE).toISOString(), type: SESSION_HEARTBEAT, actor: 'worker:launch:worker-1', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_HEARTBEAT}:${lease.taskKey}:1`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, session: 'z2-dead-session', context: 1000 }, legacy: false })
    const unreadable: OverTime = { check: () => {
      throw new Error('the round times are unreadable under load')
    } }
    const sweep = new StalledSessions(() => new Date(leasedAt + STALLED_AFTER_MS + 2 * MINUTE), { rounds: stalledRoundsOf(db, cardTransitions()), trees: new InMemoryProcessTable({ cwds: { kind: 'unreadable', why: 'the witness reads no card tree' } }), lifeOf: () => 'dead', stop: () => {}, spendOf: () => null, pulseOf: () => null, overTime: unreadable })
    const lines = sweep.step()
    if (!lines.some(line => line.endsWith('retried on the next sweep')))
      throw new Error(`a failed reading of the round times was not left to the next sweep: ${lines.join('; ')}`)
    if (eventsOf(db, CARD_SESSION_ENDED).length !== 1)
      throw new Error('the dead silent session was not ended')
    noOwnerQuestion(db, 'supervisor')
    queuedAgain(db, 'launch', 'supervisor')
  }
  finally {
    db.close()
  }
}

async function infrastructureFailureIsRetried(site: LawSite): Promise<void> {
  const retries: Partial<Record<LawSite, () => unknown>> = { launch: usageLimitWaitsForItsReset, answer: loadTimeoutIsPushed, update: abandonedRunIsRerun, review: reviewFailureIsRetried, witness: witnessTimeoutIsRetried, window: windowWakesOnARunNotOnOneFailure, supervisor: deadSilentSessionIsRequeued }
  const retry = retries[site]
  if (retry === undefined)
    throw new Error(`no infrastructure retry is wired on ${site}`)
  await retry()
}

const IMPORTED = 'scripts/a.ts'
const IMPORTER = 'scripts/b.ts'

function treeWithAnImporter(worktree: string): void {
  const files: Record<string, string> = {
    'construct.json': `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [] } })}\n`,
    [IMPORTED]: 'export const a = 1\n',
    [IMPORTER]: 'import { a } from \'./a.js\'\n\nexport const b = a\n',
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), text)
  }
  execFileSync('git', ['init', '-q', worktree])
  execFileSync('git', ['-C', worktree, 'add', '-A'])
  execFileSync('git', ['-C', worktree, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', 'commit', '-q', '-m', 'base'])
  execFileSync('git', ['-C', worktree, 'update-ref', 'refs/remotes/origin/main', 'HEAD'])
}

async function directImporterWidened(node: LawNode): Promise<void> {
  if (node !== 'answer')
    throw new Error(`no direct-importer widening is wired on ${node}`)
  const made = mergeBench()
  try {
    const home = scratchDir('z3-answer-')
    const worktree = path.join(home, 'mc-1775')
    treeWithAnImporter(worktree)
    const ts = made.clock.now().toISOString()
    const text = `card: #1775 a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-1775\ntouches: ${IMPORTED}\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: 1775, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:1775`, payload: { card: '#1775', lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 1775, pr: null, head: null, dedupeKey: `${CARD_STARTED}:1775`, payload: { session: 'card-session-1', worktree, branch: 'feat/card-1775', base: sha('1') }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: 1775, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:1775`, payload: { reason: 'question.agent', detail: 'the importer follows the export' }, legacy: false })
    made.tick()
    const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: 1775, stop })
    const heads = [sha('a'), sha('e')]
    const answerer = claudeAnswerer(path.join(home, 'answers'), {
      client: claudeClient,
      cardText: () => text,
      available: () => true,
      remoteHead: () => heads.shift() ?? null,
      spawn: async (run) => {
        writeFileSync(path.join(worktree, IMPORTED), 'export const a = 2\n')
        writeFileSync(path.join(worktree, IMPORTER), 'import { a } from \'./a.js\'\n\nexport const b = a + 1\n')
        ranTheGreenGate(run)
        writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
        return 0
      },
      newSession: () => 'new-session',
      now: Date.now,
      publish: () => {},
      pending: () => [IMPORTED, IMPORTER],
    })
    await runAnswerNode({ silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {} })
    if (eventsOf(made.db, CARD_ANSWERED).length !== 1 || eventsOf(made.db, OWNER_WAIT_OPENED).length > 0 || eventsOf(made.db, SCOPE_WIDENED).length !== 1)
      throw new Error('an answer that edits a direct importer of a touched file was stopped for the owner instead of widened')
  }
  finally {
    made.close()
  }
}

const REVIEW_SESSION_PID = 900
const OBEDIENT_PNPM_PID = 901
const LINGERING_PNPM_PID = 902
const STARTED = 'Wed Nov 11 00:00:00 2026'
const REVIEW_PR = 1810

async function finishedReviewLeavesNoDescendant(): Promise<void> {
  const dir = scratchDir('z1-review-')
  const held: InMemoryProcesses = { rows: [] }
  const rowsNow = (): ProcessRow[] => held.rows as ProcessRow[]
  const row = (pid: number, ppid: number, command: string): ProcessRow => ({ pid, ppid, pgid: pid, started: STARTED, command })
  const without = (pid: number): void => {
    held.rows = rowsNow().filter(each => each.pid !== pid)
  }
  const ticks: (() => void)[] = []
  const signalled: string[] = []
  let polls = 0
  const descendants: SessionDescendants = {
    table: new InMemoryProcessTable(held),
    end: (pid, signal) => {
      signalled.push(`${pid}:${signal}`)
      without(pid)
    },
    pause: async () => {
      polls += 1
      if (polls === 1)
        without(OBEDIENT_PNPM_PID)
    },
    every: (tick) => {
      ticks.push(tick)
      return () => ticks.splice(0)
    },
    sampleMs: 1,
    graceMs: 3,
  }
  const aliveAtRemoval: number[][] = []
  const trees = new ReviewTrees('/repo', dir, {
    git: (_cwd, args) => {
      if (args[1] === 'remove')
        aliveAtRemoval.push(rowsNow().map(each => each.pid))
    },
    worktrees: () => [],
    prepare: () => {},
    state: () => ({ head: sha('a'), status: [] }),
  })
  const start: ReviewStart = { env: process.env, gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, descendants }
  const reviewer = claudeReviewer(claudeClient, trees, start, async (params) => {
    held.rows = [
      row(REVIEW_SESSION_PID, process.pid, `agent ${params.sessionId}`),
      row(OBEDIENT_PNPM_PID, REVIEW_SESSION_PID, 'node pnpm.cjs install'),
      row(LINGERING_PNPM_PID, OBEDIENT_PNPM_PID, 'node pnpm.cjs install --lockfile-only'),
    ]
    for (const tick of ticks)
      tick()
    writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
    held.rows = rowsNow().filter(each => each.pid !== REVIEW_SESSION_PID).map(each => each.pid === OBEDIENT_PNPM_PID ? { ...each, ppid: 1 } : each)
    return 0
  }, () => {}, MINUTE)
  const gitHub = new FakeGitHub()
  gitHub.open({ number: REVIEW_PR })
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await dryRun(gitHub.client, reviewer, () => fullReview('a law witness'), REVIEW_PR)
  }
  finally {
    quiet.mockRestore()
  }
  if (aliveAtRemoval.length !== 1)
    throw new Error(`the finished review removed its tree ${aliveAtRemoval.length} times, not once`)
  if (aliveAtRemoval[0]!.length > 0)
    throw new Error(`descendants of the finished review session were alive when its tree was removed: ${aliveAtRemoval[0]!.join(', ')}`)
  if (signalled.some(each => each.startsWith(`${OBEDIENT_PNPM_PID}:`)) || !signalled.includes(`${LINGERING_PNPM_PID}:SIGTERM`))
    throw new Error(`the review did not wait for a descendant that ended in time, or left one that did not: ${signalled.join(', ')}`)
}

async function reviewKeepsSessionAndLeavesNoDescendant(node: LawNode): Promise<void> {
  if (node !== 'review')
    throw new Error(`no wait for the descendants of a finished session is wired on ${node}`)
  await restartKeepsSession(node)
  await finishedReviewLeavesNoDescendant()
}

const AMENDED_CARD = 1781
const ADMITTED_PROSE = 'The text admitted at 14:59.'
const AMENDED_PROSE = 'The widening amended at 15:35.'

function amendedCardBody(prose: string): string {
  return `card: #${AMENDED_CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${AMENDED_CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\n${prose}\n`
}

function admitBody(made: ReturnType<typeof mergeBench>, key: string, text: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: AMENDED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${key}`, payload: { card: `#${AMENDED_CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: key, text, textSha: textSha(text) }, legacy: false })
}

async function launchBodyFromLatestAdmission(node: LawNode): Promise<void> {
  if (node !== 'launch')
    throw new Error(`no read of the card body from the latest admission is wired on ${node}`)
  const made = mergeBench()
  try {
    admitBody(made, 'admission-1', amendedCardBody(ADMITTED_PROSE))
    made.tick()
    const starter = new RelaunchingStarter()
    const launchDir = scratchDir('z3-launch-dir-')
    const handoff = path.join(launchDir, `report-${AMENDED_CARD}.md`)
    const build = handoffBuilder(launchDir, claudeClient)
    const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => true, handedOff: () => existsSync(handoff), buildHandoff: build, machine: new MachineSessions(scratchDir('z3-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    made.tick()
    admitBody(made, 'admission-2', amendedCardBody(AMENDED_PROSE))
    if (cardBodyText(made.db, AMENDED_CARD)?.includes(AMENDED_PROSE) === true)
      throw new Error('the fold already holds the amend, so the witness proves nothing about a fold behind it')
    launch.stopOverdue()
    if (!existsSync(handoff) || !readFileSync(handoff, 'utf8').includes(AMENDED_PROSE))
      throw new Error('a launch after an amend continued from the folded body, not the latest admission')
  }
  finally {
    made.close()
  }
}

const STOPPED_CARD = 1791
const STOP_READER = 'eslint.config.mjs'
const STOP_KEPT = 'scripts/ports/isolation.ts'
const STOP_QUESTION = `the touches do not cover ${STOP_READER}; widen them`

function stoppedCardBody(): string {
  return `card: #${STOPPED_CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${STOPPED_CARD}\ntouches: scripts/a.ts\ncontinue: auto\nwho: shift\n\nDo it.\n`
}

async function launchStopSpendsNoContinuation(node: LawNode): Promise<void> {
  if (node !== 'launch')
    throw new Error(`no launch stop reason is wired on ${node}`)
  const made = mergeBench()
  try {
    const worktree = scratchDir('z8-launch-')
    mkdirSync(path.join(worktree, path.dirname(STOP_READER)), { recursive: true })
    writeFileSync(path.join(worktree, STOP_READER), 'export const map = {}\n')
    const text = stoppedCardBody()
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:admission-1`, payload: { card: `#${STOPPED_CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1', text, textSha: textSha(text) }, legacy: false })
    made.tick()
    const starter = new RelaunchingStarter()
    const started: CardStarter = { start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }), stop: () => {} }
    const launchDir = scratchDir('z8-launch-dir-')
    const handoff = ['current card: #1791', 'queue: #1791', 'done: x', 'not done: x', 'delegation: none', 'next task: x', 'local decisions: none', 'owner waits: none', 'decisions: none', 'intake tokens: none', 'stop reason: the touches miss a reader', 'continue when: now'].join('\n')
    writeFileSync(path.join(launchDir, `report-${STOPPED_CARD}.md`), `${handoff}\n${questionBlock(STOP_QUESTION, { kind: 'outside-touches', paths: [STOP_READER] })}\n`)
    const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter: started, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => true, handedOff: handoffWrittenSince(launchDir), reportOf: reportSince(launchDir), machine: new MachineSessions(scratchDir('z8-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    made.tick()
    launch.stopOverdue()
    const stops = eventsOf(made.db, CARD_STOPPED)
    if (starter.continued !== 0 || eventsOf(made.db, CARD_CONTINUED).length > 0)
      throw new Error('a session that stopped on a path outside the touches was continued')
    if (stops.length !== 1 || stops[0]!.code !== OUTSIDE_TOUCHES || JSON.stringify(stops[0]!.paths) !== JSON.stringify([STOP_READER]) || stops[0]!.stop_reason !== 'the touches miss a reader')
      throw new Error(`the stop outside the touches did not record its reason and paths: ${JSON.stringify(stops)}`)
  }
  finally {
    made.close()
  }
}

async function answerStopSpendsNoRestart(node: LawNode): Promise<void> {
  if (node !== 'answer')
    throw new Error(`no answer stop reason is wired on ${node}`)
  const made = mergeBench()
  try {
    const trees = scratchDir('z8-answer-')
    const ts = made.clock.now().toISOString()
    const text = stoppedCardBody()
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${STOPPED_CARD}`, payload: { card: `#${STOPPED_CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${STOPPED_CARD}`, payload: { session: 'card-session-1', worktree: path.join(trees, `mc-${STOPPED_CARD}`), branch: `feat/card-${STOPPED_CARD}`, base: sha('1') }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${STOPPED_CARD}`, payload: { reason: 'question.agent', detail: 'a question' }, legacy: false })
    made.tick()
    const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
    queueTask(made.db, ts, { queue: 'answer', cardId: STOPPED_CARD, stop })
    let sessions = 0
    const answerer: Answerer = async () => {
      sessions += 1
      return { session: `answer-${sessions}`, resumed: false, atContextWarn: true, before: sha('a'), after: sha('a'), owner: widening(STOP_QUESTION, STOP_KEPT) }
    }
    await runAnswerNode({ silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => readFileSync('architecture/owner-merges.md', 'utf8'), cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [STOP_KEPT] })
    if (sessions !== 1)
      throw new Error(`an answer session that stopped outside the touches was restarted: ${sessions} sessions`)
    if (eventsOf(made.db, CARD_STOPPED).at(-1)?.code !== OUTSIDE_TOUCHES)
      throw new Error('the answer stop outside the touches did not record its code')
  }
  finally {
    made.close()
  }
  await answerRoundWaitsForTheOwnersDecision()
}

async function answerRoundWaitsForTheOwnersDecision(): Promise<void> {
  const made = mergeBench()
  try {
    const trees = scratchDir('z8-answer-question-')
    const ts = made.clock.now().toISOString()
    const text = stoppedCardBody()
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${STOPPED_CARD}`, payload: { card: `#${STOPPED_CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${STOPPED_CARD}`, payload: { session: 'card-session-1', worktree: path.join(trees, `mc-${STOPPED_CARD}`), branch: `feat/card-${STOPPED_CARD}`, base: sha('1') }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${STOPPED_CARD}`, payload: { reason: 'question.agent', detail: 'the owner decides the card version' }, legacy: false })
    made.tick()
    const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
    queueTask(made.db, ts, { queue: 'answer', cardId: STOPPED_CARD, stop })
    let sessions = 0
    const answerer = async (): Promise<{ session: string, resumed: boolean, before: string, after: string, owner: null }> => {
      sessions += 1
      return { session: `answer-${sessions}`, resumed: false, before: sha('a'), after: sha('a'), owner: null }
    }
    for (let round = 0; round < 2; round += 1) {
      await runAnswerNode({ silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {} })
      made.tick()
    }
    if (sessions !== 1)
      throw new Error(`an answer round started on an open question with no decision since its empty round: ${sessions} sessions`)
  }
  finally {
    made.close()
  }
}

const DECIDED_CARD = 1834
const DECIDED_PR = DECIDED_CARD - 100
const DECISION_ON_THE_CARD = 813
const DECIDED_QUESTION = 'may the retry back off?'

function decidedCardBody(): string {
  return `card: #${DECIDED_CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${DECIDED_CARD}\ntouches: scripts/a.ts\ncontinue: auto\nwho: shift\n\nDo it.\n`
}

function decideOnTheCard(made: ReturnType<typeof mergeBench>): void {
  recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: DECISION_ON_THE_CARD, text: 'the retry backs off twice, then stops', cards: [DECIDED_CARD] })
  made.tick()
  made.tick()
}

async function answerQueuedByTheDecision(): Promise<void> {
  const made = mergeBench()
  try {
    const trees = scratchDir('z9-answer-')
    const ts = (): string => made.clock.now().toISOString()
    const text = decidedCardBody()
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: DECIDED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${DECIDED_CARD}`, payload: { card: `#${DECIDED_CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${DECIDED_CARD}`, text, textSha: textSha(text) }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: DECIDED_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${DECIDED_CARD}`, payload: { session: 'card-session-1', worktree: path.join(trees, `mc-${DECIDED_CARD}`), branch: `feat/card-${DECIDED_CARD}`, base: sha('1') }, legacy: false })
    made.gitHub.open({ number: DECIDED_PR, head: sha('a'), review: 'success' })
    made.tick()
    appendEvent(made.db, { ts: ts(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: DECIDED_CARD, pr: DECIDED_PR, head: sha('a'), dedupeKey: `${CARD_STOPPED}:${DECIDED_CARD}`, payload: { reason: QUESTION_AGENT, detail: DECIDED_QUESTION }, legacy: false })
    made.tick()
    const sources: { task: string, source: AnswerSource }[] = []
    const answerer = async (request: AnswerRequest): Promise<{ session: string, resumed: boolean, before: string, after: string, owner: null }> => {
      sources.push({ task: request.lease.taskKey, source: request.source })
      return { session: `answer-${sources.length}`, resumed: false, before: sha('a'), after: sha('a'), owner: null }
    }
    const round = async (): Promise<void> => {
      await runAnswerNode({ silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {} })
      made.tick()
    }
    await round()
    await round()
    const awaited = sources.length
    if (awaited > 1)
      throw new Error(`the answer node ran ${awaited} sessions on a question stop no decision lifted`)
    decideOnTheCard(made)
    await round()
    await round()
    const decided = sources.slice(awaited)
    const tasks = [...new Set(decided.map(each => each.task))]
    const onTheDecision = decided.every(({ source }) => source.kind === 'decision' && source.decisionId === DECISION_ON_THE_CARD)
    if (tasks.length !== 1 || !tasks[0]!.endsWith(`:decision-${DECISION_ON_THE_CARD}`) || !onTheDecision)
      throw new Error(`a decision bound to the card that lifts its question stop did not queue exactly one answer on it: ${JSON.stringify(tasks)}`)
  }
  finally {
    made.close()
  }
}

async function launchQueuedByTheDecision(): Promise<void> {
  const made = mergeBench()
  try {
    const worktree = scratchDir('z9-launch-')
    const text = decidedCardBody()
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: DECIDED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:admission-1`, payload: { card: `#${DECIDED_CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1', text, textSha: textSha(text) }, legacy: false })
    made.tick()
    const starter = new RelaunchingStarter()
    let started = 0
    const first: CardStarter = { start: (card) => {
      started += 1
      return { kind: 'started', card: { session: `s-${card.cardId}`, worktree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
    }, stop: () => {} }
    const launchDir = scratchDir('z9-launch-dir-')
    const handoff = [`current card: #${DECIDED_CARD}`, `queue: #${DECIDED_CARD}`, 'done: x', 'not done: x', 'delegation: none', 'next task: x', 'local decisions: none', 'owner waits: none', 'decisions: none', 'intake tokens: none', 'stop reason: the owner decides the back-off', 'continue when: decided'].join('\n')
    writeFileSync(path.join(launchDir, `report-${DECIDED_CARD}.md`), `${handoff}\n${questionBlock(DECIDED_QUESTION)}\n`)
    const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter: first, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => true, handedOff: handoffWrittenSince(launchDir), reportOf: reportSince(launchDir), machine: new MachineSessions(scratchDir('z9-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const round = async (): Promise<number> => {
      const controller = new AbortController()
      await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
      made.tick()
      launch.stopOverdue()
      made.clock.advance(HOLD_RECHECK_MS)
      made.tick()
      return started + starter.started + starter.continued
    }
    await round()
    const awaited = await round()
    if (awaited !== 1 || eventsOf(made.db, CARD_STOPPED).length !== 1)
      throw new Error(`a launch stopped on its question was launched again before a decision lifted it: ${awaited} sessions, ${eventsOf(made.db, CARD_STOPPED).length} stops`)
    decideOnTheCard(made)
    const decided = await round()
    if (decided !== awaited + 1)
      throw new Error(`a decision bound to the card that lifts its question stop launched ${decided - awaited} sessions, not one`)
    const settled = await round()
    if (settled !== decided)
      throw new Error(`one decision bound to the card launched it ${settled - awaited} times`)
  }
  finally {
    made.close()
  }
}

function cardStateIn(db: DatabaseSync, cardId: number): string | undefined {
  return (db.prepare('SELECT state FROM cards WHERE card_id = ?').get(cardId) as { state: string } | undefined)?.state
}

function statesAroundTheDecision(code: string, withOpenPullRequest: boolean): { stopped: string | undefined, decided: string | undefined } {
  const made = mergeBench()
  try {
    const ts = (): string => made.clock.now().toISOString()
    const text = decidedCardBody()
    const pr = withOpenPullRequest ? DECIDED_PR : null
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: DECIDED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${DECIDED_CARD}`, payload: { card: `#${DECIDED_CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${DECIDED_CARD}`, text, textSha: textSha(text) }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: DECIDED_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${DECIDED_CARD}`, payload: { session: 'card-session-1', worktree: path.join(scratchDir('z9-guard-'), `mc-${DECIDED_CARD}`), branch: `feat/card-${DECIDED_CARD}`, base: sha('1') }, legacy: false })
    if (withOpenPullRequest)
      made.gitHub.open({ number: DECIDED_PR, head: sha('a'), review: 'success' })
    made.tick()
    appendEvent(made.db, { ts: ts(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: DECIDED_CARD, pr, head: pr === null ? null : sha('a'), dedupeKey: `${CARD_STOPPED}:${DECIDED_CARD}`, payload: { reason: QUESTION_AGENT, code, detail: DECIDED_QUESTION }, legacy: false })
    made.tick()
    const stopped = cardStateIn(made.db, DECIDED_CARD)
    decideOnTheCard(made)
    return { stopped, decided: cardStateIn(made.db, DECIDED_CARD) }
  }
  finally {
    made.close()
  }
}

async function decisionLiftsStopAndQueuesItsAnswer(node: LawNode): Promise<void> {
  if (node === 'answer')
    return answerQueuedByTheDecision()
  if (node === 'launch')
    return launchQueuedByTheDecision()
  throw new Error(`no decision lifting an awaited stop is wired on ${node}`)
}

const OUTSIDE_CARD = 1796
const OUTSIDE_PR = OUTSIDE_CARD - 100

function admittedTouching(made: ReturnType<typeof mergeBench>, touches: string, generation: string): void {
  const text = `card: #${OUTSIDE_CARD} merge-scope [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/merge-scope\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nMerge it.\n`
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: OUTSIDE_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${OUTSIDE_CARD}:${generation}`, payload: { card: `#${OUTSIDE_CARD}`, lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${generation}`, text, textSha: textSha(text), bodySha: generation }, legacy: false })
}

async function mergeRefusesOutsideTouches(node: LawNode): Promise<void> {
  if (node !== 'merge')
    throw new Error(`no merge scope check is wired on ${node}`)
  await mergeHeldOutsideTouchesUntilTheAmend(() => {})
}

class MergeNodeUnderWitness extends MergeNode {
  detectUnderWitness(db: DatabaseSync): void {
    this.detectOn(latestStoredEvent(db))
  }
}

function benchUnderTheMergeNode(): MergeBench {
  return mergeBench(undefined, (made) => {
    detectReview(made)
    new MergeNodeUnderWitness({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'detect', run: null, mode: 'live', env: {} }).detectUnderWitness(made.db)
  })
}

async function mergeHeldOutsideTouchesUntilTheAmend(whileHeld: (made: MergeBench) => void): Promise<void> {
  const made = benchUnderTheMergeNode()
  try {
    admittedTouching(made, 'scripts/a.ts', 'body-1')
    made.gitHub.open({ number: OUTSIDE_PR, review: 'success', files: ['scripts/a.ts', 'package.json', 'scripts/tests/a.test.ts'] })
    made.tick()
    const refused = made.merge(made.lease()!)
    if (refused.kind !== 'denied' || refused.denial.kind !== 'technical' || refused.denial.reason !== HEAD_OUTSIDE_TOUCHES || !refused.denial.detail.includes('package.json') || refused.denial.detail.includes('scripts/tests/a.test.ts'))
      throw new Error(`a head with package.json outside the touches was not refused for it alone: ${JSON.stringify(refused)}`)
    whileHeld(made)
    admittedTouching(made, 'scripts/a.ts, package.json', 'body-2')
    made.clock.advance(HOLD_RECHECK_MS)
    made.tick()
    const amended = made.merge(made.lease()!)
    if (amended.kind !== 'merged')
      throw new Error(`the amend that covers package.json did not let the head merge: ${JSON.stringify(amended)}`)
  }
  finally {
    made.close()
  }
}

const CHILD_START_MS = 10_000
const CARD_SESSION_PID = 4242

class HeldChild {
  started = 0
  ended = false
  private released = false
  private readonly releases: (() => void)[] = []

  async run(): Promise<void> {
    this.started += 1
    if (!this.released) {
      await new Promise<void>((resolve) => {
        this.releases.push(resolve)
      })
    }
    this.ended = true
  }

  release(): void {
    this.released = true
    for (const release of this.releases.splice(0))
      release()
  }
}

interface LeaveContext { pause: () => Promise<void>, signal: AbortSignal }

async function leavesWhileItsChildRuns(node: LawNode, child: HeldChild, run: (ctx: LeaveContext) => Promise<void>): Promise<void> {
  const controller = new AbortController()
  let left = false
  const leaving = (async () => {
    await run({ pause: async () => controller.abort(), signal: controller.signal })
    left = true
  })()
  try {
    await waitFor(() => left || (child.started === 1 && controller.signal.aborted), () => `the ${node} node leaving while its child runs`, CHILD_START_MS)
    for (let turn = 0; turn < PROMISE_TURNS; turn++)
      await Promise.resolve()
    if (left || child.ended)
      throw new Error(`the ${node} node ended before the child it started did`)
  }
  finally {
    child.release()
    await leaving
  }
}

async function answerLeavesItsSessionRunning(): Promise<void> {
  const made = mergeBench()
  try {
    const trees = scratchDir('z1-answer-')
    const worktree = path.join(trees, `mc-${LEFT_CARD}`)
    mkdirSync(worktree, { recursive: true })
    const text = `card: #${LEFT_CARD} a-left-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${LEFT_CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
    const ts = (): string => made.clock.now().toISOString()
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: LEFT_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${LEFT_CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${LEFT_CARD}` }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: LEFT_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${LEFT_CARD}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${LEFT_CARD}`, base: sha('1') }, legacy: false })
    made.gitHub.open({ number: LEFT_PR, review: 'failure' })
    appendEvent(made.db, { ts: ts(), type: REVIEW_RECORDED, actor: 'worker:review:worker-1', cardId: LEFT_CARD, pr: LEFT_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:${LEFT_CARD}:${sha('a')}`, payload: { head: sha('a'), verdict: 'changes', findings: [] }, legacy: false })
    made.tick()
    const session = new HeldChild()
    const parts: AnswerNodeRun = { silentMs: SILENT_MS, db: made.db, answerer: async () => {
      await session.run()
      return { session: 'card-session-1', resumed: true, before: sha('a'), after: sha('e'), owner: null }
    }, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-1', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: path.join(trees, 'worktrees'), exists: existsSync, branchOf: () => `feat/card-${LEFT_CARD}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, mergeMain: () => () => ({ kind: 'refused', why: 'no main in the bench' }) }
    await leavesWhileItsChildRuns('answer', session, async ctx => new AnswerNode(parts).run(ctx))
    if (eventsOf(made.db, CARD_ANSWERED).length !== 1)
      throw new Error('the answer session that outlived its node\'s leave was not recorded as answered')
  }
  finally {
    made.close()
  }
}

async function witnessLeavesItsRunRunning(): Promise<void> {
  await onAWitnessedCard(async ({ db, trees }) => {
    const run = new HeldChild()
    const shell: TimedShell = async (_command, cwd) => {
      await run.run()
      return { status: existsSync(path.join(cwd, 'done.txt')) ? 0 : 1, output: '', timedOut: false }
    }
    const witness = new WitnessNode({ silentMs: SILENT_MS, db, clock: () => new Date('2026-10-21T10:02:00.000Z'), session: 'witness-1', mode: 'live', env: {}, shell, trees })
    await leavesWhileItsChildRuns('witness', run, async ctx => witness.run(ctx))
    if (db.prepare('SELECT 1 FROM events WHERE type = ?').get(WITNESS_RECORDED) === undefined)
      throw new Error('the witness run that outlived its node\'s leave was not recorded')
  })
}

async function launchLeavesItsCardSessionRunning(): Promise<void> {
  const made = mergeBench()
  try {
    const text = `card: #${LEFT_CARD} a-left-card [implement/construct/S/cheap/auto] · depends — · blocks —\n\nLaunch it.\n`
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: LEFT_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${LEFT_CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${LEFT_CARD}`, text, textSha: textSha(text) }, legacy: false })
    made.tick()
    const ended: string[] = []
    let started = 0
    const starter: CardStarter = {
      start: (card) => {
        started += 1
        return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: CARD_SESSION_PID, pgid: CARD_SESSION_PID } }
      },
      stop: card => ended.push(`stop ${card.session}`),
    }
    const launchDir = scratchDir('z1-launch-dir-')
    const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: (leader) => {
      ended.push(`signal ${leader}`)
    } }, pidAlive: () => true, handedOff: handoffWrittenSince(launchDir), reportOf: reportSince(launchDir), machine: new MachineSessions(scratchDir('z1-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    if (started !== 1 || eventsOf(made.db, CARD_STARTED).length !== 1)
      throw new Error(`the launch node started ${started} card sessions before it left, not one`)
    if (ended.length > 0 || eventsOf(made.db, CARD_STOPPED).length > 0)
      throw new Error(`the launch node ended the card session it started when it left: ${ended.join(', ')}`)
  }
  finally {
    made.close()
  }
}

async function leavingNodeKeepsItsChildren(node: LawNode): Promise<void> {
  const leaves: Partial<Record<LawNode, () => Promise<void>>> = { answer: answerLeavesItsSessionRunning, launch: launchLeavesItsCardSessionRunning, witness: witnessLeavesItsRunRunning }
  const leave = leaves[node]
  if (leave === undefined)
    throw new Error(`no leave of the ${node} node with a child still running is wired`)
  await restartKeepsSession(node)
  await leave()
}

const WINDOW_DECISION = 2837
const WINDOW_DECISION_TEXT = 'the window decides this card under its merge+decisions shard'
const WINDOW_AMENDS = 'worker:intake:window'

function underTheWindowShard(db: DatabaseSync, now: Date): void {
  const until = new Date(now.getTime() + WINDOW_SHARD_HOURS * 3_600_000).toISOString()
  appendEvent(db, { ts: now.toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:ws-z3`, payload: { id: 'ws-z3', by: 'window', run: null, window: true, scope: DECISIONS_SCOPE, until }, legacy: false })
  if (activeDecisionsShard(db, RULE_READS, now) === null)
    throw new Error('the window holds no merge+decisions shard to decide under')
}

const WINDOW_DECIDED_PR = 1738

async function reviewReadsTheWindowDecision(): Promise<void> {
  const made = mergeBench()
  try {
    made.gitHub.open({ number: WINDOW_DECIDED_PR })
    made.tick()
    detectReview(made)
    underTheWindowShard(made.db, made.clock.now())
    recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: WINDOW_DECISION, text: WINDOW_DECISION_TEXT, cards: [WINDOW_DECIDED_PR + 100] })
    made.tick()
    const read: number[] = []
    const reviewer: Reviewer = async (lease, _plan, _card, _proven, decisions = []) => {
      read.push(...decisions.map(decision => decision.decisionId))
      return { verdict: 'pass', findings: [], session: `reviewer-${lease.pr}` }
    }
    const controller = new AbortController()
    await new ReviewNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, publish: made.gitHub.publish, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'review-node-1', mode: 'shadow', env: {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) }).run({ pause: async () => controller.abort(), signal: controller.signal })
    if (!read.includes(WINDOW_DECISION))
      throw new Error(`the reviewer of #${WINDOW_DECIDED_PR} was not given the window's decision on its card: ${read.join(', ') || 'none'}`)
  }
  finally {
    made.close()
  }
}

function updateKeysOnTheWindowDecision(): void {
  const bench = abandonedRunBench()
  try {
    const node = updateNodeOn(bench)
    const updates = (): QueuedTask[] => node.candidatesUnderWitness().filter(task => task.pr === ABANDONED_PR)
    const before = updates()
    if (before.length === 0 || before.some(task => task.decision !== undefined))
      throw new Error(`the update of #${ABANDONED_PR} has no candidate, or one keyed on a decision before any was taken`)
    underTheWindowShard(bench.db, bench.clock.now())
    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: WINDOW_DECISION, text: WINDOW_DECISION_TEXT, cards: [before[0]!.cardId] })
    bench.busTick.run()
    const after = updates()
    if (after.length === 0 || after.some(task => task.decision !== WINDOW_DECISION))
      throw new Error(`the update of #${ABANDONED_PR} is not keyed on the window's decision on its card: ${after.map(task => task.decision).join(', ')}`)
  }
  finally {
    bench.db.close()
  }
}

const LATER_FILE = 'scripts/later.ts'
const LATER_BODY = `Write done.txt.\n\nWitnesses:\n- \`test -f ${LATER_FILE}\` exits 0; red on main`

async function witnessVerdictOf(world: WitnessedWorld): Promise<string[]> {
  const verdicts: string[] = []
  await onAWitnessedCard(async ({ db, trees }) => {
    const shell: TimedShell = async (_command, cwd) => ({ status: existsSync(path.join(cwd, LATER_FILE)) ? 0 : 1, output: '', timedOut: false })
    const controller = new AbortController()
    await new WitnessNode({ silentMs: SILENT_MS, db, clock: () => new Date('2026-10-21T10:02:00.000Z'), session: 'witness-1', mode: 'live', env: {}, shell, trees }).run({ pause: async () => controller.abort(), signal: controller.signal })
    verdicts.push(...eventsOf(db, WITNESS_RECORDED).map(recorded => String(recorded.verdict)))
  }, world)
  return verdicts
}

function windowAmendsTheWitnessedCard(db: DatabaseSync): void {
  underTheWindowShard(db, new Date('2026-10-21T10:00:30.000Z'))
  const text = witnessedText(['done.txt', LATER_FILE], LATER_BODY)
  appendEvent(db, { ts: '2026-10-21T10:00:30.000Z', type: CARD_ADMITTED, actor: WINDOW_AMENDS, cardId: LEFT_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${LEFT_CARD}:window-amend`, payload: { card: `#${LEFT_CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
}

async function witnessJudgesTheWindowAmend(): Promise<void> {
  const unamended = await witnessVerdictOf({ body: LATER_BODY })
  if (unamended.join() !== UNFIT)
    throw new Error(`a witness naming ${LATER_FILE} outside the touches was recorded ${unamended.join() || 'nothing'}, not ${UNFIT}`)
  const amended = await witnessVerdictOf({ body: LATER_BODY, amend: windowAmendsTheWitnessedCard })
  if (amended.length !== 1 || amended[0] === UNFIT)
    throw new Error(`the witness did not judge the touches the window amended under its shard: ${amended.join() || 'nothing'}`)
}

const WINDOW_CLOSED_PR = 1739
const WINDOW_CLOSED_CARD = WINDOW_CLOSED_PR + 100

function closedCardText(body: string): string {
  return `card: #${WINDOW_CLOSED_CARD} witnessed [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${WINDOW_CLOSED_CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\n${body}\n`
}

function admitClosedCard(made: ReturnType<typeof mergeBench>, actor: string, key: string, text: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor, cardId: WINDOW_CLOSED_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${key}`, payload: { card: `#${WINDOW_CLOSED_CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
}

async function closeStepOf(windowMovesTheWitness: boolean): Promise<string | undefined> {
  const made = mergeBench()
  const quiet = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    mergedWithAWitnessToClose(made)
    if (windowMovesTheWitness) {
      underTheWindowShard(made.db, made.clock.now())
      admitClosedCard(made, WINDOW_AMENDS, `window-amend:${WINDOW_CLOSED_CARD}`, closedCardText('Close it. The window moved its witness to the law suite.'))
    }
    return await closeStep(made, 'close-z3')
  }
  finally {
    quiet.mockRestore()
    made.close()
  }
}

const WITNESSED_CLOSE_TEXT = closedCardText('Close it.\n\nWitnesses:\n- `test -f done.txt` exits 0; red on main')
const CLOSED_HEAD = sha('a')
const CLOSED_WITNESS_BASE = sha('e')

function mergedWithAWitnessToClose(made: MergeBench): void {
  admitClosedCard(made, 'worker:intake:by-hand', `body:${WINDOW_CLOSED_CARD}`, WITNESSED_CLOSE_TEXT)
  made.gitHub.open({ number: WINDOW_CLOSED_PR })
  made.tick()
  cardVerified(made.db, made.clock.now().toISOString(), WINDOW_CLOSED_CARD, WINDOW_CLOSED_PR, 'run')
  made.gitHub.close(WINDOW_CLOSED_PR, true)
  made.tick()
  detectClose(made.db, made.clock.now)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: WINDOW_CLOSED_CARD, pr: WINDOW_CLOSED_PR, head: CLOSED_HEAD, dedupeKey: `${MERGE_DONE}:${WINDOW_CLOSED_PR}`, payload: { commit: sha('f'), rule: 'auto', witnessBase: CLOSED_WITNESS_BASE }, legacy: false })
}

async function closeStep(made: MergeBench, session: string): Promise<string | undefined> {
  const node = new CloseNode({ silentMs: SILENT_MS, db: made.db, reported: () => 'run', clock: made.clock.now, session, parking: scratchDir(`${session}-parking-`), mode: 'shadow', env: {} })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
  return node.getState().lastStep?.kind
}

async function closeTakesTheWindowAmend(): Promise<void> {
  const unamended = await closeStepOf(false)
  if (unamended !== 'denied')
    throw new Error(`a card whose witness has no record closed as ${unamended ?? 'nothing'}, not denied`)
  const amended = await closeStepOf(true)
  if (amended !== 'closed')
    throw new Error(`a card whose witness the window moved out under its shard closed as ${amended ?? 'nothing'}, not closed`)
}

const DROPPED_CARD_BY_THE_WINDOW = 1840
const OPEN_CARD_BESIDE_IT = 1841

function restartTakesTheWindowDrop(): void {
  const made = mergeBench()
  try {
    const ts = (): string => made.clock.now().toISOString()
    for (const card of [DROPPED_CARD_BY_THE_WINDOW, OPEN_CARD_BESIDE_IT])
      appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${card}` }, legacy: false })
    made.tick()
    for (const card of [DROPPED_CARD_BY_THE_WINDOW, OPEN_CARD_BESIDE_IT])
      observeChain(made.db, ts(), 'worker:chain:shift-1', { dir: `/shift/z3-${card}`, parking: '/parking/lane-1', cardId: card, sha: sha('1'), pid: card, leader: null, boundary: true, state: 'running' }, ROLE_BUS)
    underTheWindowShard(made.db, made.clock.now())
    appendEvent(made.db, { ts: ts(), type: CARD_DROPPED, actor: 'worker:window:z3', cardId: DROPPED_CARD_BY_THE_WINDOW, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:z3-${DROPPED_CARD_BY_THE_WINDOW}`, payload: { request: 1, reason: 'the window dropped it under its shard' }, legacy: false })
    made.tick()
    const step = new RestartWorker({ ...restartRepositoriesOf(made.db, SILENT_MS), processes: { commandLine: () => null, signalGroup: () => {} }, launchSwitchedOn: () => true, clock: made.clock.now, session: 'restart-z3' }).step()
    const chains = step.kind === 'dead_chains' ? step.chains.map(chain => `${chain.cardId}:${chain.state}`).sort().join() : step.kind
    if (chains !== `${DROPPED_CARD_BY_THE_WINDOW}:stopped,${OPEN_CARD_BESIDE_IT}:fault`)
      throw new Error(`the restart node did not read the window's drop under its shard as an ended card: ${chains}`)
  }
  finally {
    made.close()
  }
}

async function windowDecisionUnderAShard(node: LawNode): Promise<void> {
  const nodes: Partial<Record<LawNode, () => unknown>> = { close: closeTakesTheWindowAmend, restart: restartTakesTheWindowDrop, review: reviewReadsTheWindowDecision, update: updateKeysOnTheWindowDecision, witness: witnessJudgesTheWindowAmend }
  const decided = nodes[node]
  if (decided === undefined)
    throw new Error(`no window decision under a shard is wired on ${node}`)
  await decided()
}

function waitRecordOf(db: DatabaseSync, reason: string, node: LawNode): Record<string, unknown> {
  const record = eventsOf(db, TASK_RELEASED).find(wait => wait.reason === reason)
  if (record === undefined)
    throw new Error(`the ${node} node waited on ${reason} and left no ${TASK_RELEASED} as its wait record`)
  return record
}

const CI_NOT_READY = 'ci_not_ready'
const CI_WAITING_PR = 1742

async function reviewRound(made: MergeBench, reviewer: Reviewer, session: string): Promise<void> {
  const controller = new AbortController()
  await new ReviewNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, publish: made.gitHub.publish, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session, mode: 'shadow', env: {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) }).run({ pause: async () => controller.abort(), signal: controller.signal })
}

async function reviewWaitsForItsCi(): Promise<void> {
  const made = mergeBench()
  try {
    made.gitHub.open({ number: CI_WAITING_PR })
    made.tick()
    detectReview(made)
    made.tick()
    made.gitHub.pulls.get(CI_WAITING_PR)!.required = 'pending'
    const reviewed: number[] = []
    const reviewer: Reviewer = async (lease) => {
      reviewed.push(lease.pr!)
      return { verdict: 'pass', findings: [], session: `reviewer-${lease.pr}` }
    }
    await reviewRound(made, reviewer, 'review-z4-1')
    waitRecordOf(made.db, CI_NOT_READY, 'review')
    if (reviewed.length !== 0)
      throw new Error(`PR #${CI_WAITING_PR} was reviewed while its required check was pending`)
    made.gitHub.pulls.get(CI_WAITING_PR)!.required = 'success'
    made.clock.advance(TICK_MS)
    made.tick()
    await reviewRound(made, reviewer, 'review-z4-2')
    if (reviewed.join() !== String(CI_WAITING_PR))
      throw new Error(`the review of #${CI_WAITING_PR} was not lifted once its required check turned green: ${reviewed.join() || 'no review'}`)
  }
  finally {
    made.close()
  }
}

function mergeWaitsForTheAmend(): Promise<void> {
  return mergeHeldOutsideTouchesUntilTheAmend((made) => {
    if (typeof waitRecordOf(made.db, HEAD_OUTSIDE_TOUCHES, 'merge').until !== 'string')
      throw new Error(`the merge held on ${HEAD_OUTSIDE_TOUCHES} recorded no until for its recheck`)
  })
}

const BOUNDARY_CARD = 1843
const BOUNDARY_LEADER = 4343

function restartWaitsForTheBoundary(): void {
  const made = mergeBench()
  try {
    const ts = (): string => made.clock.now().toISOString()
    const dir = `/shift/z4-${BOUNDARY_CARD}`
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: BOUNDARY_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${BOUNDARY_CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${BOUNDARY_CARD}` }, legacy: false })
    made.tick()
    const chainAt = (boundary: boolean): boolean => observeChain(made.db, ts(), 'worker:chain:shift-1', { dir, parking: '/parking/lane-1', cardId: BOUNDARY_CARD, sha: OLD_MAIN, pid: BOUNDARY_LEADER, leader: BOUNDARY_LEADER, boundary, state: 'running' }, ROLE_BUS)
    chainAt(false)
    queueTaskWithin(made.db, ts(), { queue: 'restart', cardId: BOUNDARY_CARD, head: NEW_MAIN })
    const signalled: number[] = []
    const worker = new RestartWorker({ ...restartRepositoriesOf(made.db, SILENT_MS), processes: { commandLine: pid => pid === BOUNDARY_LEADER ? `node chain ${dir}` : null, signalGroup: leader => signalled.push(leader) }, launchSwitchedOn: () => true, clock: made.clock.now, session: 'restart-z4' })
    const waiting = worker.step()
    if (waiting.kind !== 'waiting')
      throw new Error(`a chain between its boundaries was not waited on: ${waiting.kind}`)
    waitRecordOf(made.db, waiting.why, 'restart')
    made.clock.advance(TICK_MS)
    chainAt(true)
    const handed = worker.step()
    if (handed.kind !== 'handed' || signalled.join() !== String(BOUNDARY_LEADER))
      throw new Error(`the restart wait was not lifted once the chain reached its boundary: ${handed.kind}`)
  }
  finally {
    made.close()
  }
}

const UNCOMPUTED_PR = 1745

function updateWaitsForMergeability(): void {
  const made = mergeBench()
  try {
    made.gitHub.open({ number: UNCOMPUTED_PR, review: 'success', mergeable_state: 'behind' })
    made.tick()
    const ts = made.clock.now().toISOString()
    appendEvent(made.db, { ts, type: POLICY_DENIED, actor: 'policy', cardId: UNCOMPUTED_PR + 100, pr: UNCOMPUTED_PR, head: sha('a'), dedupeKey: `${POLICY_DENIED}:z4-update:${UNCOMPUTED_PR}`, payload: { command: 'merge', kind: 'technical', reason: NEEDS_UPDATE, detail: `#${UNCOMPUTED_PR} is behind main` }, legacy: false })
    queueTask(made.db, ts, { queue: 'update', cardId: UNCOMPUTED_PR + 100, pr: UNCOMPUTED_PR, head: sha('a') })
    made.gitHub.open({ number: UNCOMPUTED_PR, review: 'success', mergeable_state: 'unknown' })
    const node = new UpdateNodeUnderWitness({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session: 'update-z4', mode: 'live', env: {} })
    const leased = (): Lease => {
      const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'update', node.actor)
      if (lease === null)
        throw new Error(`no update task of #${UNCOMPUTED_PR} is queued to lease`)
      return lease
    }
    node.handleUnderWitness(leased())
    waitRecordOf(made.db, 'not_mergeable', 'update')
    made.gitHub.open({ number: UNCOMPUTED_PR, review: 'success', mergeable_state: 'behind' })
    made.clock.advance(TICK_MS)
    node.handleUnderWitness(leased())
    if (eventsOf(made.db, UPDATE_DONE).length !== 1)
      throw new Error(`the update of #${UNCOMPUTED_PR} was not lifted once GitHub computed its mergeability`)
  }
  finally {
    made.close()
  }
}

async function closeWaitsForTheWitnessRecord(): Promise<void> {
  const made = mergeBench()
  const quiet = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    mergedWithAWitnessToClose(made)
    const held = await closeStep(made, 'close-z4-1')
    if (held !== 'denied' || !eventsOf(made.db, POLICY_DENIED).some(denial => denial.command === 'close' && denial.reason === WITNESS_REASON))
      throw new Error(`a merged card with no witness record closed as ${held ?? 'nothing'} and left no ${WITNESS_REASON} denial as its wait record`)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: WITNESS_RECORDED, actor: 'worker:witness:z4', cardId: WINDOW_CLOSED_CARD, pr: WINDOW_CLOSED_PR, head: CLOSED_HEAD, dedupeKey: `${WITNESS_RECORDED}:z4:${WINDOW_CLOSED_CARD}`, payload: { head: CLOSED_HEAD, base: CLOSED_WITNESS_BASE, cardBody: textSha(WITNESSED_CLOSE_TEXT).slice(0, 12), verdict: GREEN, detail: 'every card witness red on the base and green on the head' }, legacy: false })
    made.clock.advance(TICK_MS)
    made.tick()
    const lifted = await closeStep(made, 'close-z4-2')
    if (lifted !== 'closed')
      throw new Error(`the close was not lifted by the witness record: ${lifted ?? 'nothing'}`)
  }
  finally {
    quiet.mockRestore()
    made.close()
  }
}

async function witnessStopWaitsForTheWidening(): Promise<void> {
  await onAWitnessedCard(async ({ db, trees }) => {
    const shell: TimedShell = async (_command, cwd) => ({ status: existsSync(path.join(cwd, LATER_FILE)) ? 0 : 1, output: '', timedOut: false })
    const witnessRound = async (session: string): Promise<void> => {
      const controller = new AbortController()
      await new WitnessNode({ silentMs: SILENT_MS, db, clock: () => new Date('2026-10-21T10:02:00.000Z'), session, mode: 'live', env: {}, shell, trees }).run({ pause: async () => controller.abort(), signal: controller.signal })
    }
    await witnessRound('witness-z4-1')
    const stop = eventsOf(db, CARD_STOPPED).find(stopped => stopped.reason === QUESTION_AGENT)
    if (stop === undefined || !Array.isArray(stop.paths))
      throw new Error('a witness outside the touches left no stop naming the paths whose widening lifts it')
    windowAmendsTheWitnessedCard(db)
    reduce(db, 'pending', busProjections())
    await witnessRound('witness-z4-2')
    const verdicts = eventsOf(db, WITNESS_RECORDED).map(recorded => String(recorded.verdict))
    if (verdicts.length !== 2 || verdicts[0] !== UNFIT || verdicts[1] === UNFIT)
      throw new Error(`the witness stop was not lifted by the widening of the touches: ${verdicts.join() || 'nothing'}`)
  }, { body: LATER_BODY })
}

const LANE_HOLDER_CARD = 1845
const LANE_HOLDER_PR = LANE_HOLDER_CARD - 100
const LANE_HELD_CARD = 1846
const HELD_LANE = 'lane-a'

function admitOnTheLane(made: MergeBench, cardId: number): void {
  const text = `card: #${cardId} lane-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nStart it.\n`
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:z4-launch:${cardId}`, payload: { lane: HELD_LANE, decision: 'auto', contour: 'cheap', depends: [], admission: `z4-launch-${cardId}`, text, textSha: textSha(text) }, legacy: false })
}

function latestLaneHold(made: MergeBench, lane?: unknown): Record<string, unknown> | undefined {
  return eventsOf(made.db, LANE_HELD).filter(held => lane === undefined ? held.card === LANE_HELD_CARD : held.lane === lane).at(-1)
}

async function launchWaitsBehindAnOpenPullRequest(): Promise<void> {
  const made = mergeBench()
  try {
    admitOnTheLane(made, LANE_HOLDER_CARD)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: LANE_HOLDER_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${LANE_HOLDER_CARD}`, payload: { session: 'holder-session', worktree: `/trees/mc-${LANE_HOLDER_CARD}`, branch: `feat/card-${LANE_HOLDER_CARD}`, base: sha('1') }, legacy: false })
    made.gitHub.open({ number: LANE_HOLDER_PR })
    admitOnTheLane(made, LANE_HELD_CARD)
    made.tick()
    const started: number[] = []
    const starter: CardStarter = { start: (card) => {
      started.push(card.cardId)
      return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4243, pgid: 4243 } }
    }, stop: () => {} }
    const round = async (): Promise<void> => {
      const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-z4', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, reportOf: reportSince(scratchDir('z4-launch-dir-')), machine: new MachineSessions(scratchDir('z4-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
      const controller = new AbortController()
      await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    }
    await round()
    const held = latestLaneHold(made)
    if (started.includes(LANE_HELD_CARD) || held?.card !== LANE_HELD_CARD || held.hold !== 'open-pr' || !String(held.reason).includes(`#${LANE_HOLDER_PR}`))
      throw new Error(`a card behind open PR #${LANE_HOLDER_PR} started or left no lane hold naming it: ${JSON.stringify(held ?? null)}`)
    made.gitHub.close(LANE_HOLDER_PR, true)
    made.clock.advance(TICK_MS)
    made.tick()
    await round()
    if (!started.includes(LANE_HELD_CARD) || latestLaneHold(made, held.lane)?.hold === 'open-pr')
      throw new Error(`the lane hold of #${LANE_HELD_CARD} was not lifted once PR #${LANE_HOLDER_PR} merged`)
  }
  finally {
    made.close()
  }
}

const WAITING_CARD = 1847
const FIRST_LIFT = 1848
const SECOND_LIFT = 1849

async function windowWokenByTheWaitAndItsLifter(site: LawSite): Promise<void> {
  if (site !== 'window')
    throw new Error(`no window wake is wired on ${site}`)
  const made = mergeBench()
  try {
    const deps: WatchDeps = { ...productionDeps(scratchDir('z4-window-'), made.busPath, claudeClient), quiet: () => false }
    const lineFrom = (from: number): string | null | undefined => selectOnce({ offset: 0, busId: from }, deps)?.line
    const lastId = (): number => deps.lastBusId()
    const ts = (): string => made.clock.now().toISOString()
    const beforeWait = lastId()
    appendEvent(made.db, { ts: ts(), type: CARD_WAITING, actor: 'policy', cardId: WAITING_CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:z4-window`, payload: { reason: 'ladder-approval', detail: 'the ladder waits for the owner' }, legacy: false })
    made.tick()
    if (!lineFrom(beforeWait)?.startsWith(`bus ${CARD_WAITING} card ${WAITING_CARD}`))
      throw new Error(`a card wait did not wake the window: ${lineFrom(beforeWait) ?? 'nothing'}`)
    const beforeLift = lastId()
    recordDecision(made.db, { ts: ts(), decisionId: FIRST_LIFT, text: 'take the ladder', cards: [WAITING_CARD] })
    made.tick()
    if (!lineFrom(beforeLift)?.startsWith(`bus ${DECISION_RECORDED}`))
      throw new Error(`the decision that lifts the wait did not wake the window: ${lineFrom(beforeLift) ?? 'nothing'}`)
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: WAITING_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:z4-window`, payload: { session: 'lifted', worktree: `/trees/mc-${WAITING_CARD}`, branch: `feat/card-${WAITING_CARD}`, base: sha('1') }, legacy: false })
    const afterStart = lastId()
    recordDecision(made.db, { ts: ts(), decisionId: SECOND_LIFT, text: 'a later word on a started card', cards: [WAITING_CARD] })
    made.tick()
    if (lineFrom(afterStart))
      throw new Error(`a decision on a card whose wait was already lifted woke the window: ${lineFrom(afterStart)}`)
  }
  finally {
    made.close()
  }
}

async function nodeWaitIsRecordedAndLifted(node: LawNode): Promise<void> {
  const nodes: Partial<Record<LawNode, () => unknown>> = { close: closeWaitsForTheWitnessRecord, launch: launchWaitsBehindAnOpenPullRequest, merge: mergeWaitsForTheAmend, restart: restartWaitsForTheBoundary, review: reviewWaitsForItsCi, update: updateWaitsForMergeability, witness: witnessStopWaitsForTheWidening }
  const waits = nodes[node]
  if (waits === undefined)
    throw new Error(`no wait of the ${node} node is wired to its record and the one who lifts it`)
  await waits()
}

const DIRTY_CARD = 1862
const DIRTY_PR = DIRTY_CARD - 100
const HALF_DONE = 'export const halfDone = 1\n'

function dirtyCardText(cardContinue: 'auto' | 'stop'): string {
  return `card: #${DIRTY_CARD} a-dirty-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${DIRTY_CARD}\ntouches: scripts/a.ts\ncontinue: ${cardContinue}\nwho: shift\n\nDo it.\n`
}

async function answerReturnsTheDirtyTreeToTheNextAnswer(): Promise<void> {
  const made = mergeBench()
  try {
    const trees = scratchDir('z6-answer-')
    const worktree = path.join(trees, `mc-${DIRTY_CARD}`)
    mkdirSync(worktree, { recursive: true })
    const text = dirtyCardText('stop')
    const ts = (): string => made.clock.now().toISOString()
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${DIRTY_CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${DIRTY_CARD}` }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${DIRTY_CARD}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${DIRTY_CARD}`, base: sha('1') }, legacy: false })
    made.gitHub.open({ number: DIRTY_PR, head: sha('a'), review: 'failure' })
    appendEvent(made.db, { ts: ts(), type: REVIEW_RECORDED, actor: 'worker:review:worker-1', cardId: DIRTY_CARD, pr: DIRTY_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:${DIRTY_CARD}:${sha('a')}`, payload: { head: sha('a'), verdict: 'changes', findings: [] }, legacy: false })
    made.tick()
    const left = { path: worktree, head: sha('a'), localCommits: [], dirty: true }
    const owners: string[] = []
    const sessions: string[] = []
    const answered = (): number => sessions.length
    const parts: AnswerNodeRun = { silentMs: SILENT_MS, db: made.db, answerer: async () => {
      sessions.push(`answer-${sessions.length + 1}`)
      if (sessions.length === 1)
        throw new Error('the answer session was killed with its work uncommitted')
      return { session: 'card-session-1', resumed: true, before: sha('a'), after: sha('e'), owner: null }
    }, ownerMerges: () => '', cardText: () => text, clock: made.clock.now, session: 'answer-node-z6', mode: 'live', env: { [slotsVariable('answer')]: '1' }, trees: { home: trees, exists: existsSync, branchOf: () => `feat/card-${DIRTY_CARD}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, mergeMain: () => () => ({ kind: 'refused', why: 'no main in the bench' }), treeState: () => left, ownTree: (card, prHead) => {
      owners.push(card.worktree)
      return { kind: 'reset', head: prHead, dropped: [], dirty: true }
    } }
    await runAnswerNode(parts)
    const failed = eventsOf(made.db, TASK_FAILED)
    if (answered() !== 1 || JSON.stringify(failed.map(each => each.tree)) !== JSON.stringify([left]) || JSON.stringify(carriedTreeOf(ANSWER_BUS.answers(made.db), DIRTY_CARD)) !== JSON.stringify(left))
      throw new Error(`an answer session that died with a dirty tree did not return the tree with its task: ${JSON.stringify(failed)}`)
    made.clock.advance(HOLD_RECHECK_MS)
    made.tick()
    await runAnswerNode(parts)
    if (answered() !== 2 || owners.join() !== worktree || eventsOf(made.db, CARD_ANSWERED).length !== 1)
      throw new Error(`the next answer did not own the returned dirty tree: ${answered()} sessions, owners ${owners.join()}`)
  }
  finally {
    made.close()
  }
}

async function closeKeepsTheDirtyTree(): Promise<void> {
  const root = scratchDir('z6-close-')
  const repo = path.join(root, 'repo')
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(path.join(repo, 'README.md'), 'repo\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  git(repo, 'worktree', 'add', '-q', '-b', `feat/card-${DIRTY_CARD}`, path.join(root, `mc-${DIRTY_CARD}`))
  const worktree = realpathSync(path.join(root, `mc-${DIRTY_CARD}`))
  writeFileSync(path.join(worktree, 'README.md'), HALF_DONE)
  const made = mergeBench()
  try {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${DIRTY_CARD}`, payload: { session: 's', worktree, branch: `feat/card-${DIRTY_CARD}`, base: 'f'.repeat(40), pid: 1, pgid: 1 }, legacy: false })
    made.gitHub.open({ number: DIRTY_PR })
    made.tick()
    cardVerified(made.db, made.clock.now().toISOString(), DIRTY_CARD, DIRTY_PR)
    made.gitHub.close(DIRTY_PR, true)
    made.tick()
    detectClose(made.db, made.clock.now)
    const node = new CloseNode({ silentMs: SILENT_MS, db: made.db, reported: () => 'run', clock: made.clock.now, session: 'z6-close', parking: scratchDir('z6-close-parking-'), mode: 'shadow', env: {}, trees: gitTreeRemover(repo) })
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal })
    const kept = eventsOf(made.db, ARTIFACT_KEPT)
    if (node.getState().lastStep?.kind !== 'closed' || JSON.stringify(kept) !== JSON.stringify([{ path: worktree, by: 'worker:close:z6-close', dirty: 1 }]))
      throw new Error(`close did not keep the dirty tree of a closed card with its record: ${JSON.stringify(kept)}`)
    if (readFileSync(path.join(worktree, 'README.md'), 'utf8') !== HALF_DONE)
      throw new Error('close lost the uncommitted work of the card tree')
  }
  finally {
    made.close()
  }
}

async function launchContinuesInTheDirtyTree(): Promise<void> {
  const made = mergeBench()
  try {
    const worktree = scratchDir('z6-launch-')
    mkdirSync(path.join(worktree, 'scripts'), { recursive: true })
    writeFileSync(path.join(worktree, 'scripts/a.ts'), HALF_DONE)
    const text = dirtyCardText('auto')
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:z6`, payload: { card: `#${DIRTY_CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'z6', text, textSha: textSha(text) }, legacy: false })
    made.tick()
    const freshTree = scratchDir('z6-launch-fresh-')
    const trees = [worktree, freshTree]
    let started = 0
    const starter: CardStarter = { start: (card) => {
      const tree = trees[Math.min(started, trees.length - 1)]!
      started += 1
      return { kind: 'started', card: { session: `s-${card.cardId}-${started}`, worktree: tree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
    }, stop: () => {} }
    const handedTrees: { tree: string, work: string | null }[] = []
    const continuer: SessionContinuer = { continueFrom: (card, from) => {
      const file = path.join(from.worktree, 'scripts/a.ts')
      handedTrees.push({ tree: from.worktree, work: existsSync(file) ? readFileSync(file, 'utf8') : null })
      return { kind: 'started', card: { ...from, session: `s-${card.cardId}-c${handedTrees.length}` } }
    } }
    const askedAtLine: string[] = []
    const launchDir = scratchDir('z6-launch-dir-')
    const launch = new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer, clock: made.clock.now, session: 'node-z6', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: (card) => {
      askedAtLine.push(card.worktree)
      return card.worktree === worktree
    }, handedOff: () => false, reportOf: reportSince(launchDir), machine: new MachineSessions(scratchDir('z6-launch-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await launch.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    made.tick()
    launch.stopOverdue()
    const continued = eventsOf(made.db, CARD_CONTINUED)
    if (askedAtLine.length === 0 || askedAtLine.some(tree => tree !== worktree))
      throw new Error(`the launch node did not ask whether the session in the dirty tree reached the context line: ${JSON.stringify(askedAtLine)}`)
    if (started !== 1 || handedTrees.length !== 1 || continued.length !== 1 || eventsOf(made.db, CARD_STOPPED).length > 0)
      throw new Error(`a session that reached the context line with no handoff was not continued from it: ${started} starts, ${handedTrees.length} continuations, ${JSON.stringify(continued)}`)
    if (handedTrees[0]!.tree !== worktree || continued[0]!.worktree !== worktree || continued[0]!.from !== `s-${DIRTY_CARD}-1`)
      throw new Error(`the continuation ran in a tree other than the one its session left dirty: ${JSON.stringify({ handed: handedTrees, continued })}`)
    if (handedTrees[0]!.work !== HALF_DONE || readFileSync(path.join(worktree, 'scripts/a.ts'), 'utf8') !== HALF_DONE)
      throw new Error('the continuation lost the uncommitted work of the card tree')
  }
  finally {
    made.close()
  }
}

async function mergeHandsADirtyPullRequestToItsAnswer(): Promise<void> {
  const made = benchUnderTheMergeNode()
  try {
    made.gitHub.open({ number: DIRTY_PR, head: sha('a'), review: 'success' })
    made.tick()
    made.gitHub.pulls.get(DIRTY_PR)!.mergeable_state = 'dirty'
    const parked = made.merge(made.lease()!)
    if (parked.kind !== 'denied' || !JSON.stringify(parked.denial).includes('"parkedUntil":"new_head"'))
      throw new Error(`a pull request that does not merge clean was not parked until a new head: ${JSON.stringify(parked)}`)
    made.tick()
    if (made.lease() !== null)
      throw new Error('the merge node leased the dirty head again')
    made.gitHub.open({ number: DIRTY_PR, head: sha('b'), review: 'success' })
    made.tick()
    const merged = made.merge(made.lease()!)
    if (merged.kind !== 'merged')
      throw new Error(`the new head that resolved the dirty pull request did not merge: ${JSON.stringify(merged)}`)
  }
  finally {
    made.close()
  }
}

async function restartHandsTheDirtyTreeToLaunch(): Promise<void> {
  const made = mergeBench()
  try {
    const ts = (): string => made.clock.now().toISOString()
    const dir = scratchDir('z6-restart-')
    mkdirSync(path.join(dir, 'scripts'), { recursive: true })
    writeFileSync(path.join(dir, 'scripts/a.ts'), HALF_DONE)
    appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${DIRTY_CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${DIRTY_CARD}` }, legacy: false })
    appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${DIRTY_CARD}`, payload: { session: 'card-session-1', worktree: dir, branch: `feat/card-${DIRTY_CARD}`, base: OLD_MAIN }, legacy: false })
    made.tick()
    observeChain(made.db, ts(), 'worker:chain:shift-1', { dir, parking: '/parking/lane-1', cardId: DIRTY_CARD, sha: OLD_MAIN, pid: BOUNDARY_LEADER, leader: BOUNDARY_LEADER, boundary: true, state: 'running' }, ROLE_BUS)
    queueTaskWithin(made.db, ts(), { queue: 'restart', cardId: DIRTY_CARD, head: NEW_MAIN })
    const signalled: number[] = []
    const worker = new RestartWorker({ ...restartRepositoriesOf(made.db, SILENT_MS), processes: { commandLine: pid => pid === BOUNDARY_LEADER ? `node chain ${dir}` : null, signalGroup: leader => signalled.push(leader) }, launchSwitchedOn: () => true, clock: made.clock.now, session: 'restart-z6' })
    const handed = worker.step()
    if (handed.kind !== 'handed' || !handed.cardStopped || signalled.join() !== String(BOUNDARY_LEADER))
      throw new Error(`a chain stopped at its boundary with a dirty tree was not handed to launch: ${JSON.stringify(handed)}`)
    const stopped = eventsOf(made.db, CARD_STOPPED)
    if (stopped.length !== 1 || stopped[0]!.reason !== 'fault' || !String(stopped[0]!.detail).includes(dir))
      throw new Error(`the restart did not stop the card with the tree it hands back: ${JSON.stringify(stopped)}`)
    if (readFileSync(path.join(dir, 'scripts/a.ts'), 'utf8') !== HALF_DONE)
      throw new Error('the restart lost the uncommitted work of the card tree')
  }
  finally {
    made.close()
  }
}

const WRITING_TRANSCRIPT = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'planted.txt' } }] } })}\n`

async function reviewTakesNoPassFromADirtiedTree(): Promise<void> {
  const dir = scratchDir('z6-review-')
  const removed: string[] = []
  const trees = new ReviewTrees('/repo', dir, {
    git: (_cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'add')
        mkdirSync(args[3]!, { recursive: true })
      if (args[0] === 'worktree' && args[1] === 'remove') {
        removed.push(args.at(-1)!)
        rmSync(args.at(-1)!, { recursive: true, force: true })
      }
    },
    worktrees: () => [],
    prepare: () => {},
    state: tree => ({ head: sha('a'), status: readdirSync(tree).map(name => `?? ${name}`) }),
  })
  const descendants: SessionDescendants = { table: new InMemoryProcessTable({ rows: [] }), end: () => {}, pause: async () => {}, every: () => () => {}, sampleMs: 1, graceMs: 1 }
  const start: ReviewStart = { env: process.env, gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {}, descendants }
  const reviews: Awaited<ReturnType<Reviewer>>[] = []
  const reviewer = claudeReviewer(claudeClient, trees, start, async (params) => {
    writeFileSync(params.stdoutPath, WRITING_TRANSCRIPT)
    writeFileSync(path.join(dir, params.sessionId, 'planted.txt'), HALF_DONE)
    writeFileSync(path.join(dir, `${params.sessionId}.verdict.json`), '{"verdict":"pass","findings":[]}')
    return 0
  }, () => {}, MINUTE)
  const recording: Reviewer = async (...args) => {
    const review = await reviewer(...args)
    reviews.push(review)
    return review
  }
  const gitHub = new FakeGitHub()
  gitHub.open({ number: REVIEW_PR })
  await dryRun(gitHub.client, recording, () => fullReview('a law witness'), REVIEW_PR)
  const review = reviews[0]
  if (reviews.length !== 1 || review!.verdict !== 'changes' || JSON.stringify(review!.tree?.mutated) !== JSON.stringify(['planted.txt']))
    throw new Error(`a review session that dirtied its tree kept its pass: ${JSON.stringify(reviews.map(each => ({ verdict: each.verdict, mutated: each.tree?.mutated })))}`)
  if (removed.length !== 1 || existsSync(removed[0]!))
    throw new Error(`the dirtied review tree was not removed: ${removed.join(', ') || 'no removal'}`)
}

function treeGit(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function committedIn(tree: string, text: string, message: string): string {
  mkdirSync(path.join(tree, 'scripts'), { recursive: true })
  writeFileSync(path.join(tree, 'scripts/a.ts'), text)
  treeGit(tree, ['add', '-A'])
  treeGit(tree, ['commit', '-q', '-m', message])
  return treeGit(tree, ['rev-parse', 'HEAD'])
}

async function updateGivesAConflictInsideTheTouchesToTheAnswer(): Promise<void> {
  const root = scratchDir('z6-update-')
  const origin = path.join(root, 'origin.git')
  const seed = path.join(root, 'seed')
  const tree = path.join(root, 'tree')
  const branch = `feat/card-${DIRTY_CARD}`
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['clone', '-q', origin, seed], { stdio: 'ignore' })
  treeGit(seed, ['checkout', '-q', '-b', 'main'])
  committedIn(seed, 'base\n', 'base')
  treeGit(seed, ['push', '-q', 'origin', 'main'])
  execFileSync('git', ['clone', '-q', '-b', 'main', origin, tree], { stdio: 'ignore' })
  treeGit(tree, ['checkout', '-q', '-b', branch])
  const head = committedIn(tree, HALF_DONE, 'card work')
  treeGit(tree, ['push', '-q', 'origin', branch])
  committedIn(seed, 'main version\n', 'main moves')
  treeGit(seed, ['push', '-q', 'origin', 'main'])
  const made = liveBench()
  try {
    const text = dirtyCardText('auto')
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: DIRTY_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${DIRTY_CARD}`, payload: { text, textSha: textSha(text), lane: null, decision: 'owner', contour: 'cheap', depends: [] }, legacy: false })
    made.gitHub.open({ number: DIRTY_PR, head, mergeable_state: 'dirty', review: 'success' })
    made.tick()
    detectUpdate(made)
    const node = new UpdateNodeUnderWitness({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session: 'update-z6', mode: 'live', env: {}, mergeMain: mainMergeInCardTree(treeGit, () => tree) })
    const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'update', node.actor)
    if (lease === null)
      throw new Error(`no update task of the dirty pull request #${DIRTY_PR} was queued`)
    node.handleUnderWitness(lease)
    if (treeGit(tree, ['rev-parse', 'HEAD']) !== head || treeGit(tree, ['status', '--porcelain']) !== '' || treeGit(origin, ['rev-parse', `refs/heads/${branch}`]) !== head)
      throw new Error('the update left the card tree off its head or dirty after a conflict inside the touches')
    if (readFileSync(path.join(tree, 'scripts/a.ts'), 'utf8') !== HALF_DONE)
      throw new Error('the update lost the card\'s own side of the conflict')
    if (!answerCandidates(answerParts().answers(made.db), made.clock.now().toISOString(), answerParts()).some(task => task.cardId === DIRTY_CARD) || eventsOf(made.db, OWNER_WAIT_OPENED).length > 0)
      throw new Error('a conflict inside the touches of the card did not go to its answer')
  }
  finally {
    made.close()
  }
}

async function witnessRemovesTheTreesItsCommandsDirtied(): Promise<void> {
  await onAWitnessedCard(async ({ db, trees }) => {
    const cwds: string[] = []
    const shell: TimedShell = async (_command, cwd) => {
      cwds.push(cwd)
      writeFileSync(path.join(cwd, 'planted.txt'), HALF_DONE)
      return { status: existsSync(path.join(cwd, 'done.txt')) ? 0 : 1, output: '', timedOut: false }
    }
    const controller = new AbortController()
    await new WitnessNode({ silentMs: SILENT_MS, db, clock: () => new Date('2026-10-21T10:02:00.000Z'), session: 'witness-z6', mode: 'live', env: {}, shell, trees }).run({ pause: async () => controller.abort(), signal: controller.signal })
    if (cwds.length === 0 || eventsOf(db, WITNESS_RECORDED).length !== 1)
      throw new Error(`the witness run in trees its commands dirtied was not recorded: ${cwds.length} runs`)
    const left = cwds.filter(cwd => existsSync(cwd))
    if (left.length > 0)
      throw new Error(`the witness left the trees its commands dirtied: ${left.join(', ')}`)
  })
}

async function dirtyTreeHasAWayBack(node: LawNode): Promise<void> {
  const nodes: Record<LawNode, () => Promise<void>> = { answer: answerReturnsTheDirtyTreeToTheNextAnswer, close: closeKeepsTheDirtyTree, launch: launchContinuesInTheDirtyTree, merge: mergeHandsADirtyPullRequestToItsAnswer, restart: restartHandsTheDirtyTreeToLaunch, review: reviewTakesNoPassFromADirtiedTree, update: updateGivesAConflictInsideTheTouchesToTheAnswer, witness: witnessRemovesTheTreesItsCommandsDirtied }
  await nodes[node]()
}

const WITNESSES: Witnesses = {
  [RESTART_KEEPS_SESSION]: { law: 'Z1', run: onNodes(restartKeepsSession) },
  [REVIEW_KEEPS_SESSION_AND_LEAVES_NO_DESCENDANT]: { law: 'Z1', run: onNodes(reviewKeepsSessionAndLeavesNoDescendant) },
  [LEAVING_NODE_KEEPS_ITS_CHILDREN]: { law: 'Z1', run: onNodes(leavingNodeKeepsItsChildren) },
  [INFRASTRUCTURE_RETRIED]: { law: 'Z2', run: infrastructureFailureIsRetried },
  [DIRECT_IMPORTER_WIDENED]: { law: 'Z3', run: onNodes(directImporterWidened) },
  [LIVE_SESSION_WAIT_LIFTED]: { law: 'Z4', run: onNodes(liveSessionWaitIsRecordedAndLifted) },
  [NODE_WAIT_RECORDED_AND_LIFTED]: { law: 'Z4', run: onNodes(nodeWaitIsRecordedAndLifted) },
  [WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER]: { law: 'Z4', run: windowWokenByTheWaitAndItsLifter },
  [EVERY_LAUNCH_WRITES_ITS_EVENT]: { law: 'Z5', run: onNodes(everyLaunchWritesItsEvent) },
  [LAUNCH_BODY_FROM_LATEST_ADMISSION]: { law: 'Z3', run: onNodes(launchBodyFromLatestAdmission) },
  [MERGE_OUTSIDE_TOUCHES_REFUSED]: { law: 'Z3', run: onNodes(mergeRefusesOutsideTouches) },
  [WINDOW_DECISION_UNDER_A_SHARD]: { law: 'Z3', run: onNodes(windowDecisionUnderAShard) },
  [LIVENESS_FROM_TWO_SIGNALS]: { law: 'Z7', run: livenessFromTwoSignals },
  [LAUNCH_STOP_SPENDS_NO_CONTINUATION]: { law: 'Z8', run: onNodes(launchStopSpendsNoContinuation) },
  [ANSWER_STOP_SPENDS_NO_RESTART]: { law: 'Z8', run: onNodes(answerStopSpendsNoRestart) },
  [OWNER_LAUNCH_PAST_CONDITIONS]: { law: 'Z10', run: onNodes(ownerLaunchPastConditions) },
  [DECISION_LIFTS_STOP_QUEUES_ANSWER]: { law: 'Z9', run: onNodes(decisionLiftsStopAndQueuesItsAnswer) },
  [DIRTY_TREE_HAS_A_WAY_BACK]: { law: 'Z6', run: onNodes(dirtyTreeHasAWayBack) },
}

function cellKinds(cell: LawCell): string[] {
  return ['witness', 'notApplicable', 'gap'].filter(kind => kind in cell)
}

function cellFaults(law: LawId, node: LawNode, cell: LawCell | undefined, witnesses: Witnesses): string[] {
  if (cell === undefined)
    return [`${law} × ${node}: no cell`]
  if (cellKinds(cell).length !== 1)
    return [`${law} × ${node}: a cell is exactly one of witness, notApplicable or gap`]
  if ('witness' in cell)
    return witnesses[cell.witness]?.law === law ? [] : [`${law} × ${node}: witness ${cell.witness} is not a witness of ${law} the suite runs`]
  if ('notApplicable' in cell)
    return cell.notApplicable.trim() === '' ? [`${law} × ${node}: not applicable without its reason`] : []
  return cell.gap.length === 0 || cell.gap.some(card => !Number.isInteger(card) || card <= 0) ? [`${law} × ${node}: a gap names the card that closes it`] : []
}

function registryFaults(cells: LawCells, witnesses: Witnesses): string[] {
  const unknownLaws = Object.keys(cells).filter(law => !Object.hasOwn(LAWS, law)).map(law => `${law}: a law the registry does not declare`)
  return [...unknownLaws, ...lawIds().flatMap((law) => {
    const row = cells[law] as Partial<Record<LawNode, LawCell>> | undefined
    if (row === undefined)
      return [`${law}: no row`]
    const strangers = Object.keys(row).filter(node => !(LAW_SITES as readonly string[]).includes(node)).map(node => `${law} × ${node}: not a law site`)
    return [...strangers, ...LAW_NODES.flatMap(node => cellFaults(law, node, row[node], witnesses))]
  })]
}

function failureOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function lawOutcome(law: LawId, node: LawSite, witnesses: Witnesses, reaches: Reaches = reachesSite): Promise<string | null> {
  const ofTheLaw = Object.entries(witnesses).filter(([, witness]) => witness.law === law)
  if (ofTheLaw.length === 0)
    return `no witness of ${law} runs on ${node}`
  const failures: string[] = []
  for (const [id, witness] of ofTheLaw) {
    try {
      if (await reaches(node, async () => witness.run(node)))
        return null
      failures.push(`${id}: passes without calling ${sourceOf(node)}`)
    }
    catch (error) {
      failures.push(`${id}: ${failureOf(error)}`)
    }
  }
  return failures.join('; ')
}

function gapTitle(law: LawId, node: LawNode, cards: readonly number[]): string {
  return `gap: ${law} × ${node} → ${cards.map(card => `#${card}`).join(', ')}`
}

function siteWithoutSource(site: LawSite): boolean {
  return !existsSync(path.join(REPO_ROOT, sourceOf(site)))
}

function recordedLawGaps(): Record<string, number> {
  return Object.fromEntries(Object.entries(readRatchet(REPO_ROOT)).filter(([key]) => key.startsWith(LAW_GAP_PREFIX)))
}

describe('the laws of a node', () => {
  it('every law has a cell for each of the 8 nodes and every witness cell names a witness', () => {
    expect(lawIds()).toEqual(OWNER_LAWS)
    expect(LAW_SITES.filter(siteWithoutSource)).toEqual([])
    expect(NODE_DECLARATIONS.map(({ kind }) => kind).filter(kind => !(LAW_NODES as readonly string[]).includes(kind))).toEqual([])
    expect(LAW_NODES).toHaveLength(8)
    expect(registryFaults(LAW_CELLS, WITNESSES)).toEqual([])

    const unwitnessed = { ...LAW_CELLS, Z2: { ...LAW_CELLS.Z2, merge: { witness: 'Z2-unwritten' } } }
    const missing = { ...LAW_CELLS, Z5: Object.fromEntries(Object.entries(LAW_CELLS.Z5).filter(([node]) => node !== 'review')) } as unknown as LawCells
    const unreasoned = { ...LAW_CELLS, Z1: { ...LAW_CELLS.Z1, close: { notApplicable: ' ' } } }
    const cardless = { ...LAW_CELLS, Z6: { ...LAW_CELLS.Z6, update: { gap: [] } } }

    expect(registryFaults(unwitnessed, WITNESSES)).toEqual([expect.stringContaining('Z2 × merge: witness Z2-unwritten')])
    expect(registryFaults(missing, WITNESSES)).toEqual(['Z5 × review: no cell'])
    expect(registryFaults(unreasoned, WITNESSES)).toEqual(['Z1 × close: not applicable without its reason'])
    expect(registryFaults(cardless, WITNESSES)).toEqual(['Z6 × update: a gap names the card that closes it'])
  })

  it('a gap cell that passes is red until its row is struck', async () => {
    const passing: Witnesses = { 'Z5-seeded': { law: 'Z5', run: async () => {} } }
    const failing: Witnesses = { 'Z5-seeded': { law: 'Z5', run: async () => Promise.reject(new Error('launch wrote no event')) } }
    const calling: Reaches = async (_site, run) => {
      await run()
      return true
    }

    expect(await lawOutcome('Z5', 'launch', passing, calling)).toBeNull()
    expect(await lawOutcome('Z5', 'launch', passing)).toBe(`Z5-seeded: passes without calling ${sourceOf('launch')}`)
    expect(await lawOutcome('Z5', 'launch', failing)).toBe('Z5-seeded: launch wrote no event')
    expect(await lawOutcome('Z5', 'launch', {})).toBe('no witness of Z5 runs on launch')
    expect(registryFaults({ ...LAW_CELLS, Z5: { ...LAW_CELLS.Z5, launch: { witness: 'Z5-seeded' } } }, { ...WITNESSES, ...passing })).toEqual([])
  })

  const intakeDecisionsLaw: LawId = 'Z3'
  it(`${intakeDecisionsLaw} x intake is witnessed by intake reading the decisions in force and holds no gap row`, () => {
    expect(LAW_CELLS[intakeDecisionsLaw].intake).toEqual({ witness: INTAKE_WITNESS_TRANSFER })
    expect(gapRows().filter(({ law, node }) => law === intakeDecisionsLaw && node === 'intake')).toEqual([])
  })

  it('z3 x merge is witnessed by the merge node refusing a head outside the touches of its card, as D-460 rules', () => {
    expect(LAW_CELLS.Z3.merge).toEqual({ witness: MERGE_OUTSIDE_TOUCHES_REFUSED })
  })

  const laneWaitLaw: LawId = 'Z4'
  it(`${laneWaitLaw} x answer and intake are witnessed by their own wait records`, () => {
    expect(LAW_CELLS[laneWaitLaw].answer).toEqual({ witness: LIVE_SESSION_WAIT_LIFTED })
    expect(LAW_CELLS[laneWaitLaw].intake).toEqual({ witness: INTAKE_WAIT_RECORD })
    expect(gapRows().filter(({ law, node }) => law === laneWaitLaw && node === 'intake')).toEqual([])
  })

  it('law Z4 holds in launch and window', async () => {
    expect(LAW_CELLS.Z4.launch).toEqual({ witness: NODE_WAIT_RECORDED_AND_LIFTED })
    expect(LAW_CELLS.Z4.window).toEqual({ witness: WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER })
    expect(await lawOutcome('Z4', 'launch', WITNESSES)).toBeNull()
    expect(await lawOutcome('Z4', 'window', WITNESSES)).toBeNull()
    await expect(WITNESSES[WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER]!.run('launch')).rejects.toThrow('no window wake is wired on launch')
    expect(gapRows().filter(({ law }) => law === 'Z4')).toEqual([])
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z4:`))).toEqual([])
  }, 120_000)

  it('an infrastructure retry and a direct importer widening are witnessed through the node module itself', async () => {
    for (const node of ['answer', 'launch', 'update'] as const) {
      expect(LAW_CELLS.Z2[node]).toEqual({ witness: INFRASTRUCTURE_RETRIED })
      expect(await lawOutcome('Z2', node, WITNESSES), node).toBeNull()
    }
    expect(LAW_CELLS.Z3.answer).toEqual({ witness: DIRECT_IMPORTER_WIDENED })
    expect(await lawOutcome('Z3', 'answer', WITNESSES)).toBeNull()
    expect(Object.keys(recordedLawGaps()).filter(key => ['Z2:answer', 'Z2:launch', 'Z2:update', 'Z3:answer'].some(cell => key === `${LAW_GAP_PREFIX}${cell}`))).toEqual([])
  })

  const retryLaw: LawId = 'Z2'
  it(`${retryLaw} holds in review, supervisor, window and witness`, async () => {
    for (const site of ['review', 'supervisor', 'window', 'witness'] as const) {
      expect(LAW_CELLS.Z2[site], site).toEqual({ witness: INFRASTRUCTURE_RETRIED })
      expect(await lawOutcome('Z2', site, WITNESSES), site).toBeNull()
    }
    expect(await lawOutcome('Z2', 'close', WITNESSES)).toContain('no infrastructure retry is wired on close')
    expect(gapRows().filter(({ law }) => law === 'Z2')).toEqual([])
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z2:`))).toEqual([])
  })

  const sessionLaw: LawId = 'Z1'
  it(`${sessionLaw} x review: no descendant of a finished review session is alive when its tree is removed`, async () => {
    expect(LAW_CELLS.Z1.review).toEqual({ witness: REVIEW_KEEPS_SESSION_AND_LEAVES_NO_DESCENDANT })
    expect(recordedLawGaps()[`${LAW_GAP_PREFIX}Z1:review`]).toBeUndefined()
    expect(await lawOutcome('Z1', 'review', WITNESSES)).toBeNull()
  })

  it('law Z1 holds in answer, launch and witness', async () => {
    for (const node of ['answer', 'launch', 'witness'] as const) {
      expect(LAW_CELLS.Z1[node], node).toEqual({ witness: LEAVING_NODE_KEEPS_ITS_CHILDREN })
      expect(await lawOutcome('Z1', node, WITNESSES), node).toBeNull()
    }
    expect(await lawOutcome('Z1', 'close', { [LEAVING_NODE_KEEPS_ITS_CHILDREN]: WITNESSES[LEAVING_NODE_KEEPS_ITS_CHILDREN]! })).toContain('no leave of the close node')
    expect(gapRows().filter(({ law }) => law === 'Z1')).toEqual([])
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z1:`))).toEqual([])
  })

  it('law Z7 holds in answer, launch, netwatch, review and witness', async () => {
    for (const site of ['answer', 'launch', 'netwatch', 'review', 'witness'] as const) {
      expect(LAW_CELLS.Z7[site], site).toEqual({ witness: LIVENESS_FROM_TWO_SIGNALS })
      expect(await lawOutcome('Z7', site, WITNESSES), site).toBeNull()
    }
    await expect(WITNESSES[LIVENESS_FROM_TWO_SIGNALS]!.run('close')).rejects.toThrow('no reading of liveness is wired on close')
    expect(gapRows().filter(({ law }) => law === 'Z7')).toEqual([])
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z7:`))).toEqual([])
  }, 120_000)

  it('law Z3 holds in close, restart, review, update and witness', async () => {
    for (const node of ['close', 'restart', 'review', 'update', 'witness'] as const) {
      expect(LAW_CELLS.Z3[node], node).toEqual({ witness: WINDOW_DECISION_UNDER_A_SHARD })
      expect(await lawOutcome('Z3', node, WITNESSES), node).toBeNull()
    }
    await expect(WITNESSES[WINDOW_DECISION_UNDER_A_SHARD]!.run('answer')).rejects.toThrow('no window decision under a shard is wired on answer')
    expect(gapRows().filter(({ law }) => law === 'Z3')).toEqual([])
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z3:`))).toEqual([])
  }, 120_000)

  it(`${laneWaitLaw} holds in close, merge, restart, review, update and witness`, async () => {
    for (const node of ['close', 'merge', 'restart', 'review', 'update', 'witness'] as const) {
      expect(LAW_CELLS.Z4[node], node).toEqual({ witness: NODE_WAIT_RECORDED_AND_LIFTED })
      expect(await lawOutcome('Z4', node, WITNESSES), node).toBeNull()
    }
    await expect(WITNESSES[NODE_WAIT_RECORDED_AND_LIFTED]!.run('answer')).rejects.toThrow('no wait of the answer node is wired to its record and the one who lifts it')
  }, 120_000)

  it('law Z5 holds in every node', async () => {
    for (const node of LAW_NODES) {
      expect(LAW_CELLS.Z5[node], node).toEqual({ witness: EVERY_LAUNCH_WRITES_ITS_EVENT })
      expect(await lawOutcome('Z5', node, WITNESSES), node).toBeNull()
    }
    await expect(WITNESSES[EVERY_LAUNCH_WRITES_ITS_EVENT]!.run('netwatch')).rejects.toThrow('no witness of this law is wired beyond the nodes, on netwatch')
    expect(gapRows().filter(({ law }) => law === 'Z5')).toEqual([])
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z5:`))).toEqual([])
  }, 120_000)

  it('law Z6 holds in answer, close, launch and merge', async () => {
    for (const node of ['answer', 'close', 'launch', 'merge'] as const) {
      expect(LAW_CELLS.Z6[node], node).toEqual({ witness: DIRTY_TREE_HAS_A_WAY_BACK })
      expect(await lawOutcome('Z6', node, WITNESSES), node).toBeNull()
    }
    await expect(WITNESSES[DIRTY_TREE_HAS_A_WAY_BACK]!.run('netwatch')).rejects.toThrow('no witness of this law is wired beyond the nodes, on netwatch')
    for (const node of ['answer', 'close', 'launch', 'merge'])
      expect(Object.keys(recordedLawGaps())).not.toContain(`${LAW_GAP_PREFIX}Z6:${node}`)
  }, 120_000)

  it('law Z6 holds in restart, review, update and witness', async () => {
    for (const node of ['restart', 'review', 'update', 'witness'] as const) {
      expect(LAW_CELLS.Z6[node], node).toEqual({ witness: DIRTY_TREE_HAS_A_WAY_BACK })
      expect(await lawOutcome('Z6', node, WITNESSES), node).toBeNull()
    }
    expect(gapRows()).toEqual([])
    expect(Object.keys(recordedLawGaps())).toEqual([])
  }, 120_000)

  it('law Z9 holds in answer and launch', async () => {
    expect(LAW_CELLS.Z9.answer).toEqual({ witness: DECISION_LIFTS_STOP_QUEUES_ANSWER })
    expect(LAW_CELLS.Z9.launch).toEqual({ witness: DECISION_LIFTS_STOP_QUEUES_ANSWER })
    expect(await lawOutcome('Z9', 'answer', WITNESSES)).toBeNull()
    expect(await lawOutcome('Z9', 'launch', WITNESSES)).toBeNull()
    expect(Object.keys(recordedLawGaps()).filter(key => key.startsWith(`${LAW_GAP_PREFIX}Z9:`))).toEqual([])
  })

  const AGENT_STOPS_A_DECISION_MEETS = {
    'an open question with no pull request goes back to work': { code: OPEN_QUESTION, withOpenPullRequest: false, lifted: true },
    'an open question with an open pull request stays for the answer node': { code: OPEN_QUESTION, withOpenPullRequest: true, lifted: false },
    'a stop outside the touches is not lifted by a decision': { code: OUTSIDE_TOUCHES, withOpenPullRequest: false, lifted: false },
  }

  it.each(Object.entries(AGENT_STOPS_A_DECISION_MEETS))('law Z9: a decision on a question.agent stop — %s', (_, { code, withOpenPullRequest, lifted }) => {
    const { stopped, decided } = statesAroundTheDecision(code, withOpenPullRequest)
    expect(stopped).toBe('stopped')
    if (lifted)
      expect(decided).not.toBe(stopped)
    else
      expect(decided).toBe(stopped)
  })

  it('a new gap row is a ratchet break', () => {
    const recorded = recordedLawGaps()
    const added = { ...LAW_CELLS, Z1: { ...LAW_CELLS.Z1, close: { gap: [1777] } } }

    expect(recorded).toEqual(lawGapNumbers())
    expect(Object.keys(recorded)).toHaveLength(gapRows().length)
    expect(ratchetBreaks(recorded, lawGapNumbers())).toEqual([])
    expect(ratchetBreaks(recorded, lawGapNumbers(added))).toEqual([expect.stringContaining(`${LAW_GAP_PREFIX}Z1:close grew from 0 to 1`)])
    expect(ratchetBreaks(lawGapNumbers(added), lawGapNumbers())).toEqual([expect.stringContaining(`${LAW_GAP_PREFIX}Z1:close went down from 1 to 0`)])
  })

  describe('each law over each node', () => {
    for (const law of lawIds()) {
      for (const node of LAW_NODES) {
        const cell = LAW_CELLS[law][node]
        if ('witness' in cell) {
          it(`${law} × ${node}`, async () => {
            const witness = WITNESSES[cell.witness]

            expect(witness?.law, `${cell.witness} is not a witness of ${law}`).toBe(law)
            expect(await reachesSite(node, async () => witness!.run(node)), `${cell.witness} does not call ${sourceOf(node)}`).toBe(true)
          })
        }
        if ('gap' in cell) {
          it(gapTitle(law, node, cell.gap), async () => {
            expect(await lawOutcome(law, node, WITNESSES), `${law} × ${node} passes: strike its gap row in scripts/nodes/laws.ts and lower contract/ratchet.json in this pull request`).not.toBeNull()
          })
        }
      }
      for (const site of LAW_SITES.filter(each => !(LAW_NODES as readonly LawSite[]).includes(each))) {
        const cell = LAW_CELLS[law][site]
        if ('witness' in cell && Object.hasOwn(WITNESSES, cell.witness)) {
          it(`${law} × ${site}`, async () => {
            expect(WITNESSES[cell.witness]!.law, `${cell.witness} is not a witness of ${law}`).toBe(law)
            expect(await reachesSite(site, async () => WITNESSES[cell.witness]!.run(site)), `${cell.witness} does not call ${sourceOf(site)}`).toBe(true)
          })
        }
      }
    }
  })
})
