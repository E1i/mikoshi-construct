import type { CheckTest } from '../../cli/check-catalog.js'
import type { MergePartition, MergeRules } from '../../nodes/merge/merge-candidates.js'
import type { MergeNodeParts } from '../../nodes/merge/merge-worker.js'
import type { SettingReading, VersionSmokeSetting } from '../../nodes/merge/version-smoke.js'
import type { GitHub } from '../../ports/github.js'
import type { DetectionMode, DetectionScope } from './bus-fake.js'
import type { FakePull } from './github-fake.js'
import type { MergeBench } from './merge-bench.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { RERUN_VARIABLE, writeCatalog } from '../../cli/check-catalog.js'
import { DROPPED_LANE } from '../../core/card-automaton.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CLOSED, CARD_HELD, CARD_MOVED, CARD_STARTED, COMMAND_EXECUTED, MERGE_DONE, NODE_DETECTED, NODE_EQUIVALENCE, OWNER_WAIT_OPENED, POLICY_ALLOWED, POLICY_DENIED, PR_GROUPS, PR_OBSERVED, REVIEW_RECORDED, TASK_ENQUEUED, TASK_LEASED, WITNESS_RECORDED } from '../../core/events.js'
import { MACHINE_SMOKE_FILE } from '../../core/machine-sessions.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { mergeCandidates, mergeSkips, NO_FAST_LANE, raiseReadyUnmerged, READY_UNMERGED_AFTER_MS } from '../../nodes/merge/merge-candidates.js'
import { FAST_LANE_STATUS, MERGE_QUEUE, MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { mergeScopeOf } from '../../nodes/merge/merge-worker.js'
import { CONSUMER_SMOKE_CONTEXT, REPOSITORY_OF_THE_CHECKOUT, RUNNING_DESCRIPTION, smokeSettingOf, STALE_PENDING_MS, statusesPath, VERSION_SMOKE_DUTY, VersionHeadWatch, VersionSmoke, versionSmokeAlarms, versionSmokeOnTheMachine } from '../../nodes/merge/version-smoke.js'
import { MERGE_NODE, UPDATE_NODE } from '../../nodes/node-rows.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { UpdateExecutor } from '../../nodes/update/update-executor.js'
import { updateScopeOf, updateStepLine } from '../../nodes/update/update-worker.js'
import { recordDecision as recordDecisionWith } from '../../policy/decisions/index.js'
import { allowLiveCommand } from '../../policy/live-decision.js'
import { SECRET_SCAN_CHECK } from '../../ports/gh.js'
import { REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'
import { prBodySha } from '../../ports/identifier-shapes.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { fastLaneOnTheBus, STARTER_ACTOR } from '../../window/window-prs.js'
import { busOnFakeStore, keyOf, MergeNodeOnFakeStore, NODE_CURSORS, nodeSupplyOnFakeStore, UpdateNodeOnFakeStore } from './bus-fake.js'
import { cardBody, MAIN_1, MAIN_2, REPO, sha } from './github-fake.js'
import { benchOverlaps, BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, liveBench, mergeBench, spendReviewRounds, taskState } from './merge-bench.js'
import { detectMerge, RULES } from './merge-detection.js'
import { UPDATE as UPDATE_READS } from './update-detection.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const { appendEvent, completeTask, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const { latest, needsUpdate: NEEDS_UPDATE } = BUS_CONTRACT
const { rowsWithAPass: mergeCandidateRows } = RULES.bus
const CARDS = cardTransitionsOnTheFake()
const VERDICT = { read: firstLiveVerdict, absent: noLiveVerdictLine }
const SUPPLY = nodeSupplyOnFakeStore(CARDS, pullRequests)
const requiredCheck = (): string => requiredCheckOf(readAttachRecord)
const MERGE_WIRING = {
  rejection: Rejection,
  supply: SUPPLY,
  verdict: VERDICT,
  declared: MERGE_NODE,
  scopeOf: mergeScopeOf,
  candidates: (db: DatabaseSync, ts: string) => mergeCandidates(db, ts, RULES),
  executor: MergeExecutor,
  bus: BUS_CONTRACT,
  cards: CARDS,
  rules: RULES,
  overlaps: benchOverlaps,
  requiredCheck,
  windowDecision: windowDecisionOfTheCard,
  versionHeads: { watch: VersionHeadWatch, duty: VERSION_SMOKE_DUTY },
}
const UPDATE = { ...UPDATE_READS, bus: { ...BUS_CONTRACT, ...UPDATE_READS.bus } }
const UPDATE_WIRING = {
  rejection: Rejection,
  supply: SUPPLY,
  declared: UPDATE_NODE,
  scopeOf: updateScopeOf,
  candidates: (db: DatabaseSync, ts: string) => updateCandidates(db, ts, UPDATE),
  executor: UpdateExecutor,
  source: UPDATE,
  verdict: VERDICT,
  lineOf: updateStepLine,
}

function recordDecision(db: DatabaseSync, decision: Parameters<typeof recordDecisionWith>[1]): void {
  recordDecisionWith(db, decision, { appendEvent })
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

class ProbedMergeNode extends MergeNodeOnFakeStore {
  found(scope?: DetectionScope): string[] {
    return this.candidates(scope).map(keyOf)
  }
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return made
}

function nodeOf(made: MergeBench, mode: DetectionMode = 'shadow', env: NodeJS.ProcessEnv = {}): ProbedMergeNode {
  const parts: MergeNodeParts = { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode, env }
  return new ProbedMergeNode(MERGE_WIRING, parts)
}

function updateNodeOf(made: MergeBench, env: NodeJS.ProcessEnv): UpdateNodeOnFakeStore {
  return new UpdateNodeOnFakeStore(UPDATE_WIRING, { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session: 'node-2', mode: 'live', env })
}

const BY_LAYERS = { [RERUN_VARIABLE]: 'by-layers' }
const MERGE_PUT = `${REPO}/pulls/970/merge`

function catalogTest(test: string, layer: string): CheckTest {
  return { test, layer, kind: 'unit', what: '', witness: '' }
}

const CATALOG = [catalogTest('scripts/tests/bus/merge-node.test.ts', 'bus-core,bus:merge'), catalogTest('tests/cli.test.ts', 'src')]

interface Moved {
  mainFiles: string[]
  mergeable?: string
  upToDateRequired?: boolean
  prFiles?: string[]
  prRenamedFrom?: Record<string, string>
  mainRenamedFrom?: Record<string, string>
  commitsBeyondTheCompare?: number
}

const PR_FILES = ['scripts/nodes/merge/merge-worker.ts', 'scripts/tests/bus/merge-node.test.ts']

const A_MATRIX_COUNT_LINE = '■ 4 □ 1 · 1'

function mainMovedUnder(made: MergeBench, moved: Moved): void {
  writeCatalog(made.db, { tests: CATALOG, mutations: [] })
  made.gitHub.upToDateRequired = moved.upToDateRequired ?? false
  made.gitHub.main = MAIN_2
  made.gitHub.mainFiles = { [MAIN_2]: moved.mainFiles }
  made.gitHub.mainRenamedFrom = moved.mainRenamedFrom ?? {}
  made.gitHub.commitsBeyondTheCompare = moved.commitsBeyondTheCompare ?? 0
  made.gitHub.open({ number: 970, review: 'success', mergeable_state: moved.mergeable ?? 'behind', files: moved.prFiles ?? PR_FILES, renamedFrom: moved.prRenamedFrom, body: `${cardBody(970)}\n\n${A_MATRIX_COUNT_LINE}` })
  made.tick()
}

async function mergeAndUpdate(made: MergeBench, env: NodeJS.ProcessEnv): Promise<string[]> {
  const merge = nodeOf(made, 'live', env)
  const update = updateNodeOf(made, env)
  for (let round = 0; round < 2; round += 1) {
    await once(merge)
    await once(update)
    made.tick()
  }
  return made.gitHub.puts.map(each => `${each.endpoint === MERGE_PUT ? 'merge' : 'update'} ${each.fields.sha ?? each.fields.expected_head_sha}`)
}

const UPDATED_THE_LEASED_HEAD = `update ${sha('a')}`
const MERGED_THE_LEASED_HEAD = `merge ${sha('a')}`
const MERGED_THE_UPDATED_HEAD = `merge ${sha('d')}`

async function once(node: MergeNodeOnFakeStore | UpdateNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function lawOf(made: MergeBench): Record<string, unknown>[] {
  return made.db.prepare(`SELECT type, payload FROM events WHERE type IN (?, ?, ?) ORDER BY id`).all(POLICY_ALLOWED, COMMAND_EXECUTED, MERGE_DONE).map(row => ({ type: row.type, ...(JSON.parse(String(row.payload)) as Record<string, unknown>) }))
}

function executorOf(made: MergeBench, parts: Partial<ConstructorParameters<typeof MergeExecutor>[0]>): MergeExecutor {
  return new MergeExecutor({ bus: BUS_CONTRACT, cards: CARDS, rules: RULES, silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, run: null, overlaps: benchOverlaps, requiredCheck, ...parts })
}

function ownerDecided(made: MergeBench, pr: number): void {
  made.gitHub.open({ number: pr, review: 'failure', mergeable_state: 'blocked', blockedBy: 'review' })
  spendReviewRounds(made, pr, sha('a'))
  recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: 120, text: `[owner] allow-merge PR #${pr} at ${sha('a')} past the round limit`, cards: [] })
  made.tick()
}

function mergeKey(pr: number, head = sha('a')): string {
  return keyOf({ queue: 'merge', cardId: pr + 100, pr, head, prBody: prBodySha(cardBody(pr)) })
}

function derivedKeys(made: MergeBench): string[] {
  return mergeCandidates(made.db, made.clock.now().toISOString(), RULES).map(keyOf)
}

function dependsOn(made: MergeBench, cardId: number, dependency: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'reducer', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [dependency] }, legacy: false })
}

function mergeDone(made: MergeBench, cardId: number, pr: number): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: MERGE_DONE, actor: 'worker:merge:worker-0', cardId, pr, head: sha('e'), dedupeKey: `${MERGE_DONE}:${pr}`, payload: { commit: sha('f'), rule: 'auto' }, legacy: false })
  return Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

function admitted(made: MergeBench, cardId: number, text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nMerge it.\n`): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${cardId}`, payload: { card: `#${cardId}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
}

function witnessedCard(made: MergeBench, cardId: number): string {
  const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nMerge it.\n\nWitnesses:\n- \`test -f done.txt\` exits 0; red on main\n`
  const cardBody = textSha(text).slice(0, 12)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${cardId}`, payload: { card: `#${cardId}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: cardBody }, legacy: false })
  return cardBody
}

function witnessGreen(made: MergeBench, cardId: number, pr: number, head: string, cardBody: string, base = MAIN_1): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: WITNESS_RECORDED, actor: 'worker:witness:witness-1', cardId, pr, head, dedupeKey: `${WITNESS_RECORDED}:${cardId}:${head}:${base}:${cardBody}`, payload: { head, base, cardBody, verdict: 'green', detail: 'every card witness red on the base and green on the head' }, legacy: false })
}

function dropped(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_MOVED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_MOVED}:${cardId}`, payload: { lane: DROPPED_LANE }, legacy: false })
}

function closedAfterAnEarlierMerge(made: MergeBench, cardId: number): void {
  mergeDone(made, cardId, 971)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_CLOSED, actor: 'worker:close:worker-0', cardId, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${cardId}`, payload: { verification: 'run' }, legacy: false })
}

const NOT_MINE: Record<string, (made: MergeBench, cardId: number) => void> = { dropped, closed: closedAfterAnEarlierMerge }

function mergeTasks(made: MergeBench, pr: number): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'merge' AND pr = ?`).get(pr) as { n: number }).n)
}

function enqueuedOf(made: MergeBench, key: string): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.task_key') = ?`).get(TASK_ENQUEUED, key) as { n: number }).n)
}

function equivalences(made: MergeBench): Record<string, unknown>[] {
  return eventsOf(made.db, NODE_EQUIVALENCE)
}

describe('mergeCandidates', () => {
  it('leaves out a pull request with a pass that is out of review rounds and has no owner decision, and deriveQueues queues none for it', () => {
    const made = bench()
    made.gitHub.open({ number: 970, head: sha('a'), review: 'success' })
    spendReviewRounds(made, 970, sha('a'))
    made.tick()

    expect(mergeCandidateRows(made.db, pullRequests(made.db), []).map(row => row.pr)).toEqual([970])
    expect(derivedKeys(made)).toEqual([])
    expect(mergeTasks(made, 970)).toBe(0)
  })
})

describe('the merge node', () => {
  it('finds what mergeCandidates finds: a green pass on a clean head, scoped by pull request and card', () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.gitHub.open({ number: 971, review: 'success' })
    made.tick()
    const node = nodeOf(made)

    expect(node.found()).toEqual([mergeKey(970), mergeKey(971)])
    expect(node.found()).toEqual(derivedKeys(made))
    expect(node.found({ pr: 971 })).toEqual([mergeKey(971)])
    expect(node.found({ cardId: 1070 })).toEqual([mergeKey(970)])
    expect(node.found({ pr: 970, cardId: 1071 })).toEqual([])
  })

  it('a red Secret scan beside a green required check is not green to the merge node', () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success', failed: [SECRET_SCAN_CHECK] })
    made.tick()
    expect(nodeOf(made).found()).toEqual([])
    expect(derivedKeys(made)).toEqual([])

    made.gitHub.open({ number: 970, review: 'success', failed: ['Dependency audit'] })
    made.tick()
    expect(nodeOf(made).found()).toEqual([])

    const ts = made.clock.now().toISOString()
    completeTask(made.db, CARDS, ts, leaseNext(made.db, pullRequests(made.db), ts, 'answer', 'worker:answer:worker-0')!, [])
    made.tick()
    expect(nodeOf(made).found()).toEqual([mergeKey(970)])
  })

  it('a Secret scan still running beside a green required check is not green to the merge node', () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success', running: [SECRET_SCAN_CHECK] })
    made.tick()
    expect(nodeOf(made).found()).toEqual([])
    expect(derivedKeys(made)).toEqual([])

    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    expect(nodeOf(made).found()).toEqual([mergeKey(970)])
  })

  it('finds no pull request past the round limit without a decision, and finds it once the owner decision names its head', () => {
    const made = bench()
    made.gitHub.open({ number: 970, head: sha('a'), review: 'failure' })
    spendReviewRounds(made, 970, sha('a'))
    made.tick()
    const node = nodeOf(made)
    expect(node.found()).toEqual([])

    recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: 120, text: `allow-merge PR #970 at ${sha('a')} past the round limit`, cards: [] })
    made.tick()
    expect(node.found()).toEqual([mergeKey(970)])
    expect(node.found()).toEqual(derivedKeys(made))
  })

  it('a merge.done of a dependency is detected by event for the dependent pull request, which no scope by that event would name', async () => {
    const made = bench()
    dependsOn(made, 826, 838)
    made.gitHub.open({ number: 726, review: 'success', body: cardBody(726, 'auto') })
    made.tick()
    const node = nodeOf(made)
    await once(node)
    expect(node.found()).toEqual([])

    const done = mergeDone(made, 838, 738)
    await once(node)
    expect(eventsOf(made.db, NODE_DETECTED).filter(each => each.via === 'event')).toEqual([{ key: mergeKey(726), via: 'event', event_id: done }])
  })

  it('in shadow mode records node.detected and node.equivalence with nothing only on one side, and queues nothing itself', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made)
    const tasks = mergeTasks(made, 970)
    const before = enqueuedOf(made, mergeKey(970))
    await once(node)

    expect(eventsOf(made.db, NODE_DETECTED)).toEqual([{ key: mergeKey(970), via: 'tick', event_id: expect.any(Number) as unknown }])
    expect(equivalences(made)).toEqual([{ same: [mergeKey(970)], only_node: [], only_derive: [], event_id: expect.any(Number) as unknown }])
    expect(enqueuedOf(made, mergeKey(970))).toBe(before)
    expect(mergeTasks(made, 970)).toBe(tasks)
  })

  it('i1: in live mode the node and deriveQueues detect one key, and there is one task row, one task.enqueued and one merge.done', async () => {
    const made = bench()
    dependsOn(made, 826, 838)
    made.gitHub.open({ number: 726, review: 'success', body: cardBody(726, 'auto') })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    mergeDone(made, 838, 738)

    await once(node)
    expect(enqueuedOf(made, mergeKey(726))).toBe(1)
    made.tick()
    await once(node)

    expect(mergeTasks(made, 726)).toBe(1)
    expect(enqueuedOf(made, mergeKey(726))).toBe(1)
    expect(eventsOf(made.db, MERGE_DONE).filter(each => each.rule === 'auto' && each.commit !== sha('f'))).toHaveLength(1)
  })

  it('the live merge node detects no head with a review in flight, and detects it on the review.recorded that ends it', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'review', cardId: 1070, pr: 970, head: sha('a') })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    expect(node.found()).toEqual([])
    expect(derivedKeys(made)).toEqual([])
    expect(mergeTasks(made, 970)).toBe(0)

    const ts = made.clock.now().toISOString()
    completeTask(made.db, CARDS, ts, leaseNext(made.db, pullRequests(made.db), ts, 'review', 'worker:review:reviewer-1')!, [])
    appendEvent(made.db, { ts, type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:in-flight`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
    const recorded = Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
    await once(node)

    expect(eventsOf(made.db, NODE_DETECTED).filter(each => each.key === mergeKey(970))).toEqual([expect.objectContaining({ key: mergeKey(970), via: 'event', event_id: recorded, outcome: 'queued' })])
    expect(mergeTasks(made, 970)).toBe(1)
  })

  it('merge skips a candidate cardContract reads as not mine', async () => {
    for (const [state, endedInTheBus] of Object.entries(NOT_MINE)) {
      const made = bench()
      admitted(made, 1070)
      made.gitHub.open({ number: 970, review: 'success' })
      made.tick()
      endedInTheBus(made, 1070)
      made.tick()
      const node = nodeOf(made, 'live')
      const asked = made.gitHub.calls.length
      await once(node)
      await once(node)

      expect(made.gitHub.calls.slice(asked), state).toEqual([])
      expect(made.gitHub.puts, state).toEqual([])
      expect(eventsOf(made.db, MERGE_DONE).filter(each => each.commit !== sha('f')), state).toEqual([])
      expect(eventsOf(made.db, POLICY_DENIED), state).toEqual([expect.objectContaining({ command: 'merge', kind: 'technical', reason: 'not_mine', detail: expect.stringContaining(`is ${state} in the bus`) })])
      expect(taskState(made.db, mergeKey(970)).state, state).toBe('withdrawn')
    }
  })

  it('merge takes a candidate whose card has no admitted body, or a body the parser refuses, as it did before the card was read', async () => {
    const bodies: Record<string, (made: MergeBench) => void> = {
      'no body': () => {},
      'a refused body': made => admitted(made, 1070, 'not a card\n'),
    }
    for (const [body, admit] of Object.entries(bodies)) {
      const made = bench()
      admit(made)
      made.gitHub.open({ number: 970, review: 'success' })
      made.tick()
      const node = nodeOf(made, 'live')
      await once(node)
      await once(node)

      expect(eventsOf(made.db, POLICY_DENIED), body).toEqual([])
      expect(eventsOf(made.db, MERGE_DONE), body).toEqual([expect.objectContaining({ rule: 'auto' })])
    }
  })

  it('a new commit after a green witness run is denied as witness until a run on the new head', async () => {
    const made = bench()
    const cardBody = witnessedCard(made, 1070)
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    witnessGreen(made, 1070, 970, sha('a'), cardBody)
    made.gitHub.open({ number: 970, review: 'success', head: sha('b') })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)

    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([expect.objectContaining({ command: 'merge', reason: 'witness' })])
    expect(eventsOf(made.db, MERGE_DONE)).toEqual([])
    expect(taskState(made.db, mergeKey(970, sha('b'))).state).toBe('withdrawn')

    witnessGreen(made, 1070, 970, sha('b'), cardBody)
    made.tick()
    await once(node)

    expect(eventsOf(made.db, MERGE_DONE)).toEqual([expect.objectContaining({ rule: 'auto' })])
    expect(made.gitHub.puts.map(each => each.fields.sha)).toEqual([sha('b')])
  })

  it('a witness green for the same head and card body under another base is denied as witness on the pull request base', async () => {
    const made = bench()
    const cardBody = witnessedCard(made, 1070)
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    witnessGreen(made, 1070, 970, sha('a'), cardBody, MAIN_2)
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)

    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([expect.objectContaining({ command: 'merge', reason: 'witness', base: MAIN_1 })])
    expect(eventsOf(made.db, MERGE_DONE)).toEqual([])
    expect(taskState(made.db, mergeKey(970)).state).toBe('withdrawn')

    witnessGreen(made, 1070, 970, sha('a'), cardBody)
    made.tick()
    await once(node)

    expect(eventsOf(made.db, MERGE_DONE)).toEqual([expect.objectContaining({ rule: 'auto', witnessBase: MAIN_1 })])
  })

  it('merge takes a candidate cardContract reads as its own', async () => {
    const made = bench()
    admitted(made, 1070)
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)

    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([])
    expect(eventsOf(made.db, MERGE_DONE)).toEqual([expect.objectContaining({ rule: 'auto' })])
    expect(made.gitHub.puts.map(each => each.endpoint)).toEqual(['repos/{owner}/{repo}/pulls/970/merge'])
  })

  it('a merge without allow-live opens an owner wait naming the decision command', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)
    await once(node)

    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ id: 'Q1', need: 'command', command: allowLiveCommand(MERGE_QUEUE) })])
    expect(allowLiveCommand(MERGE_QUEUE)).toBe('construct-answer decide "allow-live merge"')
  })

  it('a merge under an allow-live decision opens no owner wait', async () => {
    const made = bench()
    recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: 121, text: '[owner] allow-live merge', cards: [] })
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)

    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('merge.done follows a policy.allowed with the same task_key and lease_gen', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)

    const lease = { task_key: mergeKey(970), lease_gen: 1 }
    expect(lawOf(made)).toEqual([
      { type: POLICY_ALLOWED, command: 'merge', rule: 'auto', ...lease },
      { type: COMMAND_EXECUTED, command: 'merge', ok: true, status: 200, ...lease },
      { type: MERGE_DONE, commit: expect.any(String) as unknown, rule: 'auto', ...lease },
    ])
    expect(made.gitHub.puts.map(each => each.endpoint)).toEqual([MERGE_PUT])
  })

  it('a merge GitHub refuses with 409 is followed by command.executed ok false with its status', () => {
    const made = liveBench()
    benches.push(made)
    made.gitHub.open({ number: 960, review: 'success' })
    made.tick()
    made.gitHub.mergeStatus = 409
    expect(made.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { reason: 'stale_head' } })
    const lease = { task_key: mergeKey(960), lease_gen: 1 }
    expect(lawOf(made)).toEqual([
      { type: POLICY_ALLOWED, command: 'merge', rule: 'auto', ...lease },
      { type: COMMAND_EXECUTED, command: 'merge', ok: false, status: 409, ...lease },
    ])
  })

  it('a merge put that throws is followed by command.executed ok false with the error', () => {
    const made = liveBench()
    benches.push(made)
    made.gitHub.open({ number: 960, review: 'success' })
    made.tick()
    const executor = executorOf(made, { put: () => {
      throw new Error('gh api: connection reset')
    } })
    expect(executor.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { reason: 'github_error' } })
    expect(lawOf(made)).toEqual([
      { type: POLICY_ALLOWED, command: 'merge', rule: 'auto', task_key: mergeKey(960), lease_gen: 1 },
      { type: COMMAND_EXECUTED, command: 'merge', ok: false, error: 'gh api: connection reset', task_key: mergeKey(960), lease_gen: 1 },
    ])
  })

  it('the status an owner decision publishes is followed by command.executed, ok true before the merge and ok false when it throws', () => {
    const published = liveBench()
    benches.push(published)
    ownerDecided(published, 990)
    expect(published.merge(published.lease()!)).toMatchObject({ kind: 'merged', rule: 'owner_after_round_limit' })
    const lease = { task_key: mergeKey(990), lease_gen: 1 }
    expect(lawOf(published).map(({ type, command, ok }) => [type, command, ok])).toEqual([[POLICY_ALLOWED, 'merge', undefined], [COMMAND_EXECUTED, 'publish', true], [COMMAND_EXECUTED, 'merge', true], [MERGE_DONE, undefined, undefined]])

    const refused = liveBench()
    benches.push(refused)
    ownerDecided(refused, 990)
    const executor = executorOf(refused, { publish: () => {
      throw new Error('gh api: HTTP 502')
    } })
    expect(executor.merge(refused.lease()!)).toMatchObject({ kind: 'denied', denial: { reason: 'github_error' } })
    expect(lawOf(refused)).toEqual([
      { type: POLICY_ALLOWED, command: 'merge', rule: 'owner_after_round_limit', ...lease },
      { type: COMMAND_EXECUTED, command: 'publish', ok: false, error: 'gh api: HTTP 502', ...lease },
    ])
    expect(refused.gitHub.puts).toEqual([])
  })

  it('policy.allowed is written just before the first write, or before the merge.done of a pull request already merged, and not for a merge the version lock stops', () => {
    const merged = liveBench()
    benches.push(merged)
    merged.gitHub.open({ number: 972, review: 'success' })
    merged.tick()
    const lease = merged.lease()!
    merged.gitHub.close(972, true)
    expect(merged.merge(lease)).toMatchObject({ kind: 'merged' })
    expect(lawOf(merged).map(each => each.type)).toEqual([POLICY_ALLOWED, MERGE_DONE])

    const locked = liveBench()
    benches.push(locked)
    locked.gitHub.open({ number: 980, review: 'success' })
    locked.gitHub.open({ number: 981, head: sha('c'), ref: 'changeset-release/main', runs: [{ status: 'completed', conclusion: 'success' }] })
    locked.tick()
    expect(locked.merge(locked.lease()!)).toMatchObject({ kind: 'denied', denial: { reason: 'version_pr_open' } })
    expect(lawOf(locked)).toEqual([])
  })

  it('i3: a cursor reset to 0 after the merge gives no second detection, no second task and no second merge.done', async () => {
    for (const mode of ['shadow', 'live'] as const) {
      const made = bench()
      made.gitHub.open({ number: 970, review: 'success' })
      made.tick()
      detectMerge(made)
      const node = nodeOf(made, mode)
      await once(node)
      await once(node)
      made.tick()
      const before = { detected: eventsOf(made.db, NODE_DETECTED).length, enqueued: enqueuedOf(made, mergeKey(970)), done: eventsOf(made.db, MERGE_DONE).length }
      expect(before.done, mode).toBe(1)

      made.db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = 0`).run()
      await once(node)
      made.tick()
      await once(node)
      expect({ detected: eventsOf(made.db, NODE_DETECTED).length, enqueued: enqueuedOf(made, mergeKey(970)), done: eventsOf(made.db, MERGE_DONE).length }, mode).toEqual(before)
    }
  })
})

describe('the turn and the check before merge of the merge node', () => {
  const MAIN_CHANGED_A_FILE_OF_THE_PR = 'scripts/nodes/merge/merge-worker.ts'

  it('main moving with a file the pull request does not change merges the leased head with no update, whatever BUS_RERUN says', async () => {
    for (const env of [{}, BY_LAYERS]) {
      const made = bench()
      mainMovedUnder(made, { mainFiles: ['src/cli.ts'] })

      expect(await mergeAndUpdate(made, env)).toEqual([MERGED_THE_LEASED_HEAD])
      expect(eventsOf(made.db, MERGE_DONE)).toEqual([expect.objectContaining({ rule: 'auto' })])
    }
  })

  it('main changing a file of the pull request updates it onto main and does not merge the old head', async () => {
    for (const mergeable of ['behind', 'clean']) {
      const made = bench()
      mainMovedUnder(made, { mainFiles: [MAIN_CHANGED_A_FILE_OF_THE_PR], mergeable })

      expect(await mergeAndUpdate(made, {})).toEqual([UPDATED_THE_LEASED_HEAD, MERGED_THE_UPDATED_HEAD])
      expect(made.gitHub.pulls.get(970)).toEqual(expect.objectContaining({ head: sha('d'), baseSha: MAIN_2 }))
    }
  })

  it('a host that requires an up-to-date branch no longer sends a clean pull request to an update by itself', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: ['src/cli.ts'], mergeable: 'clean', upToDateRequired: true })

    expect(await mergeAndUpdate(made, {})).toEqual([MERGED_THE_LEASED_HEAD])
  })
})

describe('a denial that names a cure', () => {
  const A_FILE_OF_970 = PR_FILES[0]!

  function theUpdateKeySpent(made: MergeBench): void {
    const ts = made.clock.now().toISOString()
    queueTask(made.db, ts, { queue: 'update', cardId: 1070, pr: 970, head: sha('a') })
    completeTask(made.db, CARDS, ts, leaseNext(made.db, pullRequests(made.db), ts, 'update', 'worker:update:worker-0')!, [])
  }

  function theUpdateDueCase(made: MergeBench): void {
    mainMovedUnder(made, { mainFiles: [A_FILE_OF_970], mergeable: 'unstable' })
    made.gitHub.open({ number: 971, head: sha('b'), review: 'success', baseSha: MAIN_2, body: `${cardBody(971)}\n\n${A_MATRIX_COUNT_LINE}` })
    theUpdateKeySpent(made)
    made.tick()
  }

  async function threeRounds(made: MergeBench): Promise<string[]> {
    const merge = nodeOf(made, 'live', BY_LAYERS)
    const update = updateNodeOf(made, BY_LAYERS)
    for (let round = 0; round < 3; round += 1) {
      await once(merge)
      await once(update)
      made.tick()
    }
    return made.gitHub.puts.map(each => `${each.endpoint.replace(`${REPO}/pulls/`, '')} ${each.fields.sha ?? each.fields.expected_head_sha}`)
  }

  it('needs_update that no node performs yields the head: 970 is never merged on the stale base, at most one denial, and 971 merges', async () => {
    const made = bench()
    theUpdateDueCase(made)

    const puts = await threeRounds(made)
    expect(puts).toContain(`971/merge ${sha('b')}`)
    expect(puts.filter(each => each.startsWith('970/merge'))).toEqual([])
    expect(eventsOf(made.db, POLICY_DENIED).filter(each => each.reason === NEEDS_UPDATE).length).toBeLessThanOrEqual(1)
  })

  it('a held card is parked out of its turn: no merge task is queued for it, so no denial, and 971 merges', async () => {
    const made = bench()
    theUpdateDueCase(made)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_HELD, actor: 'owner', cardId: 1070, pr: null, head: null, dedupeKey: `${CARD_HELD}:hold`, payload: { request: 1, reason: 'the owner reads it first' }, legacy: false })
    made.tick()

    const puts = await threeRounds(made)
    expect(puts).toContain(`971/merge ${sha('b')}`)
    expect(puts.filter(each => each.startsWith('970/'))).toEqual([])
    expect(mergeTasks(made, 970)).toBe(0)
  })

  it('a merge task denied with 429 waits out the retry-after', () => {
    const made = liveBench()
    benches.push(made)
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const executor = executorOf(made, { put: () => ({ status: 429, headers: { 'retry-after': '815' }, body: { message: 'secondary rate limit' } }) })
    const started = made.clock.now().getTime()
    expect(executor.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { reason: 'github_error', detail: expect.stringContaining('retry after 815 s') } })

    made.clock.advance(started + 814_000 - made.clock.now().getTime())
    expect(made.lease()).toBeNull()
    made.clock.advance(2_000)
    expect(made.lease()).not.toBeNull()
  })
})

describe('what the order and the check before merge read of main and of the pull request', () => {
  const UPDATED_THEN_MERGED = [`update ${sha('a')}`, `merge ${sha('d')}`]
  const SOURCE_ONLY = Array.from({ length: 300 }, (_, index) => `src/file-${index}.ts`)

  it('a main step whose file list GitHub cut at 300 counts as an overlap, so the pull request is updated before it merges', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: SOURCE_ONLY })

    expect(await mergeAndUpdate(made, {})).toEqual(UPDATED_THEN_MERGED)
  })

  it('299 files of main that the pull request does not change still merge with no update', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: SOURCE_ONLY.slice(1) })

    expect(await mergeAndUpdate(made, {})).toEqual([`merge ${sha('a')}`])
  })

  it('a compare that lists fewer commits than total_commits counts as an overlap at the check before merge and updates', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: ['src/cli.ts'], commitsBeyondTheCompare: 1 })

    expect(await mergeAndUpdate(made, {})).toEqual(UPDATED_THEN_MERGED)
    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([expect.objectContaining({ reason: NEEDS_UPDATE, detail: expect.stringContaining('1 of 2 commits') })])
  })

  it('a file main renamed away from a file of the pull request counts as an overlap', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: ['src/worker.ts'], mainRenamedFrom: { 'src/worker.ts': 'scripts/nodes/merge/merge-worker.ts' } })

    expect(await mergeAndUpdate(made, {})).toEqual(UPDATED_THEN_MERGED)
  })

  it('a file the pull request renamed away from a file main changed counts as an overlap', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: ['scripts/core/db.ts'], prFiles: ['src/db.ts'], prRenamedFrom: { 'src/db.ts': 'scripts/core/db.ts' } })

    expect(await mergeAndUpdate(made, {})).toEqual(UPDATED_THEN_MERGED)
  })

  it('the same pull request without the rename merges with no update', async () => {
    const made = bench()
    mainMovedUnder(made, { mainFiles: ['scripts/core/db.ts'], prFiles: ['src/db.ts'] })

    expect(await mergeAndUpdate(made, {})).toEqual([`merge ${sha('a')}`])
  })
})

describe('the fast lane at the merge candidates', () => {
  const PR = 2617
  const CARD = PR + 100
  const OTHER_PR = PR + 1
  const LOW_RISK_DIFF = ['docs/cli.md', 'scripts/cli/board-warnings.ts', 'scripts/tests/cli/board-warnings.test.ts']
  const ONE_PR = [{ pr: PR, head: sha('f') }]

  function aGreenPrWithNoReview(files: readonly string[], starter: string, pull: Partial<FakePull> = {}): MergeBench {
    const made = mergeBench()
    benches.push(made)
    const ts = made.clock.now().toISOString()
    made.gitHub.open({ number: PR, head: sha('f'), mergeable_state: 'clean', required: 'success', files: [...files], ...pull })
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STARTED, actor: starter, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}:${starter}`, payload: { path: 'cheap' }, legacy: false })
    made.tick()
    made.tick()
    return made
  }

  function merges(made: MergeBench, fastLane = fastLaneOnTheBus(latest)): { pr: number | null | undefined, head: string | undefined }[] {
    return mergeCandidates(made.db, made.clock.now().toISOString(), { ...RULES, fastLane }).filter(task => task.cardId === CARD).map(task => ({ pr: task.pr, head: task.head }))
  }

  function turnHeldBy(made: MergeBench, turn: number): void {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_GROUPS, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${PR_GROUPS}:turn-${turn}`, payload: { groups: [{ prs: [OTHER_PR, PR], turn }], needUpdate: [] }, legacy: false })
  }

  it('a low-risk window pull request on green CI is a merge candidate with no review, and none without the fast lane', () => {
    const made = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`)

    expect(merges(made)).toEqual(ONE_PR)
    expect(merges(made, NO_FAST_LANE)).toEqual([])
  })

  it('a diff that reaches the bus core, a shift-started card, a red CI or a review that asked for changes is no fast-lane candidate', () => {
    expect(merges(aGreenPrWithNoReview([...LOW_RISK_DIFF, 'scripts/core/reducer.ts'], `${STARTER_ACTOR}window-session`))).toEqual([])
    expect(merges(aGreenPrWithNoReview(LOW_RISK_DIFF, 'worker:launch:shift-session'))).toEqual([])
    expect(merges(aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`, { required: 'failure', mergeable_state: 'blocked' }))).toEqual([])
    const asked = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`, { review: 'failure' })
    expect(RULES.prs(asked.db).find(pr => pr.pr === PR)?.verdict_on_head).toBe('changes')
    expect(merges(asked)).toEqual([])
  })

  it('a fast-lane row waits while another pull request of its group holds the merge turn, and merges once it holds the turn', () => {
    const made = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`)

    turnHeldBy(made, OTHER_PR)
    expect(merges(made)).toEqual([])
    turnHeldBy(made, PR)
    expect(merges(made)).toEqual(ONE_PR)
  })

  it('the composed rules carry the fast lane, so a low-risk window pull request is a merge candidate and no review candidate', () => {
    const made = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`)
    const ts = made.clock.now().toISOString()
    const reviewed = (rules: typeof RULES): (number | undefined)[] => reviewCandidates(made.db, ts, rules).filter(task => task.cardId === CARD).map(task => task.pr)

    expect(mergeCandidates(made.db, ts, RULES).filter(task => task.cardId === CARD).map(task => task.pr)).toEqual([PR])
    expect(reviewed(RULES)).toEqual([])
    expect(reviewed({ ...RULES, fastLane: undefined })).toEqual([PR])
    const composed = readFileSync(path.join(ROOT, 'scripts/supervisor/composition.ts'), 'utf8')
    expect(composed).toContain('return { ...rules, fastLane: fastLaneOnTheBus(latest), bus: mergeReadsUnder(rules) }')
  })

  it('a pull request whose diff reaches the bus core, or a card a shift started, stays a review candidate', () => {
    for (const made of [aGreenPrWithNoReview([...LOW_RISK_DIFF, 'scripts/core/reducer.ts'], `${STARTER_ACTOR}window-session`), aGreenPrWithNoReview(LOW_RISK_DIFF, 'worker:launch:shift-session')])
      expect(reviewCandidates(made.db, made.clock.now().toISOString(), RULES).filter(task => task.cardId === CARD).map(task => task.pr)).toEqual([PR])
  })

  it('the merge executor merges a fast-lane pull request on green CI with no review pass, and marks the review status as the fast lane', () => {
    const made = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`)
    detectMerge(made)
    const lease = made.lease()!

    expect(lease.pr).toBe(PR)
    expect(made.merge(lease)).toMatchObject({ kind: 'merged' })
    expect(made.gitHub.puts.map(each => each.endpoint)).toEqual([`${REPO}/pulls/${PR}/merge`])
    expect(made.gitHub.published).toEqual([{ commit: sha('f'), state: 'success', context: REVIEW_STATUS_CONTEXT, description: FAST_LANE_STATUS }])
  })

  it('the merge executor keeps asking for a review pass when the pull request leaves the fast lane', () => {
    const made = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`)
    detectMerge(made)
    const lease = made.lease()!
    const ordinary = executorOf(made, { rules: { ...RULES, fastLane: NO_FAST_LANE } })

    expect(ordinary.merge(lease)).toMatchObject({ kind: 'denied', denial: { kind: 'technical', reason: 'no_pass_on_head' } })
    expect(made.gitHub.puts).toEqual([])
  })
})

describe('a ready pull request names why it is not merged', () => {
  const HEAD = sha('a')

  function groupsAre(made: MergeBench, groups: { prs: number[], turn: number | null }[], needUpdate: number[] = []): void {
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_GROUPS, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${PR_GROUPS}:${JSON.stringify({ groups, needUpdate })}`, payload: { groups, needUpdate }, legacy: false })
  }

  function skipsOf(made: MergeBench, rules: MergeRules = RULES): MergePartition {
    return mergeSkips(made.db, made.clock.now().toISOString(), rules)
  }

  function reasonsOf(partition: MergePartition): Record<number, string> {
    return Object.fromEntries(partition.skips.map(skip => [skip.pr, skip.reason]))
  }

  function alarmsRaised(made: MergeBench, rules: MergeRules = RULES): { alarms: Record<string, unknown>[], logged: string[] } {
    const logged: string[] = []
    raiseReadyUnmerged(made.db, made.clock.now().toISOString(), rules, { actor: 'worker:merge:node-1', append: event => appendEvent(made.db, event as Parameters<typeof appendEvent>[1]), log: line => logged.push(line) })
    const alarms = made.db.prepare('SELECT card_id, pr, head, dedupe_key, payload FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM).map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }))
    return { alarms, logged }
  }

  function clockAt(made: MergeBench, ms: number): void {
    made.clock.advance(ms - made.clock.now().getTime())
  }

  function twoReadyWithTheTurnAt971(): { made: MergeBench, passedAt: number } {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.gitHub.open({ number: 971, review: 'success' })
    made.tick()
    groupsAre(made, [{ prs: [970, 971], turn: 971 }])
    const { ts } = made.db.prepare('SELECT ts FROM events WHERE type = ? AND pr = 970').get(REVIEW_RECORDED) as { ts: string }
    return { made, passedAt: Date.parse(ts) }
  }

  it('a ready pull request unmerged past the limit raises one ready_unmerged alarm that names why it was skipped', () => {
    const { made, passedAt } = twoReadyWithTheTurnAt971()
    clockAt(made, passedAt + READY_UNMERGED_AFTER_MS)
    expect(alarmsRaised(made).alarms).toEqual([])

    made.clock.advance(1)
    const raised = [{
      card_id: 1070,
      pr: 970,
      head: HEAD,
      dedupe_key: `${BOARD_ALARM}:ready_unmerged:970:${HEAD}:turn_held_by_#971`,
      payload: { reason: 'ready_unmerged', detail: expect.stringContaining('turn_held_by_#971') },
    }]
    expect(alarmsRaised(made)).toEqual({ alarms: raised, logged: [] })

    made.clock.advance(READY_UNMERGED_AFTER_MS)
    expect(alarmsRaised(made).alarms).toEqual(raised)

    groupsAre(made, [{ prs: [970], turn: 970 }, { prs: [971], turn: 971 }], [970])
    expect(alarmsRaised(made).alarms.map(alarm => alarm.dedupe_key)).toEqual([raised[0]!.dedupe_key, `${BOARD_ALARM}:ready_unmerged:970:${HEAD}:needs_update`])
  })

  it('every open pull request with a pass on its head is a merge candidate or a skip with a reason', () => {
    const made = bench()
    for (const number of [970, 971, 972, 973, 975])
      made.gitHub.open({ number, review: 'success' })
    made.gitHub.open({ number: 974, review: 'success', mergeable_state: 'dirty' })
    made.gitHub.open({ number: 976, head: sha('b'), review: 'success', required: 'failure' })
    made.gitHub.open({ number: 977, head: sha('c'), review: 'failure' })
    made.tick()
    recordDecision(made.db, { ts: made.clock.now().toISOString(), decisionId: 121, text: '[owner] keep the old name', cards: [1073] })
    made.tick()
    groupsAre(made, [{ prs: [970, 971], turn: 970 }, ...[972, 973, 974, 975, 976].map(pr => ({ prs: [pr], turn: pr }))], [972])
    detectMerge(made, { pr: 975 })
    expect(made.lease()?.pr).toBe(975)

    const partition = skipsOf(made)
    expect(partition.candidates.map(merge => merge.pr)).toEqual([970])
    expect(reasonsOf(partition)).toEqual({
      971: 'turn_held_by_#970',
      972: 'needs_update',
      973: 'not_reviewed_under_card_decision',
      974: 'merge_state_dirty',
      975: 'merge_task_leased',
      976: 'unexplained',
    })
    expect(partition.skips.find(skip => skip.pr === 976)?.detail).toContain('ci red')
    const ready = pullRequests(made.db).filter(pr => pr.state === 'open' && pr.verdict_on_head === 'pass').map(pr => pr.pr)
    expect([...partition.candidates, ...partition.skips].map(each => each.pr).sort()).toEqual(ready.sort())
  })

  it('a filter that names no reason leaves its pull request unexplained, not missing', () => {
    const { made } = twoReadyWithTheTurnAt971()
    const silent: MergeRules = { ...RULES, bus: { ...RULES.bus, openMerges: (db, ts, rows) => RULES.bus.openMerges(db, ts, rows.filter(row => row.pr !== 971)) } }

    expect(skipsOf(made).candidates.map(merge => merge.pr)).toEqual([971])
    expect(skipsOf(made, silent)).toMatchObject({ candidates: [], skips: [{ pr: 970, reason: 'turn_held_by_#971' }, { pr: 971, reason: 'unexplained' }] })
  })

  it('a turn nobody holds is unexplained, and a merge sent to update on the head needs an update', () => {
    const { made } = twoReadyWithTheTurnAt971()
    groupsAre(made, [{ prs: [970, 971], turn: null }])
    expect(reasonsOf(skipsOf(made))).toEqual({ 970: 'unexplained', 971: 'unexplained' })

    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: POLICY_DENIED, actor: 'worker:merge:worker-0', cardId: 1070, pr: 970, head: HEAD, dedupeKey: `${POLICY_DENIED}:970`, payload: { command: 'merge', reason: NEEDS_UPDATE }, legacy: false })
    expect(reasonsOf(skipsOf(made))).toEqual({ 970: 'needs_update', 971: 'unexplained' })
  })

  it('a pass seen only on the pull request ages from the first observation of it on the head', () => {
    const { made } = twoReadyWithTheTurnAt971()
    groupsAre(made, [{ prs: [970, 971], turn: 970 }])
    const observed = made.db.prepare(`SELECT ts FROM events WHERE type = ? AND pr = 971 AND json_extract(payload, '$.verdict_on_head') = 'pass' ORDER BY id LIMIT 1`).get(PR_OBSERVED) as { ts: string }

    clockAt(made, Date.parse(observed.ts) + READY_UNMERGED_AFTER_MS)
    expect(alarmsRaised(made).alarms).toEqual([])
    made.clock.advance(1)
    expect(alarmsRaised(made).alarms.map(alarm => alarm.pr)).toEqual([971])
  })

  it('a merge done on the head is no skip and no alarm while the pull request still reads open with a pass', () => {
    const { made } = twoReadyWithTheTurnAt971()
    groupsAre(made, [{ prs: [970, 971], turn: 970 }])
    detectMerge(made, { pr: 970 })
    made.merge(made.lease()!)
    expect(eventsOf(made.db, MERGE_DONE)).toHaveLength(1)
    expect(taskState(made.db, mergeKey(970))).toMatchObject({ state: 'completed' })
    expect(pullRequests(made.db).find(pr => pr.pr === 970)).toMatchObject({ state: 'open', verdict_on_head: 'pass' })

    made.clock.advance(2 * READY_UNMERGED_AFTER_MS)
    const partition = skipsOf(made)
    expect([...partition.candidates, ...partition.skips].map(each => each.pr)).toEqual([971])
    expect(alarmsRaised(made).alarms.map(alarm => alarm.pr)).toEqual([971])
  })

  it('a merge task that ended with no merge is a skip that names its state', () => {
    const { made } = twoReadyWithTheTurnAt971()
    detectMerge(made, { pr: 971 })
    completeTask(made.db, CARDS, made.clock.now().toISOString(), made.lease()!, [])
    expect(reasonsOf(skipsOf(made))).toEqual({ 970: 'turn_held_by_#971', 971: 'merge_task_completed' })
  })

  it('a closed pull request with a pass on its head is neither a candidate nor a skip', () => {
    const { made } = twoReadyWithTheTurnAt971()
    made.gitHub.close(970, false)
    made.tick()
    expect(pullRequests(made.db).find(pr => pr.pr === 970)).toMatchObject({ state: 'closed', verdict_on_head: 'pass' })

    const partition = skipsOf(made)
    expect([...partition.candidates, ...partition.skips].map(each => each.pr)).toEqual([971])
  })

  it('a candidate whose merge task is queued on its head stays a candidate', () => {
    const { made } = twoReadyWithTheTurnAt971()
    detectMerge(made, { pr: 971 })
    expect(taskState(made.db, mergeKey(971))).toMatchObject({ state: 'queued' })
    expect(skipsOf(made)).toMatchObject({ candidates: [{ pr: 971 }], skips: [{ pr: 970 }] })
  })

  it('a merge task that ended on an earlier head does not skip the new head', () => {
    const { made } = twoReadyWithTheTurnAt971()
    detectMerge(made, { pr: 971 })
    completeTask(made.db, CARDS, made.clock.now().toISOString(), made.lease()!, [])
    made.gitHub.open({ number: 971, head: sha('d'), review: 'success' })
    made.tick()
    groupsAre(made, [{ prs: [971], turn: 971 }])
    expect(taskState(made.db, mergeKey(971))).toMatchObject({ state: 'completed' })
    expect(skipsOf(made).candidates).toMatchObject([{ pr: 971, head: sha('d') }])
  })

  it('a merge denied for another reason than an update stays unexplained', () => {
    const { made } = twoReadyWithTheTurnAt971()
    groupsAre(made, [{ prs: [970, 971], turn: null }])
    made.gitHub.open({ number: 970, review: 'success', required: 'failure' })
    made.gitHub.open({ number: 971, review: 'success', required: 'failure' })
    made.tick()
    for (const [pr, reason] of [[970, NEEDS_UPDATE], [971, 'no_pass_on_head']] as const)
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: POLICY_DENIED, actor: 'worker:merge:worker-0', cardId: pr + 100, pr, head: HEAD, dedupeKey: `${POLICY_DENIED}:${pr}`, payload: { command: 'merge', reason }, legacy: false })
    expect(reasonsOf(skipsOf(made))).toEqual({ 970: 'needs_update', 971: 'unexplained' })
  })

  it('a merge state that is not mergeable is named beside a red check and on a draft', () => {
    const made = bench()
    made.gitHub.open({ number: 970, head: sha('b'), review: 'success', mergeable_state: 'dirty', required: 'failure' })
    made.gitHub.open({ number: 971, head: sha('c'), review: 'success', mergeable_state: 'dirty', draft: true })
    made.tick()
    expect(pullRequests(made.db).map(pr => [pr.pr, pr.ci, pr.draft])).toEqual([[970, 'red', 0], [971, 'green', 1]])
    expect(reasonsOf(skipsOf(made))).toEqual({ 970: 'merge_state_dirty', 971: 'merge_state_dirty' })
  })

  it('two passing reviews on one head age from the later one', () => {
    const { made, passedAt } = twoReadyWithTheTurnAt971()
    const again = passedAt + READY_UNMERGED_AFTER_MS / 2
    clockAt(made, again)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-2', cardId: 1070, pr: 970, head: HEAD, dedupeKey: `${REVIEW_RECORDED}:again`, payload: { head: HEAD, verdict: 'pass', reviewer_session: 'reviewer-2', findings: [] }, legacy: false })

    clockAt(made, again + READY_UNMERGED_AFTER_MS)
    expect(alarmsRaised(made).alarms).toEqual([])
    made.clock.advance(1)
    expect(alarmsRaised(made).alarms.map(alarm => alarm.pr)).toEqual([970])
  })

  it('an observation of the head before its pass does not start the age', () => {
    const made = bench()
    made.gitHub.open({ number: 971, head: sha('b') })
    made.tick()
    made.clock.advance(READY_UNMERGED_AFTER_MS)
    made.gitHub.open({ number: 971, head: sha('b'), review: 'success', mergeable_state: 'dirty' })
    made.tick()
    const observed = made.db.prepare('SELECT ts, payload FROM events WHERE type = ? AND pr = 971 ORDER BY id').all(PR_OBSERVED).map(row => ({ ts: String(row.ts), verdict: (JSON.parse(String(row.payload)) as { verdict_on_head: unknown }).verdict_on_head }))
    expect(observed.map(each => each.verdict === 'pass')).toEqual([false, true])

    clockAt(made, Date.parse(observed[1]!.ts) + READY_UNMERGED_AFTER_MS)
    expect(alarmsRaised(made).alarms).toEqual([])
    made.clock.advance(1)
    expect(alarmsRaised(made).alarms.map(alarm => alarm.pr)).toEqual([971])
  })

  it('a skip whose pass no event records is raised at once', () => {
    const { made } = twoReadyWithTheTurnAt971()
    const passUnrecorded: MergeRules = { ...RULES, bus: { ...RULES.bus, events: (db, query) => query.types.some(type => type === REVIEW_RECORDED || type === PR_OBSERVED) ? [] : RULES.bus.events(db, query) } }

    expect(alarmsRaised(made).alarms).toEqual([])
    expect(alarmsRaised(made, passUnrecorded).alarms.map(alarm => alarm.pr)).toEqual([970])
  })

  it('a reading that fails is logged and stops no merge', () => {
    const { made } = twoReadyWithTheTurnAt971()
    const tasksOfQueue = (): never => {
      throw new Error('the bus is locked')
    }
    const failing: MergeRules = { ...RULES, bus: { ...RULES.bus, tasksOfQueue } }

    expect(alarmsRaised(made, failing)).toEqual({ alarms: [], logged: ['ready pull requests: not read: the bus is locked'] })
    expect(mergeCandidates(made.db, made.clock.now().toISOString(), failing).map(merge => merge.pr)).toEqual([971])
  })

  it('the merge node raises the alarms on its tick beside the candidates it derives', () => {
    const derived = /derivedCandidates\(ts: string\).*?\n {2}\}/s.exec(readFileSync(path.join(ROOT, 'scripts/nodes/merge/merge-root.ts'), 'utf8'))?.[0]
    expect(derived).toContain('raiseReadyUnmerged(this.db, ts, rules, {')
    expect(derived).toContain('return mergeCandidates(this.db, ts, rules)')
  })
})

const VERSION_HEAD = sha('f')
const VERSION_PR = 2114
const CARD = 2567
const CARD_PR = 2200
const OTHER_PR = 2201
const OTHER_HEAD = sha('b')
const SETTING: VersionSmokeSetting = { scratchRepo: 'scratch/consumer', remote: 'git@example.com:scratch/consumer.git', browserLab: '/opt/browser-lab/cli.js', url: null }

function machineDirWith(setting: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'version-smoke-machine-'))
  if (setting !== null)
    writeFileSync(path.join(dir, MACHINE_SMOKE_FILE), typeof setting === 'string' ? setting : JSON.stringify(setting))
  return dir
}

interface Posted {
  head: string
  state: string
  description: string
}

class Factory {
  statuses = new Map<string, { context: string, state: string, updated_at?: string }[]>()
  posted: Posted[] = []
  started: { head: string, setting: VersionSmokeSetting }[] = []
  reading: SettingReading = { kind: 'set', setting: SETTING }
  startFails = false
  nowMs = Date.parse('2026-12-01T00:00:00.000Z')

  readonly duty = new VersionSmoke({
    setting: () => this.reading,
    post: (head, state, description) => {
      this.posted.push({ head, state, description })
      this.statuses.set(head, [{ context: CONSUMER_SMOKE_CONTEXT, state, updated_at: new Date(this.nowMs).toISOString() }, ...(this.statuses.get(head) ?? [])])
    },
    start: (head, setting) => {
      if (this.startFails)
        throw new Error('spawn node ENOENT')
      this.started.push({ head, setting })
    },
    rerun: () => {},
    now: () => this.nowMs,
  })

  statusesOf(head: string): unknown {
    return this.statuses.get(head) ?? []
  }
}

function nodeOver(made: MergeBench, factory: Factory | null): MergeNodeOnFakeStore {
  const client: GitHub = (endpoint) => {
    if (endpoint === statusesPath(REPOSITORY_OF_THE_CHECKOUT, VERSION_HEAD))
      return { status: 200, headers: { 'x-ratelimit-remaining': '4000' }, body: factory?.statusesOf(VERSION_HEAD) ?? [] }
    return made.gitHub.client(endpoint)
  }
  return new MergeNodeOnFakeStore(MERGE_WIRING, { silentMs: SILENT_MS, db: made.db, gitHub: client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, ...(factory === null ? {} : { versionSmoke: factory.duty }) })
}

async function aNodePassWithAVersionPrOpen(factory: Factory | null, beside: { number: number, head: string, ref: string }[] = []): Promise<MergeBench> {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: CARD, pr: CARD_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  made.gitHub.open({ number: VERSION_PR, head: VERSION_HEAD, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
  for (const pull of beside)
    made.gitHub.open({ ...pull, required: 'pending' })
  const controller = new AbortController()
  await nodeOver(made, factory).run({ pause: async () => controller.abort(), signal: controller.signal })
  return made
}

describe('the merge node starts the consumer smoke on the head of the version pull request', () => {
  it('a new head on changeset-release/main starts one consumer smoke on that sha', async () => {
    const factory = new Factory()

    const made = await aNodePassWithAVersionPrOpen(factory)

    expect(factory.started).toEqual([{ head: VERSION_HEAD, setting: SETTING }])
    expect(factory.posted).toEqual([{ head: VERSION_HEAD, state: 'pending', description: RUNNING_DESCRIPTION }])
    expect(eventsOf(made.db, TASK_LEASED)).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
  })

  it('a pull request that is not the version pull request is neither read nor smoked', async () => {
    const factory = new Factory()

    const made = await aNodePassWithAVersionPrOpen(factory, [{ number: OTHER_PR, head: OTHER_HEAD, ref: 'feat/changeset-release-main-lookalike' }])

    expect(factory.started.map(start => start.head)).toEqual([VERSION_HEAD])
    expect(factory.posted.map(post => post.head)).toEqual([VERSION_HEAD])
    expect(made.gitHub.calls.some(call => call.includes(`/commits/${OTHER_HEAD}/statuses`))).toBe(false)
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
  })

  it('the live merge run wires the duty that starts the smoke on this machine', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'version-smoke-live-'))
    expect(versionSmokeOnTheMachine(root)).toBeInstanceOf(VersionSmoke)
    const liveRun = /export function liveMergeRun\(.*?\n\}/s.exec(readFileSync(path.join(ROOT, 'scripts/nodes/merge/merge-root.ts'), 'utf8'))?.[0]
    expect(liveRun).toContain('versionSmoke: versionSmokeOnTheMachine(cwd)')
  })

  it('a started smoke raises no alarm, and only a head that was not started does', () => {
    const factory = new Factory()
    expect(versionSmokeAlarms(factory.duty, [{ pr: VERSION_PR, head: VERSION_HEAD }], { statusesOf: head => factory.statusesOf(head), runsOf: () => ({ workflow_runs: [] }) })).toEqual([])
    expect(factory.started).toHaveLength(1)
  })

  it('a pending smoke older than the longest run is started again, and a fresh pending is not', () => {
    const factory = new Factory()
    factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))
    factory.nowMs += STALE_PENDING_MS - 1
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'carried', head: VERSION_HEAD, state: 'pending' })
    factory.nowMs += 2
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'started', head: VERSION_HEAD })
    expect(factory.started.map(start => start.head)).toEqual([VERSION_HEAD, VERSION_HEAD])
  })

  it('a head whose construct/consumer-smoke is running or final is not smoked again', () => {
    const factory = new Factory()
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'started', head: VERSION_HEAD })
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'carried', head: VERSION_HEAD, state: 'pending' })

    for (const [state, outcome] of [['pending', { kind: 'carried', state: 'pending' }], ['failure', { kind: 'carried', state: 'failure' }], ['success', { kind: 'green', postedAt: null }]] as const) {
      const carried = new Factory()
      carried.statuses.set(VERSION_HEAD, [{ context: 'review', state: 'success' }, { context: CONSUMER_SMOKE_CONTEXT, state }])
      expect(carried.duty.onHead(VERSION_HEAD, () => carried.statusesOf(VERSION_HEAD)), state).toEqual({ head: VERSION_HEAD, ...outcome })
      expect(carried.started, state).toEqual([])
      expect(carried.posted, state).toEqual([])
    }

    const newHead = sha('e')
    expect(factory.duty.onHead(newHead, () => factory.statusesOf(newHead))).toEqual({ kind: 'started', head: newHead })
    expect(factory.started.map(start => start.head)).toEqual([VERSION_HEAD, newHead])
  })

  it('a node with no version smoke duty reads no statuses of the version head', async () => {
    const made = await aNodePassWithAVersionPrOpen(null)

    expect(made.gitHub.calls.some(call => call.includes('/statuses'))).toBe(false)
  })

  it('a version head the factory cannot smoke starts nothing and raises one board alarm naming why', async () => {
    const unset = new Factory()
    const dir = machineDirWith(null)
    unset.reading = smokeSettingOf(dir)
    const made = await aNodePassWithAVersionPrOpen(unset)

    expect(unset.started).toEqual([])
    expect(unset.posted).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: VERSION_SMOKE_DUTY, detail: expect.stringContaining(path.join(dir, MACHINE_SMOKE_FILE)) })])
  })

  it('a start that fails posts error on the head, so the head never stays pending with nothing running', () => {
    const factory = new Factory()
    factory.startFails = true

    const alarms = versionSmokeAlarms(factory.duty, [{ pr: VERSION_PR, head: VERSION_HEAD }], { statusesOf: head => factory.statusesOf(head), runsOf: () => ({ workflow_runs: [] }) })

    expect(factory.posted.map(post => post.state)).toEqual(['pending', 'error'])
    expect(factory.posted[1]!.description).toContain('spawn node ENOENT')
    expect(alarms).toEqual([expect.objectContaining({ pr: VERSION_PR, head: VERSION_HEAD, kind: 'not_started' })])
  })

  it('statuses that cannot be read start nothing, because an unread head may already be smoking', () => {
    const factory = new Factory()

    const thrown = factory.duty.onHead(VERSION_HEAD, () => {
      throw new Error('gh api: connection refused')
    })
    const odd = factory.duty.onHead(VERSION_HEAD, () => ({ message: 'Not Found' }))

    expect(thrown).toMatchObject({ kind: 'unread', why: 'gh api: connection refused' })
    expect(odd).toMatchObject({ kind: 'unread' })
    expect(factory.started).toEqual([])
    expect(factory.posted).toEqual([])
  })
})

async function aNodePassOnTheHead(made: MergeBench, duty: VersionSmoke, head: string, statuses: unknown = []): Promise<void> {
  made.gitHub.open({ number: VERSION_PR, head, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
  const client: GitHub = (endpoint) => {
    if (!endpoint.includes(`/commits/${head}/statuses`))
      return made.gitHub.client(endpoint)
    return { status: 200, headers: { 'x-ratelimit-remaining': '4000' }, body: statuses }
  }
  const node = new MergeNodeOnFakeStore(MERGE_WIRING, { silentMs: SILENT_MS, db: made.db, gitHub: client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, versionSmoke: duty })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function aReviewedBench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: CARD, pr: CARD_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return made
}

const REBUILT_HEAD = sha('e')
const FROM_THE_FILE = { scratchRepo: SETTING.scratchRepo, remote: SETTING.remote, browserLab: SETTING.browserLab }

function dutyOver(dir: () => string, start: () => void = () => {}): VersionSmoke {
  return new VersionSmoke({ setting: () => smokeSettingOf(dir()), post: () => {}, start, rerun: () => {}, now: Date.now })
}

describe('the merge node raises one smoke alarm per cause of an unset setting and one per unread head', () => {
  const detailsOf = (made: MergeBench): string[] => eventsOf(made.db, BOARD_ALARM).map(alarm => (alarm as { detail: string }).detail)

  it('three error statuses on a head raise one alarm across two passes, naming the last description', async () => {
    const made = aReviewedBench()
    const errors = ['the last cause', 'the second cause', 'the first cause'].map(description => ({ context: CONSUMER_SMOKE_CONTEXT, state: 'error', description }))
    const duty = dutyOver(() => machineDirWith(FROM_THE_FILE))

    await aNodePassOnTheHead(made, duty, VERSION_HEAD, errors)
    await aNodePassOnTheHead(made, duty, VERSION_HEAD, errors)

    expect(detailsOf(made)).toEqual([expect.stringContaining('the last says: the last cause')])
  })

  it('a missing smoke.json raises one alarm across two version heads, and names no smoke variable', async () => {
    const made = aReviewedBench()
    const dir = machineDirWith(null)
    const duty = dutyOver(() => dir)

    await aNodePassOnTheHead(made, duty, VERSION_HEAD)
    await aNodePassOnTheHead(made, duty, REBUILT_HEAD)

    const alarms = eventsOf(made.db, BOARD_ALARM)
    expect(alarms).toEqual([expect.objectContaining({ reason: VERSION_SMOKE_DUTY, detail: expect.stringContaining(path.join(dir, MACHINE_SMOKE_FILE)) })])
    expect(JSON.stringify(alarms)).not.toContain('CONSTRUCT_SMOKE_')
  })

  it('a missing smoke.json, then one lacking a field, then another machine directory raise one alarm per cause', async () => {
    const made = aReviewedBench()
    const first = machineDirWith(null)
    const second = machineDirWith(null)
    let dir = first
    const duty = dutyOver(() => dir)

    await aNodePassOnTheHead(made, duty, VERSION_HEAD)
    writeFileSync(path.join(first, MACHINE_SMOKE_FILE), JSON.stringify({ ...FROM_THE_FILE, browserLab: '' }))
    await aNodePassOnTheHead(made, duty, REBUILT_HEAD)
    dir = second
    await aNodePassOnTheHead(made, duty, sha('d'))

    const details = detailsOf(made)
    expect(details).toHaveLength(3)
    expect(details[0]).toContain(`${path.join(first, MACHINE_SMOKE_FILE)} is missing`)
    expect(details[1]).toContain(`${path.join(first, MACHINE_SMOKE_FILE)} lacks browserLab`)
    expect(details[2]).toContain(`${path.join(second, MACHINE_SMOKE_FILE)} is missing`)
  })

  it('statuses that cannot be read raise one alarm per version head', async () => {
    const made = aReviewedBench()
    const set = machineDirWith(FROM_THE_FILE)
    const duty = dutyOver(() => set)

    await aNodePassOnTheHead(made, duty, VERSION_HEAD, { message: 'Not Found' })
    await aNodePassOnTheHead(made, duty, REBUILT_HEAD, { message: 'Not Found' })

    const details = detailsOf(made)
    expect(details).toHaveLength(2)
    expect(details[0]).toContain(VERSION_HEAD)
    expect(details[1]).toContain(REBUILT_HEAD)
  })
})
