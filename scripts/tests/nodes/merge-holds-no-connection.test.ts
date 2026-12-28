import type { MergePr, MergeRepository, MergeRow } from '../../core/repositories/merge-repository.js'
import type { CardFields } from '../../intake/card-contract.js'
import type { Lease, MergeCardReads, MergeShards, MergeTasks } from '../../nodes/merge/merge-executor.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { COMMAND_EXECUTED, MERGE_DONE, POLICY_ALLOWED, POLICY_DENIED } from '../../core/events/events.js'
import { mergeSource } from '../../nodes/merge/merge-candidates.js'
import { HEAD_OUTSIDE_TOUCHES, HELD_FOR_OWNER, MERGE_METHOD, MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { Clock, FakeGitHub, MAIN_2, REPO, sha } from '../bus/github-fake.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/merge')
const PR = 970
const CARD = PR + 100
const HEAD = sha('a')
const TASK_KEY = `merge:${CARD}:${PR}:${HEAD}`
const TOUCHED = 'docs/cli.md'
const LEASE: Lease = { taskKey: TASK_KEY, queue: 'merge', cardId: CARD, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:merge:w' }
const PULL: MergePr = { pr: PR, card_id: CARD, base: 'main', head: HEAD, state: 'open', mergeable: 'clean', ci: 'green', verdict_on_head: 'pass', draft: 0, body_sha: null }
const ROW: MergeRow = { pr: PR, card_id: CARD, head: HEAD }

function mergesInMemory(over: Partial<MergeRepository> = {}): MergeRepository {
  return {
    withdrawn: 'withdrawn',
    questionOpen: 'owner_question_open',
    holdsTheTurn: () => true,
    noTurnHeldBeside: () => true,
    pullRequests: () => [PULL],
    mergedCards: () => [],
    events: () => [],
    eventById: () => null,
    tasksOfQueue: () => [],
    recordedOrder: () => ({ groups: [{ prs: [PR], turn: PR }], needUpdate: new Set() }),
    rowsWithAPass: () => [ROW],
    rowsWithoutAPass: () => [],
    openMerges: (_ts, rows) => rows.map(row => ({ cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined })),
    mergeDecided: () => null,
    reviewedUnderTheCardDecision: () => () => true,
    decidedPastRoundLimit: () => () => false,
    inTheFastLane: () => false,
    anOpenPrOnTheHead: () => true,
    openDecisionWaitsOfCard: () => [],
    aNamedShardLaterThan: () => false,
    aWindowShardLaterThan: () => false,
    ...over,
  }
}

function executorInMemory(cards: Partial<MergeCardReads> = {}) {
  const gitHub = new FakeGitHub()
  gitHub.open({ number: PR, review: 'success', files: [TOUCHED] })
  const clock = new Clock()
  const tasks = {
    assertHeld: vi.fn<MergeTasks['assertHeld']>(),
    complete: vi.fn<MergeTasks['complete']>(),
    fail: vi.fn<MergeTasks['fail']>(() => 'withdrawn'),
    release: vi.fn<MergeTasks['release']>(),
    wait: vi.fn<MergeTasks['wait']>(),
    append: vi.fn<MergeTasks['append']>(),
    openOwnerWait: vi.fn<MergeTasks['openOwnerWait']>(),
  }
  const shards: MergeShards = { expired: () => [], active: () => [], activeForTheRun: () => false, unspent: () => null }
  const executor = new MergeExecutor({
    bus: { isStaleLease: () => false, keyOf: task => `merge:${task.cardId}:${task.pr}:${task.head}`, messageOf: String, queueActor: 'policy', needsUpdate: 'needs_update', questionOpen: 'owner_question_open' },
    merges: mergesInMemory(),
    cards: {
      contractOf: cardId => ({ id: cardId, state: 'ready', touches: [TOUCHED], creates: [], admissionEventId: 1 }) as unknown as CardFields,
      holdOn: () => null,
      openQuestionsOf: () => [],
      widenedOnTheAdmission: () => [],
      witnessSubjectOf: () => null,
      witnessDenial: () => null,
      ...cards,
    },
    shards,
    tasks,
    decisionsInForce: () => [{ decisionId: 278, text: '[owner] allow-live merge', cards: [] }],
    closedWaits: () => [],
    recordedPullRequest: () => PULL,
    reviewsInFlightOn: () => [],
    gitHub: gitHub.client,
    put: gitHub.put,
    publish: gitHub.publish,
    clock: clock.now,
    overlaps: () => false,
    requiredCheck: () => 'required',
  })
  return { executor, gitHub, tasks, ts: clock.now().toISOString() }
}

describe('the merge node is given a repository', () => {
  it('no file of the merge node imports node:sqlite', () => {
    const files = readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toEqual(expect.arrayContaining(['merge-candidates.ts', 'merge-executor.ts', 'merge-worker.ts', 'merge-root.ts']))
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the merge executor works over parts that have no database behind them', () => {
    const { executor, gitHub, tasks, ts } = executorInMemory()
    expect(executor.merge(LEASE)).toEqual({ kind: 'merged', taskKey: TASK_KEY, commit: MAIN_2, rule: 'auto' })
    expect(gitHub.puts).toEqual([{ endpoint: `${REPO}/pulls/${PR}/merge`, fields: { sha: HEAD, merge_method: MERGE_METHOD } }])
    expect(tasks.append.mock.calls.map(([event]) => event.type)).toEqual([POLICY_ALLOWED, COMMAND_EXECUTED])
    expect(tasks.complete).toHaveBeenCalledExactlyOnceWith(ts, LEASE, [expect.objectContaining({ type: MERGE_DONE, dedupeKey: `${MERGE_DONE}:${TASK_KEY}` })])
    expect(tasks.openOwnerWait).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<MergeCardReads>, string]>([
    ['held for the owner', { holdOn: () => 'card #1070 is held for the owner: later' }, HELD_FOR_OWNER],
    ['whose head left its touches', { contractOf: cardId => ({ id: cardId, state: 'ready', touches: ['scripts/a.ts'], creates: [], admissionEventId: 1 }) as unknown as CardFields }, HEAD_OUTSIDE_TOUCHES],
  ])('a card %s waits, and nothing is merged', (_name, cards, reason) => {
    const { executor, gitHub, tasks, ts } = executorInMemory(cards)
    expect(executor.merge(LEASE)).toMatchObject({ kind: 'denied', denial: { reason }, next: 'queued' })
    expect(gitHub.puts).toEqual([])
    expect(tasks.wait).toHaveBeenCalledExactlyOnceWith(ts, LEASE, { reason, until: expect.any(String) }, [expect.objectContaining({ type: POLICY_DENIED, dedupeKey: `${POLICY_DENIED}:${TASK_KEY}:1` })])
  })

  it('the source asks the repository of the connection it is handed, and names no type of it', () => {
    const task = { task_key: TASK_KEY, card_id: CARD, pr: PR, head: HEAD, state: 'withdrawn', event_id: 5 }
    const asked: string[] = []
    const source = mergeSource((connection: string) => {
      asked.push(connection)
      return mergesInMemory({ tasksOfQueue: () => [task], aWindowShardLaterThan: (ts, { event_id: event }) => ts === 'now' && event === 5 })
    })
    expect(source.requeue('a connection', 'now')).toEqual([{ task_key: TASK_KEY, queue: 'merge', card_id: CARD, pr: PR, head: HEAD, failure: 5 }])
    expect(source.requeue('a connection', 'earlier')).toEqual([])
    expect(asked).toEqual(['a connection', 'a connection'])
  })
})
