import type { CheckTest } from '../../cli/check-catalog.js'
import type { DetectionMode, Scope } from '../../core/node.js'
import type { MergeNodeParts } from '../../nodes/merge/merge-worker.js'
import type { FakePull } from './github-fake.js'
import type { MergeBench } from './merge-bench.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { RERUN_VARIABLE, writeCatalog } from '../../cli/check-catalog.js'
import { DROPPED_LANE } from '../../core/card-automaton.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_HELD, CARD_MOVED, CARD_STARTED, COMMAND_EXECUTED, MERGE_DONE, NODE_DETECTED, NODE_EQUIVALENCE, OWNER_WAIT_OPENED, POLICY_ALLOWED, POLICY_DENIED, PR_GROUPS, REVIEW_RECORDED, TASK_ENQUEUED, WITNESS_RECORDED } from '../../core/events.js'
import { completeTask, leaseNext } from '../../core/lease.js'
import { NODE_CURSORS } from '../../core/node.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { keyOf, mergeCandidateRows, NEEDS_UPDATE, queueTask } from '../../core/queue.js'
import { mergeCandidates, NO_FAST_LANE } from '../../nodes/merge/merge-candidates.js'
import { MERGE_QUEUE, MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { MergeNode } from '../../nodes/merge/merge-worker.js'
import { UpdateNode } from '../../nodes/update/update-worker.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { allowLiveCommand } from '../../policy/live-decision.js'
import { SECRET_SCAN_CHECK } from '../../ports/gh.js'
import { prBodySha } from '../../ports/identifier-shapes.js'
import { busContract, candidateRules, cardTransitions, deriveQueuesOfTheBus, requiredCheckAt } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { fastLaneOnTheBus, STARTER_ACTOR } from '../../window/window-prs.js'
import { cardBody, MAIN_1, MAIN_2, REPO, sha } from './github-fake.js'
import { benchOverlaps, eventsOf, liveBench, mergeBench, spendReviewRounds, taskState } from './merge-bench.js'
import { detectMerge } from './merge-detection.js'

const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const bench of benches.splice(0))
    bench.close()
})

class ProbedMergeNode extends MergeNode {
  found(scope?: Scope): string[] {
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
  return new ProbedMergeNode(parts)
}

function updateNodeOf(made: MergeBench, env: NodeJS.ProcessEnv): UpdateNode {
  return new UpdateNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session: 'node-2', mode: 'live', env })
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

async function once(node: MergeNode | UpdateNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function lawOf(made: MergeBench): Record<string, unknown>[] {
  return made.db.prepare(`SELECT type, payload FROM events WHERE type IN (?, ?, ?) ORDER BY id`).all(POLICY_ALLOWED, COMMAND_EXECUTED, MERGE_DONE).map(row => ({ type: row.type, ...(JSON.parse(String(row.payload)) as Record<string, unknown>) }))
}

function executorOf(made: MergeBench, parts: Partial<ConstructorParameters<typeof MergeExecutor>[0]>): MergeExecutor {
  return new MergeExecutor({ bus: busContract(), cards: cardTransitions(), rules: candidateRules(), silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, run: null, overlaps: benchOverlaps, requiredCheck: () => requiredCheckAt(), ...parts })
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
  return mergeCandidates(made.db, made.clock.now().toISOString(), candidateRules()).map(keyOf)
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
    completeTask(made.db, cardTransitions(), ts, leaseNext(made.db, pullRequests(made.db), ts, 'answer', 'worker:answer:worker-0')!, [])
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
    completeTask(made.db, cardTransitions(), ts, leaseNext(made.db, pullRequests(made.db), ts, 'review', 'worker:review:reviewer-1')!, [])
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
    deriveQueuesOfTheBus(made.db, made.clock.now().toISOString())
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
    deriveQueuesOfTheBus(made.db, made.clock.now().toISOString())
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

  it('a merge without allow-live opens an owner wait naming the decisions:add command', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)
    await once(node)

    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ id: 'Q1', need: 'command', command: allowLiveCommand(MERGE_QUEUE) })])
    expect(allowLiveCommand(MERGE_QUEUE)).toBe('pnpm decisions:add "[owner] allow-live merge"')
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
    completeTask(made.db, cardTransitions(), ts, leaseNext(made.db, pullRequests(made.db), ts, 'update', 'worker:update:worker-0')!, [])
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

  function merges(made: MergeBench, fastLane = fastLaneOnTheBus): { pr: number | null | undefined, head: string | undefined }[] {
    return mergeCandidates(made.db, made.clock.now().toISOString(), { ...candidateRules(), fastLane }).filter(task => task.cardId === CARD).map(task => ({ pr: task.pr, head: task.head }))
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
    expect(candidateRules().prs(asked.db).find(pr => pr.pr === PR)?.verdict_on_head).toBe('changes')
    expect(merges(asked)).toEqual([])
  })

  it('a fast-lane row waits while another pull request of its group holds the merge turn, and merges once it holds the turn', () => {
    const made = aGreenPrWithNoReview(LOW_RISK_DIFF, `${STARTER_ACTOR}window-session`)

    turnHeldBy(made, OTHER_PR)
    expect(merges(made)).toEqual([])
    turnHeldBy(made, PR)
    expect(merges(made)).toEqual(ONE_PR)
  })
})
