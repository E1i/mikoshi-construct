import type { UpdateNodeParts } from '../../nodes/update/update-worker.js'
import type { DetectionMode, DetectionScope, QueuedTask } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { DROPPED_LANE } from '../../core/card-automaton.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_MOVED, COMMAND_EXECUTED, MERGE_DONE, NODE_DETECTED, NODE_EQUIVALENCE, POLICY_ALLOWED, POLICY_DENIED, REVIEW_RECORDED, TASK_ENQUEUED } from '../../core/events.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { UPDATE_NODE } from '../../nodes/node-rows.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { UpdateExecutor } from '../../nodes/update/update-executor.js'
import { updateScopeOf, updateStepLine } from '../../nodes/update/update-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, keyOf, NODE_CURSORS, nodeSupplyOnFakeStore, UpdateNodeOnFakeStore } from './bus-fake.js'
import { MAIN_2, sha } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, liveBench, mainMovesPastEveryPr, mergeBench, taskState } from './merge-bench.js'
import { detectUpdate, UPDATE as UPDATE_READS } from './update-detection.js'

const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)
const UPDATE = { ...UPDATE_READS, bus: { ...BUS_CONTRACT, ...UPDATE_READS.bus } }
const UPDATE_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests),
  declared: UPDATE_NODE,
  scopeOf: updateScopeOf,
  candidates: (db: DatabaseSync, ts: string) => updateCandidates(db, ts, UPDATE),
  executor: UpdateExecutor,
  source: UPDATE,
  verdict: { read: firstLiveVerdict, absent: noLiveVerdictLine },
  lineOf: updateStepLine,
}

const UPDATE_DONE = 'update.done'
const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const bench of benches.splice(0))
    bench.close()
})

class ProbedUpdateNode extends UpdateNodeOnFakeStore {
  failOnCall: number | null = null
  private calls = 0

  found(scope?: DetectionScope): string[] {
    return this.candidates(scope).map(keyOf)
  }

  protected override candidates(scope?: DetectionScope): QueuedTask[] {
    this.calls += 1
    if (this.calls === this.failOnCall)
      throw new Error('injected in the middle of a batch')
    return super.candidates(scope)
  }

  failOnNextCall(after: number): void {
    this.failOnCall = this.calls + after
  }
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return made
}

function nodeOf(made: MergeBench, mode: DetectionMode = 'shadow', env: NodeJS.ProcessEnv = {}): ProbedUpdateNode {
  const parts: UpdateNodeParts = { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, session: 'node-1', mode, env }
  return new ProbedUpdateNode(UPDATE_WIRING, parts)
}

async function once(node: UpdateNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function lawOf(made: MergeBench): Record<string, unknown>[] {
  return made.db.prepare(`SELECT type, payload FROM events WHERE type IN (?, ?, ?) ORDER BY id`).all(POLICY_ALLOWED, COMMAND_EXECUTED, UPDATE_DONE).map(row => ({ type: row.type, ...(JSON.parse(String(row.payload)) as Record<string, unknown>) }))
}

function behindAndLeased(parts: Partial<ConstructorParameters<typeof UpdateExecutor>[0]> = {}, updateStatus = 202) {
  const made = liveBench()
  benches.push(made)
  made.gitHub.updateStatus = updateStatus
  made.gitHub.open({ number: 987, review: 'success', mergeable_state: 'behind' })
  made.tick()
  mainMovesPastEveryPr(made)
  detectUpdate(made)
  const executor = new UpdateExecutor({ cards: cardTransitionsOnTheFake(), source: UPDATE, silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, settle: () => {}, ...parts })
  return { made, outcome: executor.update(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'update', 'worker:update:worker-1')!) }
}

function updateKey(pr: number, head = sha('a')): string {
  return keyOf({ queue: 'update', cardId: pr + 100, pr, head })
}

function derivedKeys(made: MergeBench): string[] {
  return updateCandidates(made.db, made.clock.now().toISOString(), UPDATE).map(keyOf)
}

function deniedByAuthority(made: MergeBench, pr: number): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: POLICY_DENIED, actor: 'policy', cardId: pr + 100, pr, head: sha('a'), dedupeKey: `${POLICY_DENIED}:owner-${pr}`, payload: { command: 'merge', kind: 'authority', rule: 'owner_by_risk', detail: 'stays the owner\'s' }, legacy: false })
  return lastEventOf(made, POLICY_DENIED)
}

function lastEventOf(made: MergeBench, type: string, pr?: number): number {
  const row = made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ? AND (? IS NULL OR pr = ?)').get(type, pr ?? null, pr ?? null) as { id: number | null }
  return Number(row.id)
}

function byEvent(made: MergeBench): Record<string, unknown>[] {
  return eventsOf(made.db, NODE_DETECTED).filter(each => each.via === 'event')
}

function detectedKeysBy(made: MergeBench, node: UpdateNodeOnFakeStore): unknown[] {
  return made.db.prepare('SELECT payload FROM events WHERE type = ? AND actor = ? ORDER BY id').all(NODE_DETECTED, node.actor).map(row => (JSON.parse(String(row.payload)) as Record<string, unknown>).key)
}

function updateTasks(made: MergeBench, pr: number): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'update' AND pr = ?`).get(pr) as { n: number }).n)
}

function enqueuedOf(made: MergeBench, key: string): number {
  return Number((made.db.prepare(`SELECT count(*) AS n FROM events WHERE type = ? AND json_extract(payload, '$.task_key') = ?`).get(TASK_ENQUEUED, key) as { n: number }).n)
}

function cursorOf(made: MergeBench): number {
  return Number((made.db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = 'update'`).get() as { event_id: number }).event_id)
}

function admitted(made: MergeBench, cardId: number): void {
  const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nUpdate it.\n`
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${cardId}`, payload: { card: `#${cardId}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
}

function dropped(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_MOVED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_MOVED}:${cardId}`, payload: { lane: DROPPED_LANE }, legacy: false })
}

function closedAfterAnEarlierMerge(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: MERGE_DONE, actor: 'worker:merge:worker-0', cardId, pr: 979, head: sha('e'), dedupeKey: `${MERGE_DONE}:979`, payload: { commit: sha('f'), rule: 'auto' }, legacy: false })
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_CLOSED, actor: 'worker:close:worker-0', cardId, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${cardId}`, payload: { verification: 'run' }, legacy: false })
}

const NOT_MINE: Record<string, (made: MergeBench, cardId: number) => void> = { dropped, closed: closedAfterAnEarlierMerge }

describe('the update node', () => {
  it('a behind pull request with a pass is detected by its pr.observed and by a tick', async () => {
    const made = bench()
    made.gitHub.open({ number: 980, review: 'success', mergeable_state: 'behind' })
    made.tick()
    mainMovesPastEveryPr(made)
    const node = nodeOf(made, 'live')
    await once(node)
    expect(eventsOf(made.db, NODE_DETECTED)).toEqual([{ key: updateKey(980), via: 'tick', event_id: expect.any(Number) as unknown, outcome: 'queued' }])

    made.gitHub.close(980, true)
    made.gitHub.open({ number: 981, review: 'success', mergeable_state: 'behind' })
    made.tick()
    mainMovesPastEveryPr(made)
    await once(node)
    expect(byEvent(made)).toEqual([{ key: updateKey(981), via: 'event', event_id: lastEventOf(made, 'pr.observed', 981), outcome: 'queued' }])
  })

  it('main.advanced over nothing the pull request changes and a behind state detect nothing; main moving past it does', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success' })
    made.tick()
    const node = nodeOf(made)
    await once(node)

    made.gitHub.main = MAIN_2
    made.tick()
    expect(lastEventOf(made, 'main.advanced')).toBeGreaterThan(0)
    await once(node)
    expect(eventsOf(made.db, NODE_DETECTED)).toEqual([])

    made.gitHub.pulls.get(970)!.mergeable_state = 'behind'
    made.tick()
    await once(node)
    expect(byEvent(made)).toEqual([])

    mainMovesPastEveryPr(made)
    await once(node)
    expect(byEvent(made)).toEqual([{ key: updateKey(970), via: 'event', event_id: expect.any(Number) as unknown }])
  })

  it('a policy.denied of kind authority on a behind pull request without a pass detects nothing', async () => {
    const made = bench()
    made.gitHub.open({ number: 981, mergeable_state: 'behind' })
    made.gitHub.open({ number: 982, mergeable_state: 'behind' })
    made.tick()
    const node = nodeOf(made)
    await once(node)
    expect(node.found()).toEqual([])

    deniedByAuthority(made, 981)
    await once(node)
    expect(byEvent(made)).toEqual([])
    expect(node.found({ cardId: 1081 })).toEqual([])
    expect(node.found({ cardId: 1082 })).toEqual([])
  })

  it('two pass pull requests in different groups are both detected once main moves past them, each scoped by its card', async () => {
    const made = bench()
    made.gitHub.open({ number: 981, review: 'success', mergeable_state: 'behind' })
    made.gitHub.open({ number: 982, review: 'success', mergeable_state: 'behind' })
    made.tick()
    mainMovesPastEveryPr(made)
    const node = nodeOf(made)
    await once(node)

    expect(node.found()).toEqual([updateKey(981), updateKey(982)])
    expect(node.found({ cardId: 1081 })).toEqual([updateKey(981)])
    expect(node.found({ cardId: 1082 })).toEqual([updateKey(982)])
  })

  it('the node and updateCandidates find one set on one snapshot, and shadow records node.equivalence with nothing on one side only', async () => {
    const made = bench()
    made.gitHub.open({ number: 980, review: 'success', mergeable_state: 'behind' })
    made.gitHub.open({ number: 981, head: sha('c'), mergeable_state: 'behind' })
    made.gitHub.open({ number: 982, head: sha('d'), mergeable_state: 'behind' })
    made.gitHub.open({ number: 984, head: sha('e'), review: 'success' })
    deniedByAuthority(made, 981)
    made.tick()
    mainMovesPastEveryPr(made)
    const node = nodeOf(made)
    const keys = [updateKey(980), updateKey(984, sha('e'))]

    expect(node.found()).toEqual(keys)
    expect(node.found()).toEqual(derivedKeys(made))
    expect(node.found({ pr: 981 })).toEqual([])

    made.gitHub.updateStatus = 409
    const enqueued = keys.map(key => enqueuedOf(made, key))
    await once(node)
    expect(eventsOf(made.db, NODE_EQUIVALENCE)).toEqual([{ same: keys, only_node: [], only_derive: [], event_id: expect.any(Number) as unknown }])
    expect(keys.map(key => enqueuedOf(made, key))).toEqual(enqueued)
  })

  it('i1: in live mode the node and deriveQueues detect one key, and there is one task row and one task.enqueued', async () => {
    const made = bench()
    made.gitHub.open({ number: 981, review: 'success', mergeable_state: 'behind' })
    made.gitHub.updateStatus = 409
    made.tick()
    mainMovesPastEveryPr(made)
    const node = nodeOf(made, 'live')
    await once(node)
    expect(enqueuedOf(made, updateKey(981))).toBe(1)
    made.tick()
    made.gitHub.updateStatus = 202
    await once(node)

    expect(updateTasks(made, 981)).toBe(1)
    expect(enqueuedOf(made, updateKey(981))).toBe(1)
    expect(eventsOf(made.db, UPDATE_DONE)).toHaveLength(1)
  })

  it('i2: a failure in the middle of a batch rolls back the cursor with its records, and the restart detects the candidate once', async () => {
    const made = bench()
    made.gitHub.open({ number: 981, review: 'success' })
    made.gitHub.open({ number: 982, review: 'success' })
    made.tick()
    const node = nodeOf(made)
    await once(node)
    const cursor = cursorOf(made)

    made.gitHub.pulls.get(981)!.mergeable_state = 'behind'
    made.gitHub.pulls.get(982)!.mergeable_state = 'behind'
    made.tick()
    mainMovesPastEveryPr(made)
    const first = lastEventOf(made, 'pr.observed', 981)
    node.failOnNextCall(1)
    await expect(once(node)).rejects.toThrow('injected in the middle of a batch')
    expect(byEvent(made)).toEqual([])
    expect(cursorOf(made)).toBe(cursor)

    await once(node)
    await once(node)
    expect(byEvent(made)).toEqual([{ key: updateKey(981), via: 'event', event_id: first }, { key: updateKey(982), via: 'event', event_id: first + 1 }])
  })

  it('i3: a cursor reset to 0 gives no second detection and no second task', async () => {
    for (const mode of ['live'] as const) {
      const made = bench()
      made.gitHub.open({ number: 980, review: 'success', mergeable_state: 'behind' })
      made.tick()
      mainMovesPastEveryPr(made)
      const node = nodeOf(made, mode)
      await once(node)
      await once(node)
      made.tick()
      const counts = (): object => ({ detected: eventsOf(made.db, NODE_DETECTED).length, enqueued: enqueuedOf(made, updateKey(980)), done: eventsOf(made.db, UPDATE_DONE).length })
      const before = counts()
      expect(eventsOf(made.db, UPDATE_DONE), mode).toHaveLength(1)

      made.db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = 0`).run()
      await once(node)
      made.tick()
      await once(node)
      expect(counts(), mode).toEqual(before)
    }
  })

  it('a queued update task of an old head is superseded by deriveQueues, and the head pushed after main moved needs no update', async () => {
    const made = bench()
    const node = nodeOf(made, 'live')
    await once(node)

    made.gitHub.open({ number: 980, review: 'success', mergeable_state: 'behind' })
    made.tick()
    mainMovesPastEveryPr(made)
    detectUpdate(made)
    expect(taskState(made.db, updateKey(980)).state).toBe('queued')
    made.gitHub.pulls.get(980)!.head = sha('b')
    made.tick()
    await once(node)

    expect(taskState(made.db, updateKey(980)).state).toBe('superseded')
    expect(detectedKeysBy(made, node)).not.toContain(updateKey(980))
    expect(made.gitHub.puts).toEqual([])
  })

  it('every write to GitHub is followed by command.executed with its result', async () => {
    const made = bench()
    made.gitHub.open({ number: 970, review: 'success', mergeable_state: 'behind' })
    made.tick()
    mainMovesPastEveryPr(made)
    const node = nodeOf(made, 'live')
    await once(node)
    await once(node)

    const law = lawOf(made)
    const lease = { task_key: updateKey(970), lease_gen: 1 }
    expect(made.gitHub.puts.map(each => each.endpoint)).toEqual(['repos/{owner}/{repo}/pulls/970/update-branch'])
    expect(made.gitHub.published).toHaveLength(1)
    expect(law).toEqual([
      { type: POLICY_ALLOWED, command: 'update_branch', ...lease },
      { type: COMMAND_EXECUTED, command: 'update_branch', ok: true, status: 202, ...lease },
      { type: COMMAND_EXECUTED, command: 'publish', ok: true, ...lease },
      expect.objectContaining({ type: UPDATE_DONE, carried: 'pass', clean: true, ...lease }),
    ])
  })

  it('an update-branch GitHub refuses with 422, or a put that throws, is followed by command.executed ok false', () => {
    const lease = { task_key: updateKey(987), lease_gen: 1 }
    const refused = behindAndLeased({}, 422)
    expect(refused.outcome).toMatchObject({ kind: 'denied' })
    expect(lawOf(refused.made)).toEqual([
      { type: POLICY_ALLOWED, command: 'update_branch', ...lease },
      { type: COMMAND_EXECUTED, command: 'update_branch', ok: false, status: 422, ...lease },
    ])

    const thrown = behindAndLeased({ put: () => {
      throw new Error('gh api: connection reset')
    } })
    expect(thrown.outcome).toMatchObject({ kind: 'denied', denial: { reason: 'github_error' } })
    expect(lawOf(thrown.made)).toEqual([
      { type: POLICY_ALLOWED, command: 'update_branch', ...lease },
      { type: COMMAND_EXECUTED, command: 'update_branch', ok: false, error: 'gh api: connection reset', ...lease },
    ])
  })

  it('a carry whose publish throws is followed by command.executed publish ok false, and update.done carries nothing', () => {
    const { made, outcome } = behindAndLeased({ publish: () => {
      throw new Error('gh api: HTTP 502')
    } })
    expect(outcome).toMatchObject({ kind: 'updated', carry: { carried: null, clean: true } })
    expect(lawOf(made).map(({ type, command, ok, error }) => [type, command, ok, error])).toEqual([
      [POLICY_ALLOWED, 'update_branch', undefined, undefined],
      [COMMAND_EXECUTED, 'update_branch', true, undefined],
      [COMMAND_EXECUTED, 'publish', false, 'gh api: HTTP 502'],
      [UPDATE_DONE, undefined, undefined, undefined],
    ])
  })

  it('update skips a candidate cardContract reads as not mine', async () => {
    for (const [state, endedInTheBus] of Object.entries(NOT_MINE)) {
      const made = bench()
      admitted(made, 1080)
      made.gitHub.open({ number: 980, review: 'success', mergeable_state: 'behind' })
      made.tick()
      mainMovesPastEveryPr(made)
      detectUpdate(made)
      endedInTheBus(made, 1080)
      made.tick()
      const node = nodeOf(made, 'live')
      const asked = made.gitHub.calls.length
      await once(node)
      await once(node)

      expect(made.gitHub.calls.slice(asked), state).toEqual([])
      expect(made.gitHub.puts, state).toEqual([])
      expect(eventsOf(made.db, UPDATE_DONE), state).toEqual([])
      expect(eventsOf(made.db, POLICY_DENIED), state).toEqual([expect.objectContaining({ command: 'update_branch', kind: 'technical', reason: 'not_mine', detail: expect.stringContaining(`is ${state} in the bus`) })])
      expect(taskState(made.db, updateKey(980)).state, state).toBe('withdrawn')
    }
  })
})
