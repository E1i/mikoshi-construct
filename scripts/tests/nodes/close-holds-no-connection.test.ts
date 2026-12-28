import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { CloseRepository } from '../../core/repositories/close-repository.js'
import type { CloseParts, RemovedTree } from '../../nodes/close/close-executor.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ARTIFACT_REMOVED, CARD_CLOSED, POLICY_DENIED } from '../../core/events/events.js'
import { CloseExecutor } from '../../nodes/close/close-executor.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/close')
const NOW = new Date('2026-12-24T10:00:00.000Z')
const TS = NOW.toISOString()
const ACTOR = 'worker:close:w'
const CARD = 7
const PR = 40
const HEAD = 'a'.repeat(40)
const TASK_KEY = `close:${CARD}:${HEAD}`
const TREE = '/trees/7'
const SILENT_MS = 60_000
const LEASE: Parameters<CloseExecutor['close']>[0] = { taskKey: TASK_KEY, queue: 'close', cardId: CARD, pr: PR, head: HEAD, leaseGen: 3, actor: ACTOR }
const TRANSITIONS = { appendedOnCard: () => true }

class StaleInMemory extends Error {}

function outsideThisTest(): never {
  throw new Error('the close executor asked for what this card does not need')
}

function executorInMemory(options: Partial<CloseRepository> = {}, parts: Partial<CloseParts> = {}) {
  const appended: BusEventDraft[] = []
  const complete = vi.fn<CloseRepository['complete']>((_cards, _ts, _lease, _outcome, stillDue) => stillDue())
  const fail = vi.fn<CloseRepository['fail']>(() => 'withdrawn')
  const remove = vi.fn<(tree: string, reusable?: boolean) => RemovedTree>(tree => ({ path: tree, dirty: 0, kept: false }))
  const closes: CloseRepository = {
    treeLeft: 'tree_left',
    cardTreeRoots: outsideThisTest,
    probesToClose: () => [],
    probeClosingOf: outsideThisTest,
    closedProbeReports: outsideThisTest,
    cardClosed: () => false,
    closedSinceTheLastRevive: () => false,
    cardStateOf: outsideThisTest,
    treeMayBeReused: () => true,
    treeLeasedAt: outsideThisTest,
    sessionBeatSince: outsideThisTest,
    mergeCommitOf: pr => pr === PR ? HEAD : null,
    workOn: outsideThisTest,
    verifiedRows: outsideThisTest,
    latestAdmittedWithACard: outsideThisTest,
    startedRows: outsideThisTest,
    legacyHistory: outsideThisTest,
    pullRequestOfCard: outsideThisTest,
    cardOfPullRequest: outsideThisTest,
    assertHeld: () => {},
    isStaleLease: error => error instanceof StaleInMemory,
    complete,
    fail,
    release: outsideThisTest,
    append: event => void appended.push(event),
    ...options,
  }
  const executor = new CloseExecutor({
    closes,
    cards: { contractOf: () => null, sessionOf: () => ({ session: 's', worktree: TREE, branch: 'feat/7' }), witnessDenial: () => null },
    transitions: TRANSITIONS,
    reported: () => 'run',
    clock: () => NOW,
    parking: '/no/parking',
    silentMs: SILENT_MS,
    trees: { remove },
    cwds: () => ({ kind: 'listed', cwds: [] }),
    ...parts,
  })
  return { executor, appended, complete, fail, remove }
}

describe('the close node is given a repository', () => {
  it('no file of the close node imports node:sqlite', () => {
    const files = readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toContain('close-executor.ts')
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the close executor works over a repository that has no database behind it', () => {
    const { executor, appended, complete, fail, remove } = executorInMemory()
    expect(executor.close(LEASE)).toMatchObject({ kind: 'closed', taskKey: TASK_KEY, verification: 'run', cycle: { treeLeft: null } })
    expect(complete).toHaveBeenCalledExactlyOnceWith(TRANSITIONS, TS, LEASE, [expect.objectContaining({ type: CARD_CLOSED, cardId: CARD, pr: PR, dedupeKey: `${CARD_CLOSED}:${CARD}`, payload: { verification: 'run' } })], expect.any(Function))
    expect(remove).toHaveBeenCalledExactlyOnceWith(TREE, true)
    expect(appended).toEqual([expect.objectContaining({ type: ARTIFACT_REMOVED, dedupeKey: `${ARTIFACT_REMOVED}:${CARD}:${TREE}`, payload: { path: TREE, by: ACTOR, dirty: 0 } })])
    expect(fail).not.toHaveBeenCalled()
  })

  it('a report closes a probe the bus still holds open, under the key of the lease once the card was closed before', () => {
    const { executor, complete } = executorInMemory({ cardClosed: () => true, probesToClose: () => [CARD], probeClosingOf: () => ({ verification: 'measurement', report: '/reports/7.md' }) })
    expect(executor.close({ ...LEASE, pr: null })).toMatchObject({ kind: 'closed', verification: 'measurement' })
    expect(complete.mock.calls[0]![3]).toEqual([expect.objectContaining({ dedupeKey: `${CARD_CLOSED}:${TASK_KEY}`, payload: { verification: 'measurement', report: '/reports/7.md' } })])
  })

  it('a card closed between the check and the record is denied and its tree is left alone', () => {
    const closed = vi.fn<CloseRepository['closedSinceTheLastRevive']>().mockReturnValueOnce(false).mockReturnValue(true)
    const { executor, appended, fail, remove } = executorInMemory({ closedSinceTheLastRevive: closed })
    expect(executor.close(LEASE)).toMatchObject({ kind: 'denied', denial: { reason: 'card_closed' }, next: 'withdrawn' })
    expect(fail).toHaveBeenCalledExactlyOnceWith(TRANSITIONS, TS, LEASE, { reason: 'card_closed', withdraw: true }, SILENT_MS, [expect.objectContaining({ type: POLICY_DENIED, dedupeKey: `${POLICY_DENIED}:${TASK_KEY}:3` })])
    expect(remove).not.toHaveBeenCalled()
    expect(appended).toEqual([])
  })

  it('a lease that moved on writes nothing', () => {
    const { executor, appended, complete, fail } = executorInMemory({ assertHeld: () => {
      throw new StaleInMemory('moved on')
    } })
    expect(executor.close(LEASE)).toEqual({ kind: 'fenced', taskKey: TASK_KEY })
    expect([appended, complete.mock.calls, fail.mock.calls]).toEqual([[], [], []])
  })
})
