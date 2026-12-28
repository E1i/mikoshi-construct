import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { PrRow } from '../../core/pr/pr-readings.js'
import type { UpdateCauses, UpdateRepository } from '../../core/repositories/update-repository.js'
import type { CardFields } from '../../intake/card-contract.js'
import type { Lease } from '../../nodes/update/update-candidates.js'
import type { UpdateTasks } from '../../nodes/update/update-executor.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { COMMAND_EXECUTED, POLICY_ALLOWED, POLICY_DENIED, REVIEW_RECORDED, UPDATE_DONE } from '../../core/events/events.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { recordedVerdictOn, UpdateExecutor } from '../../nodes/update/update-executor.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/update')
const NOW = new Date('2026-12-24T10:00:00.000Z')
const TS = NOW.toISOString()
const CARD = 7
const PR = 107
const HEAD = 'a'.repeat(40)
const MERGED_HEAD = 'b'.repeat(40)
const TASK_KEY = `update:${CARD}:${PR}:${HEAD}`
const LEASE: Lease = { taskKey: TASK_KEY, queue: 'update', cardId: CARD, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:update:w' }
const CAUSES: UpdateCauses = { pr: PR, card_id: CARD, head: HEAD, verdict_on_head: 'pass', mergeable: 'dirty', sent_at: null, dependency_due: 0, answering: 0 }
const PULL = { pr: PR, card_id: CARD, head: HEAD, state: 'open', mergeable: 'dirty' } as PrRow
const CARD_FIELDS = { branch: 'feat/seven', state: 'running', lane: null, touches: ['scripts/a.ts'], creates: [] } as unknown as CardFields

function repositoryInMemory({ rows, turn, sentAt, task, ownerMergeAwaited = [] }: { rows: readonly UpdateCauses[], turn: number | null, sentAt?: number, task?: { state: string, event_id: number }, ownerMergeAwaited?: readonly number[] }): UpdateRepository {
  const order = { groups: [{ prs: rows.map(row => row.pr!), turn }], needUpdate: new Set<number>() }
  return {
    keyOf: ({ queue, cardId, pr, head }) => `${queue}:${cardId}:${pr}:${head}`,
    holdsTheTurn: ({ groups }, pr) => groups.some(group => group.turn === pr),
    noTurnHeldBeside: () => false,
    completed: 'completed',
    mergeRefused: 'merge_refused',
    openPrsWithTheirUpdateCauses: admits => rows.filter(admits),
    openPrsAMergeSentToUpdate: admits => sentAt === undefined ? [] : rows.map(row => ({ ...row, sent_at: sentAt })).filter(admits),
    prsWaitingOnlyForTheOwnerMerge: () => new Set(ownerMergeAwaited),
    recordedOrder: () => order,
    aMergeCandidate: () => row => row.verdict_on_head === 'pass',
    decidedPastRoundLimit: () => () => false,
    decisionKeyOf: () => undefined,
    openUpdates: (_ts, open) => open.map(row => ({ cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined })),
    withTheRerunsDue: taken => ({ rows: taken, due: [] }),
    rerunDueOn: () => false,
    prByNumber: pr => pr === PR ? PULL : null,
    events: () => [],
    taskByKey: key => key === TASK_KEY ? task : undefined,
  }
}

function executorInMemory(repository: UpdateRepository) {
  const tasks = {
    assertHeld: vi.fn<UpdateTasks['assertHeld']>(),
    complete: vi.fn<UpdateTasks['complete']>(),
    fail: vi.fn<UpdateTasks['fail']>(() => 'withdrawn'),
    release: vi.fn<UpdateTasks['release']>(),
    wait: vi.fn<UpdateTasks['wait']>(),
    append: vi.fn<UpdateTasks['append']>(() => true),
    openOwnerWait: vi.fn<UpdateTasks['openOwnerWait']>(() => 'Q1'),
    isStaleLease: () => false,
  }
  const outside: string[][] = []
  const executor = new UpdateExecutor({
    repository,
    cards: { contractOf: () => CARD_FIELDS, closedWaitIds: () => [], closedWaitTextsOf: () => [], pathsOutsideTheBody: () => [] },
    tasks,
    gitHub: () => ({ status: 200, headers: {}, body: { state: 'open', mergeable_state: 'dirty', base: { ref: 'main' }, head: { sha: HEAD } } }),
    put: () => ({ status: 500, headers: {}, body: null }),
    publish: () => {},
    clock: () => NOW,
    settle: () => {},
    mergeMain: (card) => {
      outside.push([...card.outsideTheCard(['scripts/a.ts'])])
      return { kind: 'merged', to: MERGED_HEAD, tookMain: [], rebuilt: [] }
    },
  })
  return { executor, outside, tasks }
}

function eventRow(row: Partial<BusEventRow>, payload: Record<string, unknown>): BusEventRow {
  return { id: 1, ts: TS, type: REVIEW_RECORDED, card_id: CARD, pr: PR, head: HEAD, dedupe_key: 'k', actor: null, legacy: false, payload: JSON.stringify(payload), data: payload, ...row }
}

describe('the update node is given a repository', () => {
  it('no file of the update node imports node:sqlite', () => {
    const files = readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toContain('update-executor.ts')
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the update executor works over a repository that has no database behind it', () => {
    const due = executorInMemory(repositoryInMemory({ rows: [CAUSES], turn: PR }))
    expect(due.executor.update(LEASE)).toMatchObject({ kind: 'updated', taskKey: TASK_KEY, from: HEAD, to: MERGED_HEAD })
    expect(due.outside).toEqual([[]])
    expect(due.tasks.append.mock.calls.map(([event]) => event.type)).toEqual([POLICY_ALLOWED, COMMAND_EXECUTED])
    expect(due.tasks.complete).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [expect.objectContaining({ type: UPDATE_DONE, dedupeKey: `${UPDATE_DONE}:${TASK_KEY}` })])

    const passed = executorInMemory(repositoryInMemory({ rows: [CAUSES], turn: null }))
    expect(passed.executor.update(LEASE)).toMatchObject({ kind: 'denied', denial: { reason: 'not_behind' }, next: 'completed' })
    expect(passed.outside).toEqual([])
    expect(passed.tasks.complete).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [expect.objectContaining({ type: POLICY_DENIED, dedupeKey: `${POLICY_DENIED}:${TASK_KEY}:1` })])
  })

  it('a dirty turn an answer works on is no candidate, and a turn with a dependency update due is one', () => {
    const candidatesOf = (row: Partial<UpdateCauses>): (number | undefined)[] => updateCandidates(repositoryInMemory({ rows: [{ ...CAUSES, ...row }], turn: PR }), TS).map(task => task.pr)
    expect(candidatesOf({ answering: 1 })).toEqual([])
    expect(candidatesOf({ mergeable: 'clean' })).toEqual([])
    expect(candidatesOf({ mergeable: 'clean', dependency_due: 1 })).toEqual([PR])
    expect(candidatesOf({ mergeable: 'clean', sent_at: 4 })).toEqual([PR])
    expect(candidatesOf({ verdict_on_head: null })).toEqual([])
  })

  it('the source requeues an update completed before a merge sent its pull request, over whatever connection it is handed', () => {
    const asked: string[] = []
    const requeued = (task: { state: string, event_id: number } | undefined): string[] => updateSource((connection: string) => {
      asked.push(connection)
      return repositoryInMemory({ rows: [CAUSES], turn: PR, sentAt: 5, task })
    }).requeue('a connection', TS).map(row => `${row.task_key}@${row.failure}`)

    expect(requeued({ state: 'completed', event_id: 4 })).toEqual([`${TASK_KEY}@5`])
    expect(requeued({ state: 'completed', event_id: 5 })).toEqual([])
    expect(requeued({ state: 'queued', event_id: 4 })).toEqual([])
    expect(requeued(undefined)).toEqual([])
    expect(asked).toEqual(Array.from({ length: 4 }).fill('a connection'))
  })

  it('a pull request that waits only for the merge by the owner is a candidate on a conflict nobody answers, and on nothing else', () => {
    const candidatesOf = (row: Partial<UpdateCauses>): (number | undefined)[] => updateCandidates(repositoryInMemory({ rows: [{ ...CAUSES, ...row }], turn: PR, ownerMergeAwaited: [PR] }), TS).map(task => task.pr)
    expect(candidatesOf({})).toEqual([PR])
    expect(candidatesOf({ answering: 1, sent_at: 4 })).toEqual([])
    expect(candidatesOf({ mergeable: 'behind', dependency_due: 1 })).toEqual([])
    expect(candidatesOf({ mergeable: 'behind', sent_at: 4 })).toEqual([])
  })

  it('the source requeues the spent update of a pull request that waits only for the merge by the owner on a conflict alone', () => {
    const requeued = (mergeable: string, ownerMergeAwaited: readonly number[]): string[] => updateSource(() => repositoryInMemory({ rows: [{ ...CAUSES, mergeable }], turn: PR, sentAt: 5, task: { state: 'completed', event_id: 4 }, ownerMergeAwaited })).requeue('a connection', TS).map(row => row.task_key)

    expect(requeued('behind', [PR])).toEqual([])
    expect(requeued('dirty', [PR])).toEqual([TASK_KEY])
    expect(requeued('behind', [PR + 1])).toEqual([TASK_KEY])
  })

  it('the recorded verdict is read through a function that takes the query alone', () => {
    const eventsOf = vi.fn(() => [eventRow({ head: MERGED_HEAD }, { verdict: 'changes' }), eventRow({}, { verdict: 'pass', rules_version: 3 })])
    expect(recordedVerdictOn(eventsOf, PR, HEAD)).toEqual({ verdict: 'pass', rulesVersion: 3 })
    expect(eventsOf).toHaveBeenCalledExactlyOnceWith({ types: [REVIEW_RECORDED, UPDATE_DONE], pr: PR, newestFirst: true })
    expect(recordedVerdictOn(() => [], PR, HEAD)).toBeNull()
  })
})
