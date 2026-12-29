import type { LaunchStep } from '../../nodes/launch/launch-duty-contract.js'
import type { CardStart, CardStarter, ChildExit, QueuedCard, QueuedLaunch, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { DetachedSpawn, SessionContinuer, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { NextCardDecision } from '../../nodes/launch/overlap.js'
import type { ProcessControl } from '../../nodes/restart/chain-process.js'
import type { DiskReader } from '../../ports/disk.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { Lease } from './bus-fake.js'
import type { LaunchNodeParts } from './fake/launch.js'
import type { MergeBench } from './merge-bench.js'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORKTREE_HOME_VARIABLE } from '../../../.claude/hooks/tab-window.mjs'
import { runsLine } from '../../../src/card/covering-tests.js'
import { COVERING_REASON } from '../../../src/card/grammar.js'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { DROPPED_CARD, DROPPED_LANE, STOPPED_CARD } from '../../core/card/card-automaton.js'
import { cardBodyText } from '../../core/card/card-bodies.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CONTINUED, CARD_FELL, CARD_MOVED, CARD_PULSE, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, GHOST_ROW, LADDER_APPROVAL, NODE_DETECTED, NODE_EQUIVALENCE, OWNER_WAIT_OPENED, PR_CLOSED, PR_OPENED, TASK_ENQUEUED, TASK_FAILED, TASK_RELEASED } from '../../core/events/events.js'
import { OPEN_WAIT, Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE, machineBusPath } from '../../core/layout/bus-path.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { HANDOFF_FIELDS } from '../../core/session/handoff-fields.js'
import { eddiesJournalPath, reportPath, treeReportPath } from '../../core/session/places.js'
import * as intake from '../../intake/bus-intake.js'
import { approvalSha256, canonicalImplementText } from '../../ladder/approval.js'
import { ghostJournalAt, recordGhostLine } from '../../ladder/journal.js'
import { LadderCardStarter } from '../../ladder/ladder-starter.js'
import { briefBody, briefPathOf, ladderStep, reviewBody, tasksFilePathOf, tasksFileText } from '../../ladder/ladder.js'
import { reviewOf } from '../../ladder/verdict.js'
import { splitByRepository } from '../../nodes/launch/asked-paths.js'
import { builtHandoff, continuationRefusal, CONTINUE_PROMPT, eddiesEvidence, MAX_RESTARTS, stoppedOnSpend } from '../../nodes/launch/continuation.js'
import { noPullRequestDetail, SESSION_DEATH_CAP } from '../../nodes/launch/ended-session.js'
import { launchWaitsOf } from '../../nodes/launch/lane-assign.js'
import { launchTasks } from '../../nodes/launch/launch-candidates.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { FREED_SESSION_MS, gitChangedPaths, SessionTaking, shellWord, ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { BODY_NOT_FOLDED, LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { renderPrompt } from '../../nodes/launch/prompt.js'
import { collectReport, missingReportDetail, recordedExitCode } from '../../nodes/launch/report-collect.js'
import { AMENDED_AFTER_START, PULSE_MINUTES } from '../../nodes/launch/running-sessions.js'
import { HEARTBEAT_SILENCE_MINUTES, LAUNCH_LIMIT_MINUTES, LAUNCH_START_MINUTES, LAUNCH_UNSTARTED } from '../../nodes/launch/session-stops.js'
import { LAUNCH_NODE } from '../../nodes/node-rows.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { cardIsolationCommand as launchIsolationCommand } from '../../ports/client/claude/adapter.js'
import { carryTranscript, transcriptFile } from '../../ports/client/claude/transcript.js'
import { usageLimitOf } from '../../ports/client/claude/usage-limit.js'
import { measuredOr } from '../../ports/client/contract.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { processGit } from '../../ports/git.js'
import { fixedThermal } from '../../ports/host-thermal.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { factoryText } from '../../ports/repository-text.js'
import { cardSessionOverlay, cardSizeIn, sessionEnv } from '../../ports/session.js'
import { HTTPS_ORIGIN_ENV, launchDirOf, treePrCommand } from '../../ports/tree-publish.js'
import { heartbeatEnv, measureCardSession } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { blockOf, questionBlock, questionRecord } from '../nodes/question-report.js'
import { runOwnerAnswer } from '../owner/owner-answer-on.js'
import { recordHeartbeatOn } from './bound-supervisor.js'
import { busOnFakeStore, FAKE_CARD_TEXT_HEADING as CARD_TEXT_HEADING, continuedOnCardTextOnFake, handoffBuilderOnFakeStore, handoffLadderStepsOnFakeStore, heartbeatBusOnFakeStore, intakeOnFakeStore, intakePortsOnFakeStore, keyOf, launchNodeBuilderOnFakeStore, LaunchNodeOnFakeStore, launchPlacesOnFake, nodeSupplyOnFakeStore, OWNER_WAITS_TABLE as OWNER_WAITS, reportCollectorOnFakeStore, reportSinceOnFakeStore, sessionResultsOnFake, shiftLaunchRunOnFake as shiftLaunchRun, starterPortsOnFakeStore, takingPartsOnFake, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BusDecisions } from './decisions-on.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake as cardTransitions, eventsOf, LAUNCH_BUS, mergeBench, taskState } from './merge-bench.js'
import { detectReview } from './review-detection.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'

const { ghostLinesText } = BUS_CONTRACT
const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const NODE_CURSORS = 'node_cursors'
const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty, declared: LAUNCH_NODE }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitions(), pullRequests)
const HEARTBEAT_BUS = heartbeatBusOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const busIntakePorts = intakePortsOnFakeStore(intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake }), { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db), Date.now) })

const REPORTS = {
  reportPath,
  treeFile: (file: string) => existsSync(file) ? { content: readFileSync(file, 'utf8'), mtimeMs: statSync(file).mtimeMs } : null,
}
const TREE_READS = {
  commitsAhead: (worktree: string, base: string) => processGit.read(worktree, ['rev-list', '--count', `${base}..HEAD`]),
  changedPaths: gitChangedPaths,
}
const reportSince = reportSinceOnFakeStore(REPORTS)
const { eddiesWarned, handoffWrittenSince, hasCommitsAhead, reportResultLine, reportWrittenSince } = sessionResultsOnFake({
  ...REPORTS,
  refusal: continuationRefusal,
  ...TREE_READS,
  eddiesJournalPath,
  evidence: eddiesEvidence,
})

function writtenWithItsDirectory(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

const handoffLadderSteps = handoffLadderStepsOnFakeStore({
  briefPathOf,
  tasksFilePathOf,
  tasksFileText,
  read: file => REPORTS.treeFile(file)?.content ?? null,
  write: writtenWithItsDirectory,
  ghostLinesText,
  exists: existsSync,
  step: ladderStep,
  briefBody,
  reviewBody,
  reviewOf,
})
const launchPlaces = launchPlacesOnFake({ launchDirOf, machineBusPath, treePr: treePrCommand })
const takingParts = takingPartsOnFake(SessionTaking)
const reportCollector = reportCollectorOnFakeStore({ ...REPORTS, collect: (worktree, saved) => collectReport(LAUNCH_BUS, worktree, saved), missing: missingReportDetail, exitCode: recordedExitCode })
const handoffBuilder = handoffBuilderOnFakeStore({
  ...REPORTS,
  built: builtHandoff,
  write: writtenWithItsDirectory,
  ...TREE_READS,
  diff: (worktree, base) => processGit.read(worktree, ['diff', base]),
  lastSteps: (worktree, session) => measuredOr(claudeClient.measure({ session, cwd: worktree, env: process.env }).lastSteps, null),
})
const launchNodeBuilder = launchNodeBuilderOnFakeStore({
  wiring: LAUNCH_ON_THE_FAKE,
  taking: SessionTaking,
  silentMs: SILENT_MS,
  partsOf: run => ({
    endedWith: reportResultLine(run.launchDir),
    reportOf: reportSince(run.launchDir),
    collected: reportCollector(run.launchDir),
    warned: eddiesWarned,
    spendStopped: card => stoppedOnSpend(card.worktree, card.session),
    buildHandoff: handoffBuilder(run.launchDir),
    prompts: promptsDirOf(run.busPath),
  }),
})

class LaunchNode extends LaunchNodeOnFakeStore {
  constructor(parts: LaunchNodeParts) {
    super(LAUNCH_ON_THE_FAKE, parts)
  }
}

type DetectionMode = 'shadow' | 'live'

const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const roomy: DiskReader = () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES })

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class FakeStarter implements CardStarter {
  starts: QueuedCard[] = []
  stops: StartedCard[] = []

  start(card: QueuedCard): CardStart {
    this.starts.push(card)
    return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(card: StartedCard): void {
    this.stops.push(card)
  }
}

class ContinuingStarter extends FakeStarter implements SessionContinuer {
  continued: { card: QueuedCard, from: StartedCard }[] = []

  continueFrom(card: QueuedCard, from: StartedCard): CardStart {
    this.continued.push({ card, from })
    return { kind: 'started', card: { ...from, session: `s-${card.cardId}-c${this.continued.length}` } }
  }
}

const HANDOFF_REPORT = `#1123 a-card\n${HANDOFF_FIELDS.map(field => `${field.label}: ${field.id === 'queue' ? '#1123' : `the ${field.id} of the card`}`).join('\n')}\nboundary: eddies warn\n`

class ProbedLaunchNode extends LaunchNode {
  failOnCall: number | null = null
  private calls = 0

  found(): string[] {
    return this.candidates().map(keyOf)
  }

  override candidates(): QueuedLaunch[] {
    this.calls += 1
    if (this.calls === this.failOnCall)
      throw new Error('injected in the middle of a batch')
    return super.candidates()
  }

  failOnNextCall(after: number): void {
    this.failOnCall = this.calls + after
  }
}

class DetectingLaunchNode extends ProbedLaunchNode {
  protected override handle(lease: Lease): LaunchStep {
    return { kind: 'fenced', taskKey: lease.taskKey }
  }
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  return made
}

function nodeOf(made: MergeBench, mode: DetectionMode = 'shadow', starter: CardStarter = new FakeStarter()): ProbedLaunchNode {
  const parts: LaunchNodeParts = { silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode, env: {}, disk: roomy, isolation: sandboxed }
  return new DetectingLaunchNode(parts)
}

async function once(node: LaunchNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
}

function launchKey(cardId: number): string {
  return keyOf({ queue: 'launch', cardId, generation: `admission-${cardId}` })
}

function admit(made: MergeBench, cardId: number, lane: string, depends: number[] = [], contour = 'cheap'): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane, decision: 'auto', contour, depends, admission: `admission-${cardId}` }, legacy: false })
  return lastEventOf(made, CARD_ADMITTED)
}

function stopped(made: MergeBench, cardId: number): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:launch:earlier', cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${cardId}`, payload: { reason: 'question.owner' }, legacy: false })
  return lastEventOf(made, CARD_STOPPED)
}

function startedEarlier(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:earlier', cardId, pr: null, head: null, dedupeKey: `${CARD_STARTED}:earlier-${cardId}`, payload: { session: 'earlier' }, legacy: false })
}

function mergedWithoutDerive(made: MergeBench, pr: number): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_CLOSED, actor: 'netwatch', cardId: pr + 100, pr, head: null, dedupeKey: `${PR_CLOSED}:${pr}:merged`, payload: { merged: true }, legacy: false })
  reduce(made.db, 'pending', busProjections())
  return lastEventOf(made, PR_CLOSED)
}

function lastEventOf(made: MergeBench, type: string): number {
  const row = made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(type) as { id: number | null }
  return Number(row.id)
}

function byEvent(made: MergeBench): Record<string, unknown>[] {
  return eventsOf(made.db, NODE_DETECTED).filter(each => each.via === 'event')
}

function derivedKeys(made: MergeBench): string[] {
  return launchTasks(LAUNCH_BUS.launches(made.db), Date.now).map(keyOf)
}

function launchRows(made: MergeBench, cardId: number): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'launch' AND card_id = ?`).get(cardId) as { n: number }).n)
}

function enqueuedOf(made: MergeBench, key: string): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.task_key') = ?`).get(TASK_ENQUEUED, key) as { n: number }).n)
}

function cursorOf(made: MergeBench): number {
  return Number((made.db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = 'launch'`).get() as { event_id: number }).event_id)
}

describe('the launch node', () => {
  it('an admitted card with a free lane and a depends settled by a merge are each detected by their event and by a tick', async () => {
    const made = bench()
    const earlier = bench()
    admit(earlier, 912, 'lane-c')
    await once(nodeOf(earlier))
    expect(eventsOf(earlier.db, NODE_DETECTED)).toEqual([{ key: launchKey(912), via: 'tick', event_id: expect.any(Number) as unknown }])

    made.gitHub.open({ number: 990 })
    made.tick()
    const node = nodeOf(made)
    await once(node)
    const free = admit(made, 910, 'lane-a')
    admit(made, 911, 'lane-b', [1090])
    await once(node)
    expect(byEvent(made)).toEqual([{ key: launchKey(910), via: 'event', event_id: free }])

    const merge = mergedWithoutDerive(made, 990)
    await once(node)
    expect(byEvent(made)).toEqual([{ key: launchKey(910), via: 'event', event_id: free }, { key: launchKey(911), via: 'event', event_id: merge }])
  })

  it('an event of card A changes the candidate of card B in the same lane: the node recomputes the whole queue on every event', async () => {
    const made = bench()
    admit(made, 920, 'lane-a')
    admit(made, 921, 'lane-a')
    const node = nodeOf(made)
    await once(node)
    expect(node.found()).toEqual([launchKey(920)])

    const proof = stopped(made, 920)
    await once(node)
    expect(byEvent(made)).toEqual([{ key: launchKey(921), via: 'event', event_id: proof }])
    expect(node.found()).toEqual([launchKey(921)])
  })

  it('the node and launchTasks find one set on one snapshot, and shadow records node.equivalence with nothing on one side only', async () => {
    const made = bench()
    admit(made, 930, 'lane-a')
    admit(made, 931, 'lane-a')
    admit(made, 932, 'lane-b', [1090])
    admit(made, 933, 'lane-c')
    startedEarlier(made, 933)
    const node = nodeOf(made)
    const keys = [launchKey(930)]

    expect(node.found()).toEqual(keys)
    expect(node.found()).toEqual(derivedKeys(made))

    const enqueued = keys.map(key => enqueuedOf(made, key))
    await once(node)
    expect(eventsOf(made.db, NODE_EQUIVALENCE)).toEqual([{ same: keys, only_node: [], only_derive: [], event_id: expect.any(Number) as unknown }])
    expect(keys.map(key => enqueuedOf(made, key))).toEqual(enqueued)
  })

  it('i1: in live mode the node and deriveQueues detect one key, and there is one task row and one task.enqueued', async () => {
    const made = bench()
    const node = nodeOf(made, 'live')
    await once(node)

    admit(made, 940, 'lane-a')
    await once(node)
    expect(enqueuedOf(made, launchKey(940))).toBe(1)
    made.tick()
    await once(node)
    made.tick()

    expect(launchRows(made, 940)).toBe(1)
    expect(enqueuedOf(made, launchKey(940))).toBe(1)
  })

  it('i2: a failure in the middle of a batch rolls back the cursor with its records, and the restart detects each candidate once', async () => {
    const made = bench()
    const node = nodeOf(made)
    await once(node)
    const cursor = cursorOf(made)

    const first = admit(made, 950, 'lane-a')
    admit(made, 951, 'lane-b')
    node.failOnNextCall(1)
    await expect(once(node)).rejects.toThrow('injected in the middle of a batch')
    expect(byEvent(made)).toEqual([])
    expect(cursorOf(made)).toBe(cursor)

    await once(node)
    expect(byEvent(made)).toEqual([{ key: launchKey(950), via: 'event', event_id: first }, { key: launchKey(951), via: 'event', event_id: first }])
  })

  it('i3: a cursor reset to 0 gives no second detection and no second task', async () => {
    for (const mode of ['shadow', 'live'] as const) {
      const made = bench()
      const node = nodeOf(made, mode)
      await once(node)
      admit(made, 960, 'lane-a')
      await once(node)
      made.tick()
      const counts = (): object => ({ detected: eventsOf(made.db, NODE_DETECTED).length, enqueued: enqueuedOf(made, launchKey(960)), tasks: launchRows(made, 960) })
      await once(node)
      const before = counts()

      made.db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = 0`).run()
      await once(node)
      made.tick()
      await once(node)
      expect(counts(), mode).toEqual(before)
    }
  })

  it('the launch node takes one task at a time in arrival order and starts it through the LaunchExecutor and its starter as the worker did', async () => {
    const made = bench()
    const starter = new FakeStarter()
    admit(made, 970, 'lane-a')
    admit(made, 971, 'lane-b')
    made.tick()
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: { CONSTRUCT_BUS_SLOTS_LAUNCH: '1' }, disk: roomy, isolation: sandboxed })

    await once(node)
    expect(node.slots).toBe(1)
    expect(starter.starts.map(card => card.cardId)).toEqual([970])
    expect(taskState(made.db, launchKey(970))).toMatchObject({ state: 'completed' })
    expect(taskState(made.db, launchKey(971))).toMatchObject({ state: 'queued' })
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([{ session: 's-970', worktree: '/trees/mc-970', branch: 'feat/card-970', base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap', isolation: 'full', isolationGaps: [] }])

    await once(node)
    expect(starter.starts.map(card => card.cardId)).toEqual([970, 971])
  })

  it('an admitted card whose body is not folded yet waits and counts no failure', async () => {
    const made = bench()
    const starter = new FakeStarter()
    const text = 'the body of card 975'
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: 975, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:975`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-975', text, textSha: textSha(text) }, legacy: false })
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'launch', cardId: 975, generation: 'admission-975' })
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation: sandboxed })
    expect(node.found()).toEqual([])

    await once(node)
    expect(starter.starts).toEqual([])
    expect(taskState(made.db, launchKey(975))).toMatchObject({ state: 'queued', failures: 0 })
    expect(eventsOf(made.db, TASK_FAILED)).toEqual([])
    expect(eventsOf(made.db, TASK_RELEASED)).toMatchObject([{ task_key: launchKey(975), reason: BODY_NOT_FOLDED }])

    reduce(made.db, 'pending', busProjections())
    made.clock.advance(TICK_MS)
    await once(node)
    expect(starter.starts.map(card => card.cardId)).toEqual([975])
  })

  it('a card waiting on its body does not hold its lane: a later card of that lane is offered meanwhile', () => {
    const made = bench()
    const text = 'the body of card 978'
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: 978, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:978`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-978', text, textSha: textSha(text) }, legacy: false })
    admit(made, 979, 'lane-a')
    const node = nodeOf(made)
    expect(node.found()).toEqual([launchKey(979)])

    reduce(made.db, 'pending', busProjections())
    expect(node.found()).toEqual([launchKey(978)])
  })

  it('the session input is rebuilt from card.started alone with no handoff directory', () => {
    const made = bench()
    const root = mkdtempSync(path.join(tmpdir(), 'bus-launch-input-'))
    roots.push(root)
    const prompt = 'Shift task 970\n\nthe card body'
    const starter: CardStarter = {
      start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, input: { prompt, stamp: roleStampOf('launch', factoryText) } } }),
      stop: () => {},
    }
    admit(made, 970, 'lane-a')
    made.tick()
    const ts = made.clock.now().toISOString()
    queueTask(made.db, ts, { queue: 'launch', cardId: 970, generation: 'admission-970' })
    const executor = new LaunchExecutor({ launches: LAUNCH_BUS.launches(made.db), env: process.env, cards: cardTransitions(), silentMs: SILENT_MS, starter, clock: made.clock.now, disk: roomy, isolation: sandboxed, prompts: path.join(root, 'prompts') })

    expect(executor.launch(leaseNext(made.db, pullRequests(made.db), ts, 'launch', 'worker:launch:t')!)).toMatchObject({ kind: 'started' })
    const [started] = eventsOf(made.db, CARD_STARTED) as { prompt_sha: string, prompt_path: string, input?: unknown }[]
    expect(existsSync(path.join(root, 'handoff'))).toBe(false)
    expect(started!.input).toBeUndefined()
    const rebuilt = readFileSync(started!.prompt_path, 'utf8')
    expect(rebuilt).toBe(prompt)
    expect(createHash('sha256').update(rebuilt).digest('hex')).toBe(started!.prompt_sha)
  })

  it('card.started is recorded with the prompt sha and the reason when the prompt cannot be stored', () => {
    const made = bench()
    const root = mkdtempSync(path.join(tmpdir(), 'bus-launch-input-'))
    roots.push(root)
    const blocker = path.join(root, 'a-file')
    writeFileSync(blocker, '')
    const starter: CardStarter = {
      start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, input: { prompt: 'the launch prompt', stamp: roleStampOf('launch', factoryText) } } }),
      stop: () => {},
    }
    admit(made, 970, 'lane-a')
    made.tick()
    const ts = made.clock.now().toISOString()
    queueTask(made.db, ts, { queue: 'launch', cardId: 970, generation: 'admission-970' })
    const executor = new LaunchExecutor({ launches: LAUNCH_BUS.launches(made.db), env: process.env, cards: cardTransitions(), silentMs: SILENT_MS, starter, clock: made.clock.now, disk: roomy, isolation: sandboxed, prompts: path.join(blocker, 'prompts') })

    expect(executor.launch(leaseNext(made.db, pullRequests(made.db), ts, 'launch', 'worker:launch:t')!)).toMatchObject({ kind: 'started' })
    const [started] = eventsOf(made.db, CARD_STARTED)
    expect(started).toMatchObject({ prompt_sha: createHash('sha256').update('the launch prompt').digest('hex'), prompt_unstored: expect.any(String) as unknown })
    expect(started).not.toHaveProperty('prompt_path')
  })

  it('in shadow the launch node writes node.detected and starts no session', async () => {
    const made = bench()
    const starter = new FakeStarter()
    admit(made, 975, 'lane-a')
    made.tick()
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'shadow', env: {}, disk: roomy, isolation: sandboxed })

    await once(node)
    await once(node)
    expect(starter.starts).toEqual([])
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([])
    expect(taskState(made.db, launchKey(975))).toMatchObject({ state: 'queued' })

    const detecting = bench()
    admit(detecting, 975, 'lane-a')
    const detectingStarter = new FakeStarter()
    await once(new ProbedLaunchNode({ silentMs: SILENT_MS, db: detecting.db, starter: detectingStarter, clock: detecting.clock.now, session: 'node-1', mode: 'shadow', env: {}, disk: roomy, isolation: sandboxed }))
    expect(detectingStarter.starts).toEqual([])
    expect(eventsOf(detecting.db, NODE_DETECTED)).toEqual([{ key: launchKey(975), via: 'tick', event_id: expect.any(Number) as unknown }])
  })

  it('a launched session that ends with no PR, commit or handoff gives card.stopped with a reason and the card is queued again', async () => {
    const made = bench()
    const starter = new FakeStarter()
    admit(made, 976, 'lane-a')
    made.tick()
    let alive = true
    const processes: ProcessControl = { commandLine: () => alive ? 'sh -c claude -p --session-id s-976' : null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })

    await once(node)
    expect(starter.starts).toHaveLength(1)
    made.tick()
    expect(node.stopOverdue()).toEqual([])
    expect(node.found()).toEqual([])

    alive = false
    expect(node.stopOverdue()).toEqual([976])
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: expect.stringContaining('session-end') as unknown }])

    made.tick()
    expect(launchRows(made, 976)).toBe(2)
    expect(taskState(made.db, keyOf({ queue: 'launch', cardId: 976, generation: 'session-end:card.started:launch:976:admission-976' }))).toMatchObject({ state: 'queued' })
  })

  it('the third session death of one card gives a final card.stopped naming D-104 and the card is not queued again', async () => {
    const made = bench()
    const starter = new FakeStarter()
    admit(made, 978, 'lane-a')
    made.tick()
    let alive = true
    const processes: ProcessControl = { commandLine: () => alive ? 'sh -c claude -p --session-id s-978' : null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })

    for (let death = 1; death <= SESSION_DEATH_CAP; death++) {
      alive = true
      await once(node)
      made.tick()
      alive = false
      expect(node.stopOverdue()).toEqual([978])
      made.tick()
    }

    expect(starter.starts).toHaveLength(SESSION_DEATH_CAP)
    const stops = eventsOf(made.db, CARD_STOPPED) as { detail: string }[]
    expect(stops.map(stop => stop.detail.includes('D-104'))).toEqual([false, false, true])
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 978`).get()).toEqual({ state: STOPPED_CARD })
    expect(made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'launch' AND card_id = 978 AND state = 'queued'`).get()).toEqual({ n: 0 })
    await once(node)
    expect(starter.starts).toHaveLength(SESSION_DEATH_CAP)
  })

  it('a launched session that ends with a commit is not stopped', async () => {
    const made = bench()
    const starter = new FakeStarter()
    admit(made, 977, 'lane-a')
    made.tick()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })

    await once(node)
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('in shadow stopOverdue neither stops a dead session nor signals an overdue one', async () => {
    const made = bench()
    admit(made, 979, 'lane-a')
    admit(made, 980, 'lane-b')
    made.tick()
    let alive979 = true
    const signalled: number[] = []
    const processes: ProcessControl = { commandLine: pid => pid === 979 ? (alive979 ? 'sh -c claude -p --session-id s-979' : null) : 'sh -c claude -p --session-id s-980', signalGroup: pgid => signalled.push(pgid) }
    const starter: CardStarter = { start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: card.cardId, pgid: card.cardId } }), stop: card => signalled.push(card.pgid) }
    const live = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })
    await once(live)
    await once(live)
    expect(eventsOf(made.db, CARD_STARTED)).toHaveLength(2)
    made.tick()

    alive979 = false
    made.clock.advance(LAUNCH_LIMIT_MINUTES * 60_000 + 1)
    const shadow = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-2', mode: 'shadow', env: {}, processes, disk: roomy, isolation: sandboxed })
    expect(shadow.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(signalled).toEqual([])
  })

  it('a launched session that left a Ghost row, or a result and a pull request, is not stopped', async () => {
    for (const left of ['pull-request', 'ghost-row'] as const) {
      const made = bench()
      admit(made, 981, 'lane-a')
      made.tick()
      const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
      const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: (_card, start) => left === 'pull-request' && start.cardId === 981, disk: roomy, isolation: sandboxed })
      await once(node)
      made.tick()
      if (left === 'ghost-row')
        appendEvent(made.db, { ts: made.clock.now().toISOString(), type: GHOST_ROW, actor: 'policy', cardId: 981, pr: null, head: null, dedupeKey: `${GHOST_ROW}:981`, payload: { state: 'running' }, legacy: false })
      if (left === 'pull-request')
        appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:1', cardId: 981, pr: 881, head: null, dedupeKey: `${PR_OPENED}:981:881`, payload: { pr: 881 }, legacy: false })

      expect(node.stopOverdue()).toEqual([])
      expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    }
  })

  it('a launched session that ends with a pushed commit and no pull request gives card.stopped with its reason the #1077 case, session-end 17:46Z', async () => {
    const made = bench()
    admit(made, 1077, 'lane-a')
    made.tick()
    const result = 'result: stopped at the gate — witnesses green; quality red outside the touches'
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, endedWith: start => start.cardId === 1077 ? result : null, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([1077])
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: noPullRequestDetail(1077, 's-1077', result) }])
    made.tick()
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 1077`).get()).toEqual({ state: STOPPED_CARD })
    expect(launchRows(made, 1077)).toBe(1)
  })

  it('a fault stop raises a board alarm that lets requeue through', async () => {
    const made = bench()
    admit(made, 1302, 'lane-a')
    made.tick()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([1302])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([{ task_key: launchKey(1302), reason: 'fault', detail: noPullRequestDetail(1302, 's-1302', null) }])
    made.tick()
    const refuse = (): never => {
      throw new Error('a requeue of a launch uses no tree tool')
    }
    requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'test', { kind: 'requeue', task_key: launchKey(1302) })
    const tools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: () => null, closePr: refuse, closeDropped: () => [] }
    expect(new WindowRequests(made.db, made.clock.now, tools, WINDOW_REQUEST_BUS).run()).toMatchObject([{ kind: 'done' }])
    made.tick()
    expect(taskState(made.db, launchKey(1302))).toMatchObject({ state: 'queued' })
  })

  it('a launch after requeue records card.started', async () => {
    const made = bench()
    admit(made, 1304, 'lane-a')
    made.tick()
    const starter = new FakeStarter()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()
    expect(node.stopOverdue()).toEqual([1304])
    made.tick()
    const refuse = (): never => {
      throw new Error('a requeue of a launch uses no tree tool')
    }
    requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'test', { kind: 'requeue', task_key: launchKey(1304) })
    const tools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: () => null, closePr: refuse, closeDropped: () => [] }
    expect(new WindowRequests(made.db, made.clock.now, tools, WINDOW_REQUEST_BUS).run()).toMatchObject([{ kind: 'done' }])
    made.tick()

    await once(node)

    made.tick()
    expect(made.db.prepare('SELECT state FROM cards WHERE card_id = 1304').get()).toEqual({ state: 'running' })
    expect(starter.starts.map(card => card.cardId)).toEqual([1304, 1304])
    expect(taskState(made.db, launchKey(1304))).toMatchObject({ state: 'completed' })
    expect(eventsOf(made.db, CARD_STARTED)).toHaveLength(2)
  })

  it('a requeue the bus rejects is answered as refused, not done', async () => {
    const made = bench()
    admit(made, 1303, 'lane-a')
    made.tick()
    await once(new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation: sandboxed }))
    made.tick()
    expect(taskState(made.db, launchKey(1303))).toMatchObject({ state: 'completed' })
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: BOARD_ALARM, actor: 'policy', cardId: 1303, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:by-hand-1303`, payload: { task_key: launchKey(1303), reason: 'fault', detail: 'by hand' }, legacy: false })
    const refuse = (): never => {
      throw new Error('a requeue of a launch uses no tree tool')
    }
    requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'test', { kind: 'requeue', task_key: launchKey(1303) })
    const tools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: () => null, closePr: refuse, closeDropped: () => [] }
    expect(new WindowRequests(made.db, made.clock.now, tools, WINDOW_REQUEST_BUS).run()).toMatchObject([{ kind: 'refused', detail: `${launchKey(1303)} stays completed: the bus rejected its task.requeued` }])
    made.tick()
    expect(taskState(made.db, launchKey(1303))).toMatchObject({ state: 'completed' })
  })

  async function endedWithReport(cardId: number, report: string): Promise<{ made: MergeBench, node: ProbedLaunchNode }> {
    const made = bench()
    admit(made, cardId, 'lane-a')
    made.tick()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, reportOf: start => start.cardId === cardId ? report : null, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()
    return { made, node }
  }

  it('a session that ends with question records in its shift report opens an owner wait per question', async () => {
    const asked = [questionRecord('may the card widen its touches to src/card?'), questionRecord('which lane takes the follow-up?')]
    const report = `#1225 a-card\nresult: stopped before PR\nno PR\n${asked.map(record => blockOf(JSON.stringify(record))).join('\n')}\n`
    const { made, node } = await endedWithReport(1225, report)
    const [first, second] = asked.map(record => ({ ...record, id: expect.any(String) as unknown, card: 1225, text: `card #1225 session s-1225 asks: ${record.text}` }))

    expect(node.stopOverdue()).toEqual([1225])
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toHaveLength(1)
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([
      { id: 'Q1', need: 'decision', text: 'card #1225 session s-1225 asks: may the card widen its touches to src/card?', command: cardDecisionCommand(1225), card: 1225, lift: { on: ['decision', 'amend'] }, question: first },
      { id: 'Q2', need: 'decision', text: 'card #1225 session s-1225 asks: which lane takes the follow-up?', command: cardDecisionCommand(1225), card: 1225, lift: { on: ['decision', 'amend'] }, question: second },
    ])
    made.tick()
    expect(made.db.prepare(`SELECT count(*) AS n FROM ${OWNER_WAITS} WHERE card_id = 1225 AND state = '${OPEN_WAIT}'`).get()).toEqual({ n: 2 })
  })

  it('a question with its options opens one wait that carries them', async () => {
    const options = ['widen the touches', 'split the card', 'drop the card'].map(label => ({ label, effect: 'the card goes on' }))
    const report = `#1226 a-card\nresult: stopped before PR\nno PR\n${questionBlock('which of these three?', { options })}\n\nverification: code-reading\n`
    const { made, node } = await endedWithReport(1226, report)

    expect(node.stopOverdue()).toEqual([1226])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([
      { id: 'Q1', need: 'decision', text: 'card #1226 session s-1226 asks: which of these three?', command: cardDecisionCommand(1226), card: 1226, lift: { on: ['decision', 'amend'] }, question: expect.objectContaining({ options }) as unknown },
    ])
  })

  class TreeStarter extends FakeStarter {
    constructor(private readonly tree: string) {
      super()
    }

    override start(card: QueuedCard): CardStart {
      const started = super.start(card)
      return started.kind === 'started' ? { ...started, card: { ...started.card, worktree: this.tree } } : started
    }
  }

  function admitTouching(made: MergeBench, cardId: number, touches: readonly string[], creates: readonly string[] = []): void {
    const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: ${touches.join(', ')}\n${creates.length > 0 ? `creates: ${creates.join(', ')}\n` : ''}continue: stop\nwho: shift\n\nDo it.\n`
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${textSha(text)}`, payload: { card: `#${cardId}`, lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}-${touches.length}`, text, textSha: textSha(text), bodySha: textSha(text) }, legacy: false })
  }

  async function stoppedOnAQuestion(cardId: number, question: string, paths: string[], files: readonly string[], creates: readonly string[] = []): Promise<{ made: MergeBench, node: ProbedLaunchNode, starter: TreeStarter }> {
    const made = bench()
    const tree = mkdtempSync(path.join(tmpdir(), 'launch-question-'))
    roots.push(tree)
    for (const file of files) {
      mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
      writeFileSync(path.join(tree, file), '')
    }
    admitTouching(made, cardId, ['src/a.ts'], creates)
    made.tick()
    const starter = new TreeStarter(tree)
    const report = `#${cardId} card-${cardId}\nresult: stopped before PR\nno PR\n${questionBlock(question, paths.length === 0 ? {} : { kind: 'outside-touches', paths })}\n`
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, reportOf: () => report, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()
    expect(node.stopOverdue()).toEqual([cardId])
    made.tick()
    made.tick()
    return { made, node, starter }
  }

  function answerTasksOf(made: MergeBench, cardId: number): number {
    return Number((made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'answer' AND card_id = ?`).get(cardId) as { n: number }).n)
  }

  function ownerCloses(made: MergeBench, wait: string, option = '1'): void {
    const refuse = (): never => {
      throw new Error('not this request')
    }
    const root = mkdtempSync(path.join(tmpdir(), 'bus-launch-owner-word-'))
    try {
      const channel = path.join(root, 'owner-answers')
      expect(runOwnerAnswer([wait, option, 'go on without them'], made.db, channel, made.clock.now(), () => {}, WINDOW_REQUEST_BUS)).toBe(0)
      expect(new WindowRequests(made.db, made.clock.now, { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: () => ({ code: 0, lines: ['written'] }), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS, channel).run()).toMatchObject([{ kind: 'done' }])
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  it('a question.agent no-PR stop whose widen holds only non-paths names them dropped and starts again once the owner closes its question, with no window', async () => {
    const { made, node, starter } = await stoppedOnAQuestion(1484, 'the server needs @types/express from registry.npmjs.org, served at / and answering /health', ['@types/express', 'registry.npmjs.org', '/', '/health'], [])

    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'question.agent', code: 'open-question', blocker: 'the server needs @types/express from registry.npmjs.org, served at / and answering /health', paths: [], detail: expect.stringContaining('not a repository path, dropped from the widen: @types/express, registry.npmjs.org, /, /health') as unknown, widen: [], dropped: ['@types/express', 'registry.npmjs.org', '/', '/health'], questions: [expect.objectContaining({ kind: 'outside-touches' }) as unknown] }])
    const waits = eventsOf(made.db, OWNER_WAIT_OPENED) as { id: string, need: string }[]
    expect(waits.map(wait => wait.need)).toEqual(['decision'])
    expect(answerTasksOf(made, 1484)).toBe(0)
    await once(node)
    expect(starter.starts).toHaveLength(1)

    ownerCloses(made, waits[0]!.id, '2')
    made.tick()
    made.tick()
    await once(node)

    expect(starter.starts).toHaveLength(2)
    expect(eventsOf(made.db, CARD_STARTED)).toHaveLength(2)
    expect(answerTasksOf(made, 1484)).toBe(0)
  })

  it('a launch stop with a question naming no path is question.agent and closing the question admits the card again', async () => {
    const { made, node, starter } = await stoppedOnAQuestion(1534, 'which port does the service answer on?', [], [])

    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'question.agent', code: 'open-question', blocker: 'which port does the service answer on?', paths: [], detail: expect.stringContaining('asks: which port does the service answer on?') as unknown, widen: [], questions: [expect.objectContaining({ kind: 'agent-question' }) as unknown] }])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
    const waits = eventsOf(made.db, OWNER_WAIT_OPENED) as { id: string }[]
    expect(waits).toHaveLength(1)
    await once(node)
    expect(starter.starts).toHaveLength(1)

    ownerCloses(made, waits[0]!.id)
    made.tick()
    made.tick()
    await once(node)

    expect(starter.starts).toHaveLength(2)
    expect(answerTasksOf(made, 1534)).toBe(0)
  })

  it('a question.agent no-PR stop whose widen names a real path outside touches stays stopped until an amend, and the amend starts it again', async () => {
    const { made, node, starter } = await stoppedOnAQuestion(1485, 'the fix needs src/b.ts, outside the touches', ['src/b.ts'], ['src/b.ts'])

    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'question.agent', widen: ['src/b.ts'] })])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'command', card: 1485, text: expect.stringContaining('card #1485 asks to widen its touches') as unknown })])
    await once(node)
    made.tick()
    await once(node)
    expect(starter.starts).toHaveLength(1)

    admitTouching(made, 1485, ['src/a.ts', 'src/b.ts'])
    made.tick()
    made.tick()
    await once(node)

    expect(starter.starts).toHaveLength(2)
    expect(answerTasksOf(made, 1485)).toBe(0)
  })

  it('the widen split keeps an existing path inside the tree and drops a missing one, a word, and a path that escapes the tree', () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'launch-split-'))
    roots.push(tree)
    mkdirSync(path.join(tree, 'src'), { recursive: true })
    writeFileSync(path.join(tree, 'src/b.ts'), '')
    writeFileSync(path.join(path.dirname(tree), `${path.basename(tree)}-outside.ts`), '')
    roots.push(path.join(path.dirname(tree), `${path.basename(tree)}-outside.ts`))

    expect(splitByRepository(tree, ['src/b.ts', 'src/', 'src/missing.ts', '@types/express', `../${path.basename(tree)}-outside.ts`, '/', '.'])).toEqual({
      widen: ['src/b.ts', 'src/'],
      dropped: ['src/missing.ts', '@types/express', `../${path.basename(tree)}-outside.ts`, '/', '.'],
    })
  })

  it('a question.agent no-PR stop naming a path the card creates keeps it out of the widen and out of the dropped list', async () => {
    const { made } = await stoppedOnAQuestion(1486, 'the fix writes src/new.ts and needs @types/express', ['src/new.ts', '@types/express'], [], ['src/new.ts'])

    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'question.agent', widen: [], dropped: ['@types/express'] })])
  })

  it('a session that ends with no question is a fault and opens no owner wait', async () => {
    const { made, node } = await endedWithReport(1226, '#1226 a-card\nresult: stopped before PR\nno PR\nverification: run\n')

    expect(node.stopOverdue()).toEqual([1226])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault' })])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  async function endedAtEddiesWarn(cardId: number, warned: boolean, publish: (made: MergeBench) => void): Promise<{ made: MergeBench, node: ProbedLaunchNode, published: string[] }> {
    const made = bench()
    admit(made, cardId, 'lane-a')
    made.tick()
    const published: string[] = []
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, warned: () => warned, publish: (card) => {
      published.push(card.worktree)
      publish(made)
    }, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()
    return { made, node, published }
  }

  function cardEventTypes(made: MergeBench, cardId: number): string[] {
    return (made.db.prepare(`SELECT type FROM events WHERE card_id = ? AND type IN ('${PR_OPENED}', '${CARD_SESSION_ENDED}', '${CARD_STOPPED}') ORDER BY id`).all(cardId) as { type: string }[]).map(row => row.type)
  }

  it('at the spend warning a working card commits, pushes and opens its pull request before the stop', async () => {
    const { made, node, published } = await endedAtEddiesWarn(1234, true, (bus) => {
      appendEvent(bus.db, { ts: bus.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:1', cardId: 1234, pr: 934, head: null, dedupeKey: `${PR_OPENED}:1234:934`, payload: { pr: 934 }, legacy: false })
    })

    expect(node.stopOverdue()).toEqual([])
    expect(published).toEqual(['/trees/mc-1234'])
    expect(cardEventTypes(made, 1234)).toEqual([PR_OPENED, CARD_SESSION_ENDED])
    expect(eventsOf(made.db, CARD_SESSION_ENDED)).toMatchObject([{ session: 's-1234', stopped: false }])
  })

  it('at the spend warning without a commit and a pull request the card is not done', async () => {
    const { made, node, published } = await endedAtEddiesWarn(1235, true, () => {})

    expect(node.stopOverdue()).toEqual([1235])
    expect(published).toEqual(['/trees/mc-1235'])
    expect(cardEventTypes(made, 1235)).toEqual([CARD_STOPPED])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: noPullRequestDetail(1235, 's-1235', null) }])
  })

  it('a session that ended without the spend warning is not published by the launch node', async () => {
    const { made, node, published } = await endedAtEddiesWarn(1236, false, () => {})

    expect(node.stopOverdue()).toEqual([1236])
    expect(published).toEqual([])
    expect(cardEventTypes(made, 1236)).toEqual([CARD_STOPPED])
  })

  it('a card.started from launch with a dead pid and no pull request gives card.stopped on the next tick and a card with overlapping touches becomes a launch candidate', async () => {
    const made = bench()
    const admitTouching = (cardId: number, lane: string, touches: string[]): void => {
      const text = parkingFileText({ card: `#${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${cardId}`, touches, continue: 'stop', who: 'shift', body: 'Do the card.' })
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text }, legacy: false })
    }
    admitTouching(1102, 'lane-a', ['tests/**', 'src/atlas/**', 'src/ui/lore.ts', 'CONTRIBUTING.md', '.changeset/**'])
    made.tick()
    let alive = true
    const processes: ProcessControl = { commandLine: () => alive ? 'sh -c claude -p --session-id s-1102' : null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })
    await once(node)
    admitTouching(1103, 'lane-b', ['src/ui/lore.ts', 'tests/lore.test.ts'])
    made.tick()
    expect(node.stopOverdue()).toEqual([])
    expect(node.found()).toEqual([])
    expect(launchRows(made, 1103)).toBe(0)

    alive = false
    expect(node.found()).toEqual([])
    expect(node.stopOverdue()).toEqual([1102])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: noPullRequestDetail(1102, 's-1102', null) }])
    expect(node.found()).toEqual([launchKey(1103)])
    made.tick()
    expect(taskState(made.db, launchKey(1103))).toMatchObject({ state: 'queued' })
  })

  it('two cards sharing only runs do not overlap', async () => {
    const made = bench()
    const shared = 'scripts/tests/bus/shared.test.ts'
    const admitRunning = (cardId: number, lane: string, touches: string[], body: string): void => {
      const text = parkingFileText({ card: `#${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${cardId}`, touches, continue: 'stop', who: 'shift', body })
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text }, legacy: false })
    }
    admitRunning(1104, 'lane-a', ['scripts/bus/a.ts', shared], `Do the card.\n\ncorrected: touches — (absent) → ${shared} — ${COVERING_REASON}`)
    made.tick()
    const processes: ProcessControl = { commandLine: () => 'sh -c claude -p --session-id s-1104', signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })
    await once(node)
    admitRunning(1105, 'lane-b', ['scripts/bus/b.ts', shared], `Do the card.\n\n${runsLine([shared])}`)
    expect(node.found()).toEqual([launchKey(1105)])
    made.tick()
    expect(launchRows(made, 1105)).toBe(1)
  })

  it('a live launched session writes a pulse to the bus every N minutes', async () => {
    const made = bench()
    admit(made, 982, 'lane-a')
    made.tick()
    let alive = true
    const processes: ProcessControl = { commandLine: () => alive ? 'sh -c claude -p --session-id s-982' : null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()
    const pulses = (): number => eventsOf(made.db, CARD_PULSE).length

    node.stopOverdue()
    expect(pulses()).toBe(0)
    made.clock.advance(PULSE_MINUTES * 60_000)
    node.stopOverdue()
    node.stopOverdue()
    expect(pulses()).toBe(1)
    made.clock.advance(PULSE_MINUTES * 60_000 - 1)
    node.stopOverdue()
    expect(pulses()).toBe(1)
    made.clock.advance(1)
    node.stopOverdue()
    expect(eventsOf(made.db, CARD_PULSE)).toEqual([
      { session: 's-982', pgid: 4242, since: expect.any(String) as unknown },
      { session: 's-982', pgid: 4242, since: expect.any(String) as unknown },
    ])
    made.clock.advance(PULSE_MINUTES * 60_000 - 1)
    node.stopOverdue()
    expect(pulses()).toBe(2)
    made.clock.advance(1)
    node.stopOverdue()
    expect(pulses()).toBe(3)

    alive = false
    made.clock.advance(PULSE_MINUTES * 60_000)
    node.stopOverdue()
    expect(pulses()).toBe(3)
  })

  it('a pid reused by a process that does not name the session writes no pulse', async () => {
    const made = bench()
    admit(made, 985, 'lane-a')
    made.tick()
    const processes: ProcessControl = { commandLine: () => 'sh -c claude -p --session-id someone-else', signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()

    made.clock.advance(PULSE_MINUTES * 60_000)
    node.stopOverdue()
    expect(eventsOf(made.db, CARD_PULSE)).toEqual([])
  })

  function boundarySession(made: MergeBench, cardId: number): { node: ProbedLaunchNode, starter: ContinuingStarter } {
    admit(made, cardId, 'lane-a')
    made.tick()
    const starter = new ContinuingStarter()
    const exited: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: exited, resulted: () => true, handedOff: (_card, start) => start.cardId === cardId, disk: roomy, isolation: sandboxed })
    return { node, starter }
  }

  it('a session that exits at the Eddies boundary with a handoff is relaunched from it', async () => {
    const made = bench()
    const { node, starter } = boundarySession(made, 1123)
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([])
    expect(starter.continued).toEqual([{ card: { cardId: 1123, lane: 'lane-a' }, from: { session: 's-1123', worktree: '/trees/mc-1123', branch: 'feat/card-1123', base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' } }])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, CARD_CONTINUED)).toEqual([{ session: 's-1123-c1', worktree: '/trees/mc-1123', branch: 'feat/card-1123', base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap', continuation: 1, from: 's-1123' }])
    made.tick()
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 1123`).get()).toEqual({ state: 'running' })
    expect(launchRows(made, 1123)).toBe(1)
    expect(starter.starts).toHaveLength(1)
  })

  function admitText(made: MergeBench, cardId: number, body: string, key: string): void {
    const text = parkingFileText({ card: `#${cardId} a-card [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches: ['scripts/bus/**'], continue: 'auto', who: 'shift', body })
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${key}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text, textSha: textSha(text) }, legacy: false })
    made.tick()
  }

  function amendableSession(made: MergeBench, root: string, cardId: number): { node: ProbedLaunchNode, spawned: DetachedSpawn[], live: Set<string> } {
    const spawned: DetachedSpawn[] = []
    const live = new Set<string>()
    let sessions = 0
    const bodyOf = (id: number): string | null => cardBodyText(made.db, id)
    const real = starterPortsOnFakeStore({ client: claudeClient, bodyOf, header: { text: 'Shift task {{task}}\n\n', render: renderPrompt, decided: continuedOnCardTextOnFake({ continuePrompt: CONTINUE_PROMPT, parse: parseParkingFile }, bodyOf) } })
    const ports: StarterPorts = {
      ...real,
      cut: () => `/trees/mc-${cardId}`,
      base: () => 'b'.repeat(40),
      spawnDetached: (run) => {
        spawned.push(run)
        return 5150 + spawned.length
      },
      pgidOf: pid => pid,
      identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
      kill: () => {},
      uuid: () => {
        sessions += 1
        live.add(`sess-${sessions}`)
        return `sess-${sessions}`
      },
      envOf: () => ({}),
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
    }
    const starter = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), claude: 'claude', treePr: 'tree-pr' }, ports, process.env)
    const processes: ProcessControl = { commandLine: () => live.size === 0 ? null : `sh -c claude -p --session-id ${[...live].at(-1)}`, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, handedOff: () => false, disk: roomy, isolation: sandboxed })
    return { node, spawned, live }
  }

  it('an amend of a running card writes card.waiting and the restart reads the new text', async () => {
    const made = bench()
    vi.stubEnv(BUS_DB_VARIABLE, made.busPath)
    const root = mkdtempSync(path.join(tmpdir(), 'bus-launch-intake-amend-'))
    roots.push(root)
    const repo = path.join(root, 'repo')
    mkdirSync(path.join(repo, 'docs'), { recursive: true })
    writeFileSync(path.join(repo, 'docs', 'a.md'), '')
    const lane = path.join(root, 'parking', 'lane-a')
    mkdirSync(lane, { recursive: true })
    const file = path.join(lane, '1191.md')
    const parked = (body: string): string => parkingFileText({ card: '#1191 amended-card [implement/netwatch/S/cheap/auto] · depends — · blocks —', branch: 'feat/amended-card', touches: ['docs/a.md'], continue: 'auto', who: 'shift', body })
    const admitted = (): string => {
      const ports = busIntakePorts(made.db, 's1')
      const result = runAdmit({ file, dir: repo, dryRun: false, autoConfirm: true, parkingRoot: path.join(root, 'parking'), events: ports.cardEvents, cardStates: ports.cardStates, admissions: ports.cardAdmissions }, made.clock.now)
      made.tick()
      return result.status === 'admitted' ? result.source : result.status
    }
    writeFileSync(file, parked('Do the first text.'))
    expect(admitted()).toBe('admit')
    const { node, spawned, live } = amendableSession(made, root, 1191)
    await once(node)
    made.tick()
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 1191`).get()).toEqual({ state: 'running' })
    expect(spawned.map(run => run.input)).toEqual([expect.stringContaining('Do the first text.')])

    writeFileSync(file, parked('Do the amended text.'))
    made.clock.advance(1000)
    expect(admitted()).toBe('amend')
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_WAITING)).toMatchObject([{ reason: AMENDED_AFTER_START, session: 'sess-1' }])
    expect(spawned).toHaveLength(1)

    live.clear()
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, CARD_CONTINUED)).toMatchObject([{ session: 'sess-2', from: 'sess-1', continuation: 1 }])
    expect(spawned[1]!.input).toContain(`${CARD_TEXT_HEADING}\n\n`)
    expect(spawned[1]!.input).toContain('Do the amended text.')
    expect(spawned[1]!.input).not.toContain('Do the first text.')
  })

  it('an amend after the start restarts the session with the new text', async () => {
    const made = bench()
    const root = mkdtempSync(path.join(tmpdir(), 'bus-launch-amend-'))
    roots.push(root)
    admitText(made, 1129, 'Do the first text.', 'first')
    const { node, spawned, live } = amendableSession(made, root, 1129)
    await once(node)
    made.tick()
    expect(spawned.map(run => run.input)).toEqual([expect.stringContaining('Do the first text.')])

    admitText(made, 1129, 'Do the first text.', 'same-again')
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_WAITING)).toEqual([])

    admitText(made, 1129, 'Do the amended text.', 'amend')
    expect(node.stopOverdue()).toEqual([])
    expect(node.stopOverdue()).toEqual([])
    const [waiting, ...more] = eventsOf(made.db, CARD_WAITING) as { reason: string, session: string, detail: string }[]
    expect(more).toEqual([])
    expect(waiting).toMatchObject({ reason: AMENDED_AFTER_START, session: 'sess-1', detail: expect.stringMatching(/^card #1129 was amended from body \w{12} to \w{12} after session sess-1 started on the first; the session runs to its end, then it is restarted on the amended text$/) as unknown })
    expect(spawned).toHaveLength(1)

    live.clear()
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, CARD_CONTINUED)).toMatchObject([{ session: 'sess-2', worktree: '/trees/mc-1129', from: 'sess-1', continuation: 1, ...roleStampOf('launch', factoryText) }])
    expect(spawned.map(run => run.cwd)).toEqual(['/trees/mc-1129', '/trees/mc-1129'])
    expect(spawned[1]!.input).toContain(CONTINUE_PROMPT)
    expect(spawned[1]!.input).toContain(`${CARD_TEXT_HEADING}\n\nDo the amended text.`)
    expect(spawned[1]!.input).not.toContain('Do the first text.')

    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_WAITING)).toHaveLength(1)
    made.tick()
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 1129`).get()).toEqual({ state: 'running' })
  })

  it('a fourth Eddies exit of one card stops it at the D-104 limit', async () => {
    const made = bench()
    const { node, starter } = boundarySession(made, 1124)
    await once(node)
    made.tick()

    for (let exit = 1; exit <= MAX_RESTARTS; exit++) {
      expect(node.stopOverdue()).toEqual([])
      made.tick()
    }
    expect(starter.continued.map(each => each.from.session)).toEqual(['s-1124', 's-1124-c1', 's-1124-c2'])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])

    expect(node.stopOverdue()).toEqual([1124])
    expect(node.stopOverdue()).toEqual([])
    expect(starter.continued).toHaveLength(MAX_RESTARTS)
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: `continuation-limit: card #1124 session s-1124-c3 exited at a boundary with its handoff written; ${MAX_RESTARTS} of ${MAX_RESTARTS} continuations used (D-104), the card is not continued again` }])
    made.tick()
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 1124`).get()).toEqual({ state: STOPPED_CARD })
    expect(launchRows(made, 1124)).toBe(1)
  })

  function questionTree(installed: boolean): string {
    const tree = mkdtempSync(path.join(tmpdir(), 'launch-question-tree-'))
    roots.push(tree)
    writeFileSync(path.join(tree, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ name: 'a-tree', devDependencies: { vitest: '^1.0.0' } }))
    if (installed) {
      mkdirSync(path.join(tree, 'node_modules', 'vitest'), { recursive: true })
      writeFileSync(path.join(tree, 'node_modules', 'vitest', 'package.json'), '{"name":"vitest"}')
    }
    return tree
  }

  class TreeContinuingStarter extends ContinuingStarter {
    constructor(private readonly tree: string) {
      super()
    }

    override start(card: QueuedCard): CardStart {
      const started = super.start(card)
      return started.kind === 'started' ? { ...started, card: { ...started.card, worktree: this.tree } } : started
    }
  }

  async function questionAtContextLine(made: MergeBench, cardId: number, tree: string): Promise<{ node: ProbedLaunchNode, starter: TreeContinuingStarter }> {
    admit(made, cardId, 'lane-a')
    made.tick()
    const starter = new TreeContinuingStarter(tree)
    const report = `#${cardId} a-card\nresult: stopped before PR\nno PR\n${questionBlock('the sandbox cannot reinstall node_modules; may the owner restore it?')}\n`
    const exited: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: exited, resulted: () => true, handedOff: () => false, atContextLine: () => true, reportOf: start => start.cardId === cardId ? report : null, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()
    return { node, starter }
  }

  it('a session that asks a question from a tree with no node_modules continues and opens no owner wait', async () => {
    const made = bench()
    const tree = questionTree(false)
    const { node, starter } = await questionAtContextLine(made, 1710, tree)

    expect(node.stopOverdue()).toEqual([])
    expect(starter.continued).toHaveLength(1)
    expect(starter.continued[0]!.from.worktree).toBe(tree)
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(eventsOf(made.db, CARD_CONTINUED)).toMatchObject([{ session: 's-1710-c1', worktree: tree, continuation: 1, from: 's-1710' }])
  })

  it('a session that asks a question from a tree that has its dependencies stops and opens an owner wait', async () => {
    const made = bench()
    const { node, starter } = await questionAtContextLine(made, 1711, questionTree(true))

    expect(node.stopOverdue()).toEqual([1711])
    expect(starter.continued).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toMatchObject([{ reason: 'question.agent' }])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toMatchObject([{ need: 'decision', card: 1711 }])
  })

  it('a session that asks a question from a tree with no node_modules at the continuation limit stops and opens an owner wait', async () => {
    const made = bench()
    const { node, starter } = await questionAtContextLine(made, 1712, questionTree(false))

    for (let exit = 1; exit <= MAX_RESTARTS; exit++) {
      expect(node.stopOverdue()).toEqual([])
      made.tick()
    }
    expect(starter.continued).toHaveLength(MAX_RESTARTS)
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([])

    expect(node.stopOverdue()).toEqual([1712])
    expect(starter.continued).toHaveLength(MAX_RESTARTS)
    expect(eventsOf(made.db, CARD_STOPPED)).toMatchObject([{ reason: 'question.agent' }])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toMatchObject([{ need: 'decision', card: 1712 }])
  })

  it('a session that exits with no handoff is stopped as before and not continued', async () => {
    const made = bench()
    admit(made, 1125, 'lane-a')
    made.tick()
    const starter = new ContinuingStarter()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, handedOff: () => false, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([1125])
    expect(starter.continued).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: noPullRequestDetail(1125, 's-1125', null) }])
  })

  it('a launch whose pgid names another session is stopped as gone', async () => {
    const made = bench()
    admit(made, 1126, 'lane-a')
    made.tick()
    const signalled: number[] = []
    const processes: ProcessControl = { commandLine: () => 'sh -c claude -p --session-id someone-else', signalGroup: pgid => signalled.push(pgid) }
    const starter = new FakeStarter()
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([1126])
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: expect.stringMatching(/^session-end: card #1126 session s-1126 ended/) as unknown }])
    expect(starter.stops).toEqual([])
    expect(signalled).toEqual([])
  })

  function silentSession(made: MergeBench, cardId: number): { node: ProbedLaunchNode, starter: FakeStarter } {
    admit(made, cardId, 'lane-a')
    made.tick()
    let alive = true
    const starter = new FakeStarter()
    const stopping: CardStarter = { start: card => starter.start(card), stop: (card) => {
      starter.stop(card)
      alive = false
    } }
    const processes: ProcessControl = { commandLine: () => alive ? `sh -c claude -p --session-id s-${cardId}` : null, signalGroup: () => {} }
    return { node: new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: stopping, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed }), starter }
  }

  function beat(made: MergeBench, cardId: number): void {
    recordHeartbeatOn(HEARTBEAT_BUS, made.db, made.clock.now().toISOString(), { card: cardId, pr: null, head: null, step: 'PostToolUse', session: `s-${cardId}`, lease: null }, measureCardSession(claudeClient, process.env))
  }

  it('a card.started with no pull request and no heartbeat for 20 minutes is warned once and keeps running', async () => {
    const made = bench()
    const { node, starter } = silentSession(made, 983)
    await once(node)
    made.tick()

    made.clock.advance((HEARTBEAT_SILENCE_MINUTES - 1) * 60_000)
    beat(made, 983)
    made.clock.advance((HEARTBEAT_SILENCE_MINUTES - 1) * 60_000)
    expect(node.stopOverdue()).toEqual([])

    made.clock.advance(2 * 60_000)
    expect(node.stopOverdue()).toEqual([])
    expect(node.stopOverdue()).toEqual([])
    expect(starter.stops).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM).filter(alarm => alarm.reason === 'no-heartbeat')).toEqual([{ task_key: expect.any(String) as unknown, reason: 'no-heartbeat', detail: expect.stringMatching(/^no-heartbeat: card #983 session s-983 has no pull request and no heartbeat for 20 minutes since .*; the session runs on and is not stopped/) as unknown }])
  })

  function drop(made: MergeBench, cardId: number): void {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_MOVED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_MOVED}:${cardId}`, payload: { lane: DROPPED_LANE }, legacy: false })
    made.tick()
  }

  it('the live session of a dropped card is stopped and its end is an event', async () => {
    const made = bench()
    const { node, starter } = silentSession(made, 986)
    await once(node)
    made.tick()
    admit(made, 987, 'lane-b')
    made.tick()
    await once(node)
    made.tick()
    expect(made.db.prepare(`SELECT count(*) AS n FROM cards WHERE card_id IN (986, 987) AND state = 'running'`).get()).toEqual({ n: 2 })

    drop(made, 986)
    drop(made, 987)
    expect(node.stopOverdue()).toEqual([986, 987])
    expect(node.stopOverdue()).toEqual([])
    expect(starter.stops.map(each => each.session)).toEqual(['s-986'])
    expect(eventsOf(made.db, CARD_SESSION_ENDED)).toEqual([
      { session: 's-986', pgid: 4242, stopped: true, detail: 'card #986 is dropped; its session s-986 was stopped at the drop' },
      { session: 's-987', pgid: 4242, stopped: false, detail: 'card #987 is dropped; its session s-987 ended on its own' },
    ])
    made.tick()
    expect(made.db.prepare(`SELECT card_id, state FROM cards WHERE card_id IN (986, 987) ORDER BY card_id`).all()).toEqual([{ card_id: 986, state: DROPPED_CARD }, { card_id: 987, state: DROPPED_CARD }])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('a launch lease with no card start expires with its reason and frees the slot', async () => {
    const made = bench()
    const starter = new FakeStarter()
    admit(made, 1251, 'lane-a')
    made.tick()
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation: sandboxed })
    leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'launch', 'worker:launch:earlier')
    await once(node)
    expect(starter.starts).toEqual([])

    made.clock.advance((LAUNCH_START_MINUTES - 1) * 60_000)
    expect(node.stopOverdue()).toEqual([])
    expect(taskState(made.db, launchKey(1251))).toMatchObject({ state: 'leased' })

    made.clock.advance(2 * 60_000)
    expect(node.stopOverdue()).toEqual([])
    expect(taskState(made.db, launchKey(1251))).toMatchObject({ state: 'queued', failures: 1 })
    expect(eventsOf(made.db, TASK_FAILED)).toMatchObject([{ task_key: launchKey(1251), reason: LAUNCH_UNSTARTED, next: 'queued' }])
    node.stopOverdue()
    expect(eventsOf(made.db, TASK_FAILED)).toHaveLength(1)

    await once(node)
    expect(starter.starts.map(card => card.cardId)).toEqual([1251])
  })

  it('a launch lease whose card started is not expired however long it is held', async () => {
    const made = bench()
    admit(made, 1252, 'lane-a')
    made.tick()
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation: sandboxed })
    leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'launch', 'worker:launch:earlier')
    startedEarlier(made, 1252)
    made.clock.advance((LAUNCH_START_MINUTES + 1) * 60_000)
    expect(node.expireUnstartedLeases()).toEqual([])
    expect(taskState(made.db, launchKey(1252))).toMatchObject({ state: 'leased' })
  })

  it('a silent session whose card has a pull request is not stopped by the heartbeat watchdog', async () => {
    const made = bench()
    const { node, starter } = silentSession(made, 984)
    await once(node)
    made.tick()
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:1', cardId: 984, pr: 9840, head: null, dedupeKey: `${PR_OPENED}:984:9840`, payload: { pr: 9840 }, legacy: false })

    made.clock.advance((HEARTBEAT_SILENCE_MINUTES + 1) * 60_000)
    expect(node.stopOverdue()).toEqual([])
    expect(starter.stops).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('a task of an old head is superseded by deriveQueues beside the launch node as before', async () => {
    const made = bench()
    const node = nodeOf(made)
    await once(node)

    made.gitHub.open({ number: 980 })
    made.tick()
    detectReview(made)
    made.gitHub.pulls.get(980)!.head = sha('b')
    made.tick()
    detectReview(made)
    await once(node)

    const rows = made.db.prepare(`SELECT head, state FROM tasks WHERE queue = 'review' AND pr = 980 ORDER BY id`).all()
    expect(rows).toEqual([{ head: sha('a'), state: 'superseded' }, { head: sha('b'), state: 'queued' }])
    expect(eventsOf(made.db, NODE_DETECTED).filter(detected => !String(detected.key).startsWith('review:'))).toEqual([])
  })
})

const LADDER_CARD = 9301
const APPROVED_BRIEF = `/implement ${LADDER_CARD} a-card\nthe approved body\n`
const EDITED_BRIEF = `/implement ${LADDER_CARD} a-card\nthe body edited after the approval\n`

interface LadderWorld {
  starter: LadderCardStarter
  spawned: DetachedSpawn[]
  handoff: string
  tree: string
  briefFile: string
}

function ladderWorld(made: MergeBench, handoffState: { brief: string, approved: string } | null): LadderWorld {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-ladder-node-'))
  roots.push(root)
  const parking = path.join(root, 'parking')
  const handoff = path.join(root, 'handoff')
  const tree = path.join(root, 'worktrees', `mc-${LADDER_CARD}`)
  mkdirSync(path.join(parking, 'lane-x'), { recursive: true })
  mkdirSync(handoff)
  writeFileSync(path.join(parking, 'lane-x', `${LADDER_CARD}.md`), parkingFileText({ card: `#${LADDER_CARD} a-card [implement/netwatch/M/ladder/auto] · depends — · blocks —`, branch: `feat/card-${LADDER_CARD}`, touches: ['scripts/bus/**'], continue: 'stop', who: 'shift', body: 'Do the card.' }))
  const briefFile = path.join(handoff, `brief-${LADDER_CARD}-a-card.md`)
  if (handoffState !== null) {
    mkdirSync(tree, { recursive: true })
    writeFileSync(briefFile, handoffState.brief)
    const sha256 = approvalSha256(canonicalImplementText(handoffState.approved)!)
    recordGhostLine(ghostJournalAt(made.busPath, BUS_CONTRACT, ghostLinesText), 'test', { event: 'approval', by: 'morse', card: LADDER_CARD, sha256 })
  }
  const spawned: DetachedSpawn[] = []
  const ports: StarterPorts = {
    client: claudeClient,
    read: cardId => cardId === LADDER_CARD ? readFileSync(path.join(parking, 'lane-x', `${cardId}.md`), 'utf8') : null,
    cut: () => {
      mkdirSync(tree, { recursive: true })
      return tree
    },
    base: () => 'b'.repeat(40),
    spawnDetached: (run) => {
      spawned.push(run)
      return 4242
    },
    pgidOf: () => 4242,
    identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
    kill: () => {},
    uuid: () => `sess-${LADDER_CARD}`,
    envOf: () => ({}),
    prompt: task => task.body,
    changedPaths: () => [],
    readReport: () => null,
    cardSessions: () => [],
    readTranscript: () => null,
    treeFile: () => null,
  }
  const steps = handoffLadderSteps(handoff, path.join(root, 'repo'), { [WORKTREE_HOME_VARIABLE]: path.join(root, 'worktrees') }, made.busPath)
  const starter = new LadderCardStarter({ launchDir: path.join(root, 'launch'), claude: 'claude', treePr: 'tree-pr', repo: path.join(root, 'repo') }, ports, steps)
  return { starter, spawned, handoff, tree, briefFile }
}

function ladderNode(made: MergeBench, world: LadderWorld, cheap: CardStarter = new FakeStarter()): ProbedLaunchNode {
  return new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: cheap, ladder: world.starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation: sandboxed })
}

function scriptOf(run: DetachedSpawn): string {
  return run.args[1]!
}

function commandWordsOf(script: string): string[] {
  return script.split(/[|;&]+/).map(segment => segment.trim().split(/\s+/)[0]!)
}

function approvedWorld(made: MergeBench): LadderWorld {
  return ladderWorld(made, { brief: APPROVED_BRIEF, approved: APPROVED_BRIEF })
}

describe('the launch node in ladder mode', () => {
  it('the ladder mode launches a Ghost on an approved brief', async () => {
    const made = bench()
    const world = approvedWorld(made)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    await once(ladderNode(made, world))

    expect(world.spawned).toHaveLength(1)
    const [run] = world.spawned
    expect(scriptOf(run!)).toContain(`'ghosts:launch' '--tasks' '${path.join(world.handoff, `tasks-${LADDER_CARD}-a-card.json`)}'`)
    expect(commandWordsOf(scriptOf(run!))).toEqual(['printf', 'pnpm'])
    expect(scriptOf(run!)).not.toContain('ghosts:hash')
    expect(run!.args.slice(2)).toEqual(['shift', '-p', '--session-id', `sess-${LADDER_CARD}`])
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([{ session: `sess-${LADDER_CARD}`, worktree: world.tree, branch: `feat/card-${LADDER_CARD}`, base: 'b'.repeat(40), pid: 4242, pgid: 4242, step: 'launch', contour: 'ladder', isolation: 'full', isolationGaps: [] }])
  })

  it('a ladder session that ends with no result gives card.stopped and the card is queued again; the sessionless launch step does not', async () => {
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    for (const [approved, step, stops] of [[false, 'brief', 1], [true, 'launch', 0]] as const) {
      const made = bench()
      const world = approved ? approvedWorld(made) : ladderWorld(made, null)
      admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
      made.tick()
      const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), ladder: world.starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => false, disk: roomy, isolation: sandboxed })
      await once(node)
      expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ step, contour: 'ladder' }])
      made.tick()

      expect(node.stopOverdue()).toEqual(stops === 1 ? [LADDER_CARD] : [])
      expect(eventsOf(made.db, CARD_STOPPED)).toHaveLength(stops)
      made.tick()
      expect(made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'launch' AND card_id = ? AND state = 'queued'`).get(LADDER_CARD)).toEqual({ n: stops })
    }
  })

  it('a ladder session that ends with a result and no pull request is not stopped: its brief step opens none', async () => {
    const made = bench()
    const world = ladderWorld(made, null)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), ladder: world.starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })
    await once(node)
    expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ step: 'brief', contour: 'ladder' }])
    made.tick()

    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('a ladder session gone with a brief and no ghost row writes card.waiting', async () => {
    const made = bench()
    const world = ladderWorld(made, null)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), ladder: world.starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, resulted: () => true, disk: roomy, isolation: sandboxed })
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([])
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_WAITING)).toEqual([{ reason: LADDER_APPROVAL, step: 'brief', session: `sess-${LADDER_CARD}`, detail: `card #${LADDER_CARD} ladder step brief of session sess-${LADDER_CARD} ended with a result and no ghost row; its next step waits for the approval of its brief` }])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('a launch with no runtime isolation is refused and writes no session', async () => {
    const unconfined: IsolationReader = () => ({ level: 'none', why: 'sandbox.enabled is not true' })
    for (const contour of ['cheap', 'ladder'] as const) {
      const made = bench()
      const world = approvedWorld(made)
      const cheap = new FakeStarter()
      const ladder = new FakeStarter()
      const card = contour === 'cheap' ? 970 : LADDER_CARD
      admit(made, card, 'lane-x', [], contour)
      made.tick()
      await once(new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: cheap, ladder, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation: unconfined }))

      expect(eventsOf(made.db, CARD_STARTED)).toEqual([])
      expect(cheap.starts).toEqual([])
      expect(ladder.starts).toEqual([])
      expect(world.spawned).toEqual([])
      expect(eventsOf(made.db, 'policy.denied')).toMatchObject([{ command: 'launch', kind: 'technical', reason: 'no_isolation' }])
      expect(taskState(made.db, launchKey(card))).toMatchObject({ state: 'queued', failures: 0 })
    }
  })

  it('the launch event names the isolation level', async () => {
    const gap = 'sandbox.allowUnsandboxedCommands is not false'
    const readings: [IsolationReader, string, string[]][] = [
      [() => ({ level: 'partial', mechanism: 'claude-code-sandbox', gaps: [gap] }), 'partial', [gap]],
      [sandboxed, 'full', []],
    ]
    for (const [isolation, level, gaps] of readings) {
      const made = bench()
      admit(made, 970, 'lane-a')
      made.tick()
      await once(new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, disk: roomy, isolation }))

      expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ isolation: level, isolationGaps: gaps }])
    }
  })

  it('with no ghosts.jsonl and no status.md in the handoff, an admitted ladder card starts its brief step', async () => {
    const made = bench()
    const world = ladderWorld(made, null)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    await once(ladderNode(made, world))

    expect(world.spawned).toHaveLength(1)
    const script = scriptOf(world.spawned[0]!)
    expect(script).toContain('claude')
    expect(script.indexOf('ghosts:hash')).toBeGreaterThan(script.indexOf('claude'))
    expect(script.indexOf('ghosts:launch')).toBeGreaterThan(script.indexOf('ghosts:hash'))
    expect(world.spawned[0]!.input).toContain('Ladder route, step 1 of 3')
    expect(readdirSync(world.handoff)).toEqual([`tasks-${LADDER_CARD}-a-card.json`])
    expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ step: 'brief', contour: 'ladder', worktree: world.tree }])
  })

  it('with no journal a card whose bus history shows the brief done starts its launch step', async () => {
    const made = bench()
    const world = approvedWorld(made)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    await once(ladderNode(made, world))

    expect(existsSync(path.join(world.handoff, 'ghosts.jsonl'))).toBe(false)
    expect(world.spawned).toHaveLength(1)
    expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ step: 'launch', contour: 'ladder' }])
  })

  it('an approval only in the legacy ghosts.jsonl does not start the launch step: the ladder step reads the bus alone', async () => {
    const made = bench()
    const world = ladderWorld(made, null)
    mkdirSync(world.tree, { recursive: true })
    writeFileSync(world.briefFile, APPROVED_BRIEF)
    const sha256 = approvalSha256(canonicalImplementText(APPROVED_BRIEF)!)
    writeFileSync(path.join(world.handoff, 'ghosts.jsonl'), `${JSON.stringify({ event: 'approval', by: 'morse', card: LADDER_CARD, sha256 })}\n`)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    await once(ladderNode(made, world))

    expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ step: 'brief', contour: 'ladder' }])
  })

  it('a ladder card with two card.fell in the bus gets no launch task and spawns nothing', async () => {
    const made = bench()
    const world = ladderWorld(made, null)
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    for (const fall of [1, 2])
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_FELL, actor: 'policy', cardId: LADDER_CARD, pr: null, head: null, dedupeKey: `${CARD_FELL}:${LADDER_CARD}:${fall}`, payload: { kind: 'fault' }, legacy: false })
    made.tick()
    await once(ladderNode(made, world))

    expect(launchRows(made, LADDER_CARD)).toBe(0)
    expect(world.spawned).toEqual([])
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([])
  })

  it('a brief edited after its approval is not launched on it', async () => {
    const made = bench()
    const world = ladderWorld(made, { brief: EDITED_BRIEF, approved: APPROVED_BRIEF })
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    await once(ladderNode(made, world))

    expect(world.spawned).toHaveLength(1)
    const script = scriptOf(world.spawned[0]!)
    expect(script).toContain('claude')
    expect(script).toContain(`'ghosts:hash' '${world.briefFile}' '--by' 'morse'`)
    expect(script.indexOf('ghosts:hash')).toBeLessThan(script.indexOf('ghosts:launch'))
    expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ step: 'brief' }])
  })

  it('an admitted ladder card is started once, by the ladder starter, never by the cheap one', async () => {
    const made = bench()
    const world = approvedWorld(made)
    const cheap = new FakeStarter()
    admit(made, LADDER_CARD, 'lane-x', [], 'ladder')
    made.tick()
    const node = ladderNode(made, world, cheap)
    await once(node)
    made.tick()
    await once(node)

    expect(cheap.starts).toEqual([])
    expect(world.spawned).toHaveLength(1)
    expect(eventsOf(made.db, CARD_STARTED)).toHaveLength(1)
  })
})

describe('the launch isolation command', () => {
  it('is the command the card session is spawned with', () => {
    expect(launchIsolationCommand('/opt/claude --settings /tmp/s.json')).toEqual(['/opt/claude', '--settings', '/tmp/s.json', '--permission-mode', 'dontAsk'])
  })
})

describe('where a launched session works', () => {
  it('a launched tree fetches and pushes over https, not ssh', () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'launch-origin-'))
    roots.push(tree)
    execFileSync('git', ['-C', tree, 'init', '-q'])
    execFileSync('git', ['-C', tree, 'remote', 'add', 'origin', 'git@github.com:o/r.git'])
    execFileSync('git', ['-C', tree, 'remote', 'add', 'upstream', 'ssh://git@github.com/o/u.git'])
    const env = { ...process.env, ...starterPortsOnFakeStore({ client: claudeClient, session: { repo: tree, env: {}, originEnv: HTTPS_ORIGIN_ENV, sizeIn: cardSizeIn, overlay: cardSessionOverlay, sessionEnv, heartbeatEnv } }).envOf(1114) }
    const url = (remote: string, ...args: string[]): string => execFileSync('git', ['-C', tree, 'remote', 'get-url', ...args, remote], { encoding: 'utf8', env }).trim()

    expect({ fetch: url('origin'), push: url('origin', '--push') }).toEqual({ fetch: 'https://github.com/o/r.git', push: 'https://github.com/o/r.git' })
    expect({ fetch: url('upstream'), push: url('upstream', '--push') }).toEqual({ fetch: 'https://github.com/o/u.git', push: 'https://github.com/o/u.git' })
  })

  it('the launch session report is written under an allowed path', () => {
    const { launchDir } = launchPlaces('/home/x', '/repo')
    expect(path.relative('/home/x/.construct/shift', launchDir)).toBe('launch')
    expect(launchDir.startsWith(path.join('/home/x', '.construct', 'bus'))).toBe(false)
  })

  it('a factory beside a repository keeps its launch reports and logs in its own home, where detach removes them', () => {
    const { launchDir } = launchPlaces('/home/x', '/repo', '/home/x/.construct/o--r/bus.db')
    expect(launchDir).toBe(path.join('/home/x', '.construct', 'o--r', 'bus', 'launch'))
  })
})

describe('what a launched session left behind', () => {
  function scratch(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'launch-result-'))
    roots.push(root)
    return root
  }

  it('a commit ahead of the base is a result, none is not, and a tree git cannot read counts as a result', () => {
    const tree = scratch()
    const git = (...args: string[]): string => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'base')
    const base = git('rev-parse', 'HEAD')
    const card: StartedCard = { session: 's', worktree: tree, branch: 'b', base, pid: 1, pgid: 1, contour: 'cheap' }

    expect(hasCommitsAhead(card)).toBe(false)
    git('commit', '-q', '--allow-empty', '-m', 'work')
    expect(hasCommitsAhead(card)).toBe(true)
    expect(hasCommitsAhead({ ...card, worktree: path.join(tree, 'gone') })).toBe(true)
  })

  it('the changed paths of a tree are its modified, untracked and both sides of a renamed path', () => {
    const tree = scratch()
    const git = (...args: string[]): string => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    mkdirSync(path.join(tree, 'scripts'))
    writeFileSync(path.join(tree, 'scripts', 'report.ts'), 'a\n')
    writeFileSync(path.join(tree, 'old.md'), 'b\n')
    git('add', '.')
    git('commit', '-q', '-m', 'base')
    expect(gitChangedPaths(tree)).toEqual([])

    writeFileSync(path.join(tree, 'scripts', 'report.ts'), 'mutant\n')
    writeFileSync(path.join(tree, 'notes.md'), 'c\n')
    git('mv', 'old.md', 'new.md')
    expect(gitChangedPaths(tree).sort()).toEqual(['new.md', 'notes.md', 'old.md', 'scripts/report.ts'])
  })

  it('a shift report written since the session started is a result, an older one is not', () => {
    const launchDir = scratch()
    const start = { cardId: 982, ts: '2026-10-19T12:00:00.000Z' }
    expect(reportWrittenSince(launchDir, start)).toBe(false)

    for (const file of ['report-982.md', 'report-982-brief.md']) {
      const report = path.join(launchDir, file)
      writeFileSync(report, 'PR #1\n')
      utimesSync(report, new Date('2026-10-19T11:00:00.000Z'), new Date('2026-10-19T11:00:00.000Z'))
      expect(reportWrittenSince(launchDir, start)).toBe(false)
      utimesSync(report, new Date('2026-10-19T12:00:01.000Z'), new Date('2026-10-19T12:00:01.000Z'))
      expect(reportWrittenSince(launchDir, start)).toBe(true)
      rmSync(report)
    }
  })

  it('a shift report written since the start that carries every handoff field is a handoff, a plain or older one is not', () => {
    const launchDir = scratch()
    const start = { cardId: 1123, ts: '2026-10-19T12:00:00.000Z' }
    const card: StartedCard = { session: 's-1123', worktree: path.join(launchDir, 'no-tree'), branch: 'feat/a-card', base: 'b'.repeat(40), pid: 1, pgid: 1, contour: 'cheap' }
    const handedOff = (since: typeof start): boolean => handoffWrittenSince(launchDir)(card, since)
    expect(handedOff(start)).toBe(false)

    const report = path.join(launchDir, 'report-1123.md')
    writeFileSync(report, '#1123 a-card\nresult: stopped before PR — quality red\nno PR\n')
    utimesSync(report, new Date('2026-10-19T12:00:01.000Z'), new Date('2026-10-19T12:00:01.000Z'))
    expect(handedOff(start)).toBe(false)
    writeFileSync(report, HANDOFF_REPORT)
    utimesSync(report, new Date('2026-10-19T11:00:00.000Z'), new Date('2026-10-19T11:00:00.000Z'))
    expect(handedOff(start)).toBe(false)
    utimesSync(report, new Date('2026-10-19T12:00:01.000Z'), new Date('2026-10-19T12:00:01.000Z'))
    expect(handedOff(start)).toBe(true)
  })

  it('a continued session is spawned in the tree it left, on its base, with the continuation prompt and no new cut', () => {
    const root = scratch()
    const cardText = parkingFileText({ card: '#1123 a-card [implement/netwatch/S/cheap/auto] · depends — · blocks —', branch: 'feat/a-card', touches: ['scripts/bus/**'], continue: 'auto', who: 'shift', body: 'Do the card.' })
    const spawned: DetachedSpawn[] = []
    const cuts: string[] = []
    const ports: StarterPorts = {
      client: claudeClient,
      read: cardId => cardId === 1123 ? cardText : null,
      cut: (task) => {
        cuts.push(task.branch)
        return '/trees/new'
      },
      base: () => 'n'.repeat(40),
      spawnDetached: (run) => {
        spawned.push(run)
        return 5151
      },
      pgidOf: () => 5151,
      identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
      kill: () => {},
      uuid: () => 'sess-next',
      envOf: () => ({}),
      prompt: task => task.body,
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
    }
    const starter = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), claude: 'claude', treePr: 'tree-pr' }, ports, process.env)
    const from: StartedCard = { session: 'sess-first', worktree: '/trees/mc-1123', branch: 'feat/a-card', base: 'b'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' }

    const begun = starter.continueFrom({ cardId: 1123, lane: 'lane-a' }, from)
    expect(begun).toMatchObject({ kind: 'started', card: { session: 'sess-next', worktree: '/trees/mc-1123', branch: 'feat/a-card', base: 'b'.repeat(40), pid: 5151, pgid: 5151 } })
    expect(cuts).toEqual([])
    expect(spawned.map(run => run.cwd)).toEqual(['/trees/mc-1123'])
    expect(spawned[0]!.input).toContain(CONTINUE_PROMPT)
    expect(spawned[0]!.input).toContain(treeReportPath('/trees/mc-1123'))
    expect(spawned[0]!.input).not.toContain('Do the card.')
  })

  it('the reason a session ended with is the result line of its shift report written since the start', () => {
    const launchDir = scratch()
    const start = { cardId: 983, ts: '2026-10-19T12:00:00.000Z' }
    const endedWith = reportResultLine(launchDir)
    expect(endedWith(start)).toBeNull()

    const report = path.join(launchDir, 'report-983.md')
    writeFileSync(report, '#983 a-card\ncontract: c\nresult: stopped before PR — quality red\nno PR\n')
    utimesSync(report, new Date('2026-10-19T11:00:00.000Z'), new Date('2026-10-19T11:00:00.000Z'))
    expect(endedWith(start)).toBeNull()
    utimesSync(report, new Date('2026-10-19T12:00:01.000Z'), new Date('2026-10-19T12:00:01.000Z'))
    expect(endedWith(start)).toBe('result: stopped before PR — quality red')
  })

  it('the report a session ended with is the shift report written since the start', () => {
    const launchDir = scratch()
    const start = { cardId: 984, ts: '2026-10-19T12:00:00.000Z' }
    const reportOf = reportSince(launchDir)
    expect(reportOf(start)).toBeNull()

    const report = path.join(launchDir, 'report-984.md')
    writeFileSync(report, '#984 a-probe\nno PR\nverification: run\nReport: /probes/r.md\n')
    utimesSync(report, new Date('2026-10-19T11:00:00.000Z'), new Date('2026-10-19T11:00:00.000Z'))
    expect(reportOf(start)).toBeNull()
    utimesSync(report, new Date('2026-10-19T12:00:01.000Z'), new Date('2026-10-19T12:00:01.000Z'))
    expect(reportOf(start)).toBe('#984 a-probe\nno PR\nverification: run\nReport: /probes/r.md\n')
  })

  it('a session reached the Eddies warning when its tree\'s Eddies journal holds a budget-warn of that session', () => {
    const worktree = scratch()
    const card: StartedCard = { session: 'sess-warned', worktree, branch: 'feat/a-card', base: 'b'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' }
    expect(eddiesWarned(card)).toBe(false)

    mkdirSync(path.join(worktree, '.construct'))
    writeFileSync(path.join(worktree, '.construct', 'eddies.jsonl'), `${JSON.stringify({ event: 'budget-warn', session_id: 'sess-other' })}\n`)
    expect(eddiesWarned(card)).toBe(false)
    writeFileSync(path.join(worktree, '.construct', 'eddies.jsonl'), `${JSON.stringify({ event: 'budget-warn', session_id: 'sess-warned' })}\n`)
    expect(eddiesWarned(card)).toBe(true)
  })
})

describe('a session that ends on the account usage limit', () => {
  const RESET_AFTER_MS = 2 * 3_600_000
  const MISSING = 'report-missing: card #1711: the shift report /trees/mc-1711/.construct/report.md: no report was written there; the session exited with code 1'

  function transcriptEndingOnTheLimit(resetsAt: number): string {
    const turn = { type: 'assistant', message: { role: 'assistant', model: 'a-model', content: [{ type: 'text', text: 'working' }] } }
    const limit = { type: 'assistant', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'You\'ve hit your weekly limit' }] }, apiError: 'usage_limit_reached', apiErrorStatus: 429, isApiErrorMessage: true, quotaLimits: { status: 'rejected', resetsAt, rateLimitType: 'seven_day' } }
    return [turn, limit, { type: 'system', subtype: 'stop_hook_summary' }, { type: 'last-prompt' }].map(record => JSON.stringify(record)).join('\n')
  }

  function limitedBench(made: MergeBench, limited: readonly number[]): { node: ProbedLaunchNode, starter: ContinuingStarter, reset: string } {
    const starter = new ContinuingStarter()
    const exited: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const reset = new Date(Math.ceil((made.clock.now().getTime() + RESET_AFTER_MS) / 1000) * 1000).toISOString()
    const machineDir = mkdtempSync(path.join(tmpdir(), 'usage-limit-machine-'))
    roots.push(machineDir)
    const node = new ProbedLaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: exited, resulted: () => false, handedOff: () => false, collected: (_card, start) => start.cardId === 1711 ? MISSING : null, usageLimitedUntil: card => limited.includes(Number(card.session.slice(2))) ? reset : null, machine: new MachineSessions(machineDir, () => false, 16), lanes: () => 4, disk: roomy, isolation: sandboxed })
    return { node, starter, reset }
  }

  it('a session that ended on the usage limit waits for its reset and is launched again without a fault', async () => {
    const made = bench()
    admit(made, 1711, 'lane-a')
    made.tick()
    const { node, starter, reset } = limitedBench(made, [1711])
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([])
    made.tick()
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
    expect(eventsOf(made.db, CARD_WAITING)).toEqual([expect.objectContaining({ reason: 'usage-limit', session: 's-1711', detail: expect.stringContaining(`resets at ${reset}`) })])

    made.clock.advance(Date.parse(reset) - made.clock.now().getTime() - 1000)
    expect(node.stopOverdue()).toEqual([])
    expect(starter.continued).toEqual([])

    made.clock.advance(2000)
    expect(node.stopOverdue()).toEqual([])
    expect(starter.continued).toEqual([expect.objectContaining({ card: { cardId: 1711, lane: 'lane-a' } })])
    expect(eventsOf(made.db, CARD_CONTINUED)).toEqual([expect.objectContaining({ session: 's-1711-c1', from: 's-1711' })])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
    made.tick()
    expect(made.db.prepare(`SELECT state FROM cards WHERE card_id = 1711`).get()).toEqual({ state: 'running' })
  })

  it('no session starts before a recorded usage-limit reset', async () => {
    const made = bench()
    admit(made, 1711, 'lane-a')
    made.tick()
    const { node, starter } = limitedBench(made, [1711])
    await once(node)
    made.tick()
    node.stopOverdue()
    made.tick()

    admit(made, 1712, 'lane-b')
    made.tick()
    await once(node)
    made.tick()
    expect(starter.starts.map(card => card.cardId)).toEqual([1711])
    expect(taskState(made.db, launchKey(1712))).toMatchObject({ state: 'queued' })

    made.clock.advance(RESET_AFTER_MS + 60_000)
    await once(node)
    made.tick()
    expect(starter.starts.map(card => card.cardId)).toEqual([1711, 1712])
  })

  it('a session that ended with no report and no usage limit stops as report-missing', async () => {
    const made = bench()
    admit(made, 1711, 'lane-a')
    made.tick()
    const { node, starter } = limitedBench(made, [])
    await once(node)
    made.tick()

    expect(node.stopOverdue()).toEqual([1711])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', code: 'report-missing', detail: MISSING }])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: 'fault', detail: MISSING })])
    expect(eventsOf(made.db, CARD_WAITING)).toEqual([])
    expect(starter.continued).toEqual([])
  })

  it('reads the reset only from a transcript whose last turn is the usage-limit record', async () => {
    const { usageLimitResetOf } = await import('../../nodes/launch/report-collect.js')
    const resetsAt = 1794063600
    expect(usageLimitResetOf(usageLimitOf(transcriptEndingOnTheLimit(resetsAt))!)).toBe('2026-11-07T15:00:00.000Z')
    expect(usageLimitResetOf(usageLimitOf(`${transcriptEndingOnTheLimit(resetsAt)}\n${JSON.stringify({ type: 'user', message: { role: 'user', content: 'go on' } })}`)!)).toBeNull()
    expect(usageLimitResetOf({ unmeasured: 'no-transcript' })).toEqual({ unmeasured: 'no-transcript' })
    expect(usageLimitOf('not json\n')).toBeNull()
  })
})

describe('the launch node picks the next card when one ends', () => {
  const ENDING = 2701
  const COLLIDING = 2702
  const COMPATIBLE = 2703
  const SECOND_COMPATIBLE = 2704
  const HOLDER = 2705
  const UNMERGED = 2799
  const LAUNCH_WORKER = 'scripts/nodes/launch/launch-worker.ts'
  const OVERLAP = 'scripts/nodes/launch/overlap.ts'
  const DERIVED = 'contract/module-files.json'
  const ending: StartedCard = { session: 'ending', worktree: '/trees/mc-2701', branch: 'feat/card-2701', base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' }

  interface Admitted { depends?: number[], priority?: string, lane?: string }

  function admitTouching(made: MergeBench, cardId: number, touches: readonly string[], { depends = [], priority, lane = 'lane-1' }: Admitted = {}): void {
    const text = `card: #${cardId} card-${cardId} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: ${touches.join(', ')}\ncontinue: auto\nwho: shift\n${priority === undefined ? '' : `priority: ${priority}\n`}\nDo it.\n`
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${textSha(text)}`, payload: { card: `#${cardId}`, lane, decision: 'auto', contour: 'cheap', depends, admission: `admission-${cardId}`, text, textSha: textSha(text), bodySha: textSha(text) }, legacy: false })
  }

  function nodeOn(made: MergeBench): LaunchNode {
    const processes: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    return new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter: new FakeStarter(), clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, atContextLine: card => card.session === 'at-the-line', disk: roomy, isolation: sandboxed, lanes: () => 4 })
  }

  function queuedBehindTheEndingCard(): MergeBench {
    const made = bench()
    admitTouching(made, ENDING, [LAUNCH_WORKER])
    admitTouching(made, COLLIDING, [LAUNCH_WORKER], { lane: 'lane-3' })
    admitTouching(made, COMPATIBLE, [OVERLAP], { lane: 'lane-2' })
    made.tick()
    return made
  }

  it('continues into the queued card that shares its module and none of its files', () => {
    expect(nodeOn(queuedBehindTheEndingCard()).nextCard(ending, ENDING)).toEqual({ kind: 'continue', cardId: COMPATIBLE })
  })

  it('exits at the context line, and when only a colliding card is queued', () => {
    const made = queuedBehindTheEndingCard()
    expect(nodeOn(made).nextCard({ ...ending, session: 'at-the-line' }, ENDING)).toEqual({ kind: 'exit', reason: 'context-line' })
    const alone = bench()
    admitTouching(alone, ENDING, [LAUNCH_WORKER])
    admitTouching(alone, COLLIDING, [LAUNCH_WORKER], { lane: 'lane-3' })
    alone.tick()
    expect(nodeOn(alone).nextCard(ending, ENDING)).toEqual({ kind: 'exit', reason: 'no-compatible-card' })
  })

  it('passes over a compatible card that a third card\'s running session holds on a file', () => {
    const made = bench()
    admitTouching(made, ENDING, [LAUNCH_WORKER])
    admitTouching(made, COMPATIBLE, [OVERLAP], { lane: 'lane-2' })
    admitTouching(made, HOLDER, [OVERLAP], { lane: 'lane-3' })
    startedEarlier(made, HOLDER)
    made.tick()
    expect(nodeOn(made).nextCard(ending, ENDING)).toEqual({ kind: 'exit', reason: 'no-compatible-card' })
  })

  it('passes over a compatible card whose depends are not merged', () => {
    const made = bench()
    admitTouching(made, ENDING, [LAUNCH_WORKER])
    admitTouching(made, COMPATIBLE, [OVERLAP], { depends: [UNMERGED], lane: 'lane-2' })
    made.tick()
    expect(nodeOn(made).nextCard(ending, ENDING)).toEqual({ kind: 'exit', reason: 'no-compatible-card' })
  })

  it('takes the compatible card that starts first, not the one admitted first', () => {
    const made = bench()
    admitTouching(made, ENDING, [LAUNCH_WORKER])
    admitTouching(made, COMPATIBLE, [OVERLAP], { lane: 'lane-2' })
    admitTouching(made, SECOND_COMPATIBLE, ['scripts/nodes/launch/shared-files.ts'], { priority: 'p1', lane: 'lane-3' })
    made.tick()
    expect(nodeOn(made).nextCard(ending, ENDING)).toEqual({ kind: 'continue', cardId: SECOND_COMPATIBLE })
  })

  it('does not count a derived path both cards name as a file collision', () => {
    const made = bench()
    admitTouching(made, ENDING, [LAUNCH_WORKER, DERIVED])
    admitTouching(made, COMPATIBLE, [OVERLAP, DERIVED], { lane: 'lane-2' })
    made.tick()
    expect(nodeOn(made).nextCard(ending, ENDING)).toEqual({ kind: 'continue', cardId: COMPATIBLE })
  })

  interface Spawned { cwd: string, args: string[], exit: ChildExit }

  function treeOf(cardId: number): string {
    return `/trees/mc-${cardId}`
  }

  function takingRig(carries = true): { starter: ShiftCardStarter, spawned: Spawned[], carried: string[][] } {
    const spawned: Spawned[] = []
    const carried: string[][] = []
    let uuids = 0
    const ports: StarterPorts = {
      client: claudeClient,
      read: cardId => parkingFileText({ card: `#${cardId} card-${cardId} [implement/launch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${cardId}`, touches: [OVERLAP], continue: 'auto', who: 'shift', body: `Do card ${cardId}.` }),
      cut: task => treeOf(task.card.id),
      base: () => 'b'.repeat(40),
      spawnDetached: (run) => {
        spawned.push({ cwd: run.cwd, args: run.args, exit: run.ended ?? (() => {}) })
        return 4000 + spawned.length
      },
      pgidOf: pid => pid,
      identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
      kill: () => {},
      uuid: () => `fresh-${++uuids}`,
      envOf: () => ({}),
      prompt: task => task.body,
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
      freshen: () => ({ kind: 'kept', why: 'the fake tree is not a git tree' }),
      carry: (session, from, to) => {
        carried.push([session, from, to])
        return carries
      },
    }
    return { starter: new ShiftCardStarter({ launchDir: '/launch', claude: 'claude', treePr: 'tree-pr' }, ports, process.env), spawned, carried }
  }

  function startedOf(start: CardStart): StartedCard {
    if (start.kind !== 'started')
      throw new Error(`refused: ${start.denial.detail}`)
    return { ...start.card, contour: 'cheap' }
  }

  function resumes(spawn: Spawned, session: string): boolean {
    const at = spawn.args.indexOf('--resume')
    return at !== -1 && spawn.args[at + 1] === session
  }

  const continueInto = (cardId: number): NextCardDecision => ({ kind: 'continue', cardId })

  it('the starter cuts the next card\'s tree, carries the transcript there and resumes the ended session in it', () => {
    const { starter, spawned, carried } = takingRig()
    const ended = startedOf(starter.start({ cardId: ENDING, lane: null }))
    const taken = startedOf(starter.takeInto({ cardId: COMPATIBLE, lane: null }, ended))
    expect(carried).toEqual([[ended.session, treeOf(ENDING), treeOf(COMPATIBLE)]])
    expect(taken).toMatchObject({ session: ended.session, worktree: treeOf(COMPATIBLE), branch: `feat/card-${COMPATIBLE}` })
    expect(spawned[1]!.cwd).toBe(treeOf(COMPATIBLE))
    expect(resumes(spawned[1]!, ended.session)).toBe(true)
    expect(spawned[1]!.args.join(' ')).toContain(`Do card ${COMPATIBLE}.`)
  })

  it('a transcript that cannot be carried starts the next card fresh in its own tree', () => {
    const { starter, spawned } = takingRig(false)
    const ended = startedOf(starter.start({ cardId: ENDING, lane: null }))
    const taken = startedOf(starter.takeInto({ cardId: COMPATIBLE, lane: null }, ended))
    expect(taken.session).not.toBe(ended.session)
    expect(taken.worktree).toBe(treeOf(COMPATIBLE))
    expect(spawned[1]!.args).toContain('--session-id')
    expect(spawned[1]!.args).not.toContain('--resume')
  })

  it('a session that ended with its pull request resumes into the card the node picks, and a colliding card starts fresh', () => {
    const node = nodeOn(queuedBehindTheEndingCard())
    const { starter, spawned } = takingRig()
    const taking = new SessionTaking(starter, (endingCard, endingCardId) => node.nextCard(endingCard, endingCardId), Date.now)
    const first = startedOf(taking.start({ cardId: ENDING, lane: null }))
    spawned[0]!.exit(0, null)
    expect(startedOf(taking.start({ cardId: COLLIDING, lane: null })).session).not.toBe(first.session)
    const taken = startedOf(taking.start({ cardId: COMPATIBLE, lane: null }))
    expect(taken).toMatchObject({ session: first.session, worktree: treeOf(COMPATIBLE) })
    expect(resumes(spawned[2]!, first.session)).toBe(true)
  })

  it('one session does two compatible cards in turn, each in its own tree, until the decision says exit', () => {
    const { starter, spawned } = takingRig()
    const asked: number[] = []
    const taking = new SessionTaking(starter, (_ending, endingCardId) => {
      asked.push(endingCardId)
      return endingCardId === ENDING ? continueInto(COMPATIBLE) : endingCardId === COMPATIBLE ? continueInto(SECOND_COMPATIBLE) : { kind: 'exit', reason: 'context-line' }
    }, Date.now)
    const first = startedOf(taking.start({ cardId: ENDING, lane: null }))
    spawned[0]!.exit(0, null)
    const second = startedOf(taking.start({ cardId: COMPATIBLE, lane: null }))
    spawned[1]!.exit(0, null)
    const third = startedOf(taking.start({ cardId: SECOND_COMPATIBLE, lane: null }))
    spawned[2]!.exit(0, null)
    const fourth = startedOf(taking.start({ cardId: HOLDER, lane: null }))
    expect([second.session, third.session]).toEqual([first.session, first.session])
    expect([second.worktree, third.worktree]).toEqual([treeOf(COMPATIBLE), treeOf(SECOND_COMPATIBLE)])
    expect(fourth.session).not.toBe(first.session)
    expect(asked).toEqual([ENDING, COMPATIBLE, SECOND_COMPATIBLE])
  })

  it('a freed session is taken once: the next card the decision names starts fresh', () => {
    const { starter, spawned } = takingRig()
    const taking = new SessionTaking(starter, () => continueInto(COMPATIBLE), Date.now)
    const first = startedOf(taking.start({ cardId: ENDING, lane: null }))
    spawned[0]!.exit(0, null)
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).toBe(first.session)
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).not.toBe(first.session)
  })

  it('a session that failed, a session past its window and a held-tree relaunch are never taken', () => {
    const now = { at: 0 }
    const { starter, spawned } = takingRig()
    const taking = new SessionTaking(starter, () => continueInto(COMPATIBLE), () => now.at)
    const failed = startedOf(taking.start({ cardId: ENDING, lane: null }))
    spawned[0]!.exit(1, null)
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).not.toBe(failed.session)
    const clean = startedOf(taking.start({ cardId: HOLDER, lane: null }))
    spawned[2]!.exit(0, null)
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null, continueIn: { worktree: treeOf(COMPATIBLE), base: null } })).session).not.toBe(clean.session)
    now.at = FREED_SESSION_MS + 1
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).not.toBe(clean.session)
  })

  it('a session is still taken on the last moment of its window, and its exit still reaches the node that started it', () => {
    const now = { at: 0 }
    const { starter, spawned } = takingRig()
    const exits: (number | null)[] = []
    const taking = new SessionTaking(starter, () => continueInto(COMPATIBLE), () => now.at)
    const first = startedOf(taking.start({ cardId: ENDING, lane: null }, exit => exits.push(exit)))
    spawned[0]!.exit(0, null)
    expect(exits).toEqual([0])
    now.at = FREED_SESSION_MS
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).toBe(first.session)
  })

  it('a continuation of the same card goes through the wrapped starter and frees its session too', () => {
    const { starter, spawned } = takingRig()
    const taking = new SessionTaking(starter, (_ending, endingCardId) => endingCardId === ENDING ? continueInto(COMPATIBLE) : null, Date.now)
    const continued = startedOf(taking.continueFrom({ cardId: ENDING, lane: null }, { ...ending, worktree: treeOf(ENDING) }))
    expect(spawned[0]!.cwd).toBe(treeOf(ENDING))
    spawned[0]!.exit(0, null)
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).toBe(continued.session)
  })
  const UNRELATED_MODULE = 'src/cli.ts'

  function prOpened(made: MergeBench, cardId: number): void {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:1', cardId, pr: cardId + 6000, head: null, dedupeKey: `${PR_OPENED}:${cardId}:${cardId + 6000}`, payload: { pr: cardId + 6000 }, legacy: false })
  }

  function startedOn(made: MergeBench, cardId: number): Record<string, unknown> {
    const row = made.db.prepare('SELECT payload FROM events WHERE type = ? AND card_id = ? ORDER BY id LIMIT 1').get(CARD_STARTED, cardId) as { payload: string }
    return JSON.parse(row.payload) as Record<string, unknown>
  }

  function publishesItsTree(spawn: Spawned, cardId: number): boolean {
    return spawn.args[1]!.includes(`tree-pr ${cardId} ${shellWord(treeOf(cardId))}`)
  }

  async function realNodeTaking(atContextLine: (card: StartedCard) => boolean = () => false): Promise<{ made: MergeBench, node: LaunchNodeOnFakeStore, spawned: Spawned[] }> {
    const made = bench()
    admitTouching(made, ENDING, [LAUNCH_WORKER])
    made.tick()
    const { starter: shift, spawned } = takingRig()
    const gone: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const busDir = mkdtempSync(path.join(tmpdir(), 'taking-bus-'))
    roots.push(busDir)
    const run = shiftLaunchRun(shift, { busPath: path.join(busDir, 'bus.db'), session: 'node-1', pause: async () => {}, isolation: sandboxed, launchDir: path.join(busDir, 'launch') })
    const worker = launchNodeBuilder(run, { silentMs: SILENT_MS, clock: made.clock.now, env: {}, processes: gone, resulted: () => true, handedOff: () => false, atContextLine, disk: roomy, lanes: () => 4, thermal: fixedThermal('nominal') })
    const node = worker.build(made.db, 'live')
    expect(worker.built()).toBe(node)
    await once(node)
    made.tick()
    spawned[0]!.exit(0, null)
    prOpened(made, ENDING)
    admitTouching(made, COMPATIBLE, [OVERLAP])
    made.tick()
    await once(node)
    made.tick()
    return { made, node, spawned }
  }

  it('a real launch node: one session does two compatible cards, each in its own tree, branch and pull request, and a card in an unrelated module starts fresh', async () => {
    const { made, node, spawned } = await realNodeTaking()
    const first = startedOn(made, ENDING)
    expect(startedOn(made, COMPATIBLE)).toMatchObject({ session: first.session, worktree: treeOf(COMPATIBLE), branch: `feat/card-${COMPATIBLE}` })
    expect(first).toMatchObject({ worktree: treeOf(ENDING), branch: `feat/card-${ENDING}` })
    expect(spawned.map(each => each.cwd)).toEqual([treeOf(ENDING), treeOf(COMPATIBLE)])
    expect(resumes(spawned[1]!, String(first.session))).toBe(true)
    expect([publishesItsTree(spawned[0]!, ENDING), publishesItsTree(spawned[1]!, COMPATIBLE)]).toEqual([true, true])
    spawned[1]!.exit(0, null)
    prOpened(made, COMPATIBLE)
    admitTouching(made, HOLDER, [UNRELATED_MODULE])
    made.tick()
    expect(node.nextCard({ ...ending, session: String(first.session), worktree: treeOf(COMPATIBLE) }, COMPATIBLE)).toEqual({ kind: 'exit', reason: 'no-compatible-card' })
    await once(node)
    made.tick()
    expect(startedOn(made, HOLDER)).toMatchObject({ worktree: treeOf(HOLDER), branch: `feat/card-${HOLDER}` })
    expect(startedOn(made, HOLDER).session).not.toBe(first.session)
    expect(spawned[2]!.args).not.toContain('--resume')
    expect(publishesItsTree(spawned[2]!, HOLDER)).toBe(true)
  })

  it('a real launch node: a session at its context line is not taken, and the next card starts fresh in its own tree', async () => {
    const { made, spawned } = await realNodeTaking(card => card.session === 'fresh-1')
    expect(startedOn(made, COMPATIBLE)).toMatchObject({ worktree: treeOf(COMPATIBLE), session: 'fresh-2' })
    expect(spawned[1]!.args).not.toContain('--resume')
  })

  it('the launch run the worker builds wraps the starter for taking, for a fresh start and for a continuation alike', () => {
    const { starter: shift, spawned } = takingRig()
    const run = shiftLaunchRun(shift, { busPath: '', session: 'node-1', pause: async () => {}, isolation: sandboxed, launchDir: '/launch' })
    expect(run).toMatchObject({ starter: shift, continuer: shift, taking: shift })
    const { starter, continuer } = takingParts(run, (_ending, endingCardId) => endingCardId === ENDING ? continueInto(COMPATIBLE) : null)
    const continued = startedOf(continuer!.continueFrom({ cardId: ENDING, lane: null }, { ...ending, worktree: treeOf(ENDING) }))
    spawned[0]!.exit(0, null)
    expect(startedOf(starter.start({ cardId: COMPATIBLE, lane: null })).session).toBe(continued.session)
    const untaken = takingParts({ starter: shift, continuer: shift }, () => continueInto(COMPATIBLE))
    expect(untaken).toEqual({ starter: shift, continuer: shift })
  })

  it('the real starter ports carry the ended session\'s transcript into the next card\'s tree', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'carry-ports-'))
    roots.push(home)
    const env = { CLAUDE_CONFIG_DIR: home }
    const session = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
    const source = transcriptFile(home, treeOf(ENDING), session)!
    mkdirSync(path.dirname(source), { recursive: true })
    writeFileSync(source, 'the ended conversation\n')
    const ports = starterPortsOnFakeStore({ client: claudeClient, carry: (ended, from, to) => carryTranscript(env, ended, from, to) })
    expect(ports.carry!(session, treeOf(ENDING), treeOf(COMPATIBLE))).toBe(true)
    expect(readFileSync(transcriptFile(home, treeOf(COMPATIBLE), session)!, 'utf8')).toBe('the ended conversation\n')
  })

  it('of two freed sessions that both fit the next card, the most recently freed one is taken', () => {
    const { starter, spawned } = takingRig()
    const taking = new SessionTaking(starter, () => continueInto(COMPATIBLE), Date.now)
    startedOf(taking.start({ cardId: ENDING, lane: null }))
    const later = startedOf(taking.start({ cardId: HOLDER, lane: null }))
    spawned[0]!.exit(0, null)
    spawned[1]!.exit(0, null)
    expect(startedOf(taking.start({ cardId: COMPATIBLE, lane: null })).session).toBe(later.session)
  })
})
