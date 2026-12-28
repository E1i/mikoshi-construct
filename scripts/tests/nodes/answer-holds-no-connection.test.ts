import type { BusEventDraft, BusEventRow } from '../../core/ports/bus-contract.js'
import type { AnswerRounds, AnswerSlices } from '../../core/repositories/answer-repository.js'
import type { Lease } from '../../nodes/answer/answer-source.js'
import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, GATE_RUN, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events/events.js'
import { ANSWER_TREE_GATE_RUN_SPOOL, AnswerExecutor } from '../../nodes/answer/answer-executor.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/answer')
const CARD_TREE = path.join(import.meta.dirname, '../../nodes/answer/card-tree.ts')
const NOW = new Date('2026-12-24T10:00:00.000Z')
const TS = NOW.toISOString()
const CARD = 7
const HEAD = 'b'.repeat(40)
const TASK_KEY = `answer:${CARD}:5`
const LEASE: Lease = { taskKey: TASK_KEY, queue: 'answer', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:answer:w' }
const OWNER_PATH = 'architecture/owner-merges.md'
const OWNER_MERGES = readFileSync(path.join(import.meta.dirname, '../../..', OWNER_PATH), 'utf8')
const READS_THE_ENVIRONMENT = /\bprocess\s*(?:\.\s*env\b|\[\s*['"]env['"])|\{[^}]*\benv\b[^}]*\}\s*(?:=\s*process\b|from\s*['"](?:node:)?process['"])/

class StaleLease extends Error {}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function filesOfTheNode(): string[] {
  return readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
}

function textOf(file: string): string {
  return readFileSync(path.join(NODE_DIR, file), 'utf8')
}

const NO_SLICES: AnswerSlices = { where: () => NO_SLICES, slice: () => [] }

function treeOfTheCard(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'answer-no-connection-'))
  roots.push(root)
  mkdirSync(path.join(root, path.dirname(ANSWER_TREE_GATE_RUN_SPOOL)), { recursive: true })
  return root
}

function roundsInMemory(worktree: string, stop: Record<string, unknown>) {
  const log: string[] = []
  const started = { id: 1, data: { session: 's1', worktree, branch: 'feat/seven' } } as unknown as BusEventRow
  const cards = { downgradeWaitOpenOn: () => false, standingStopOf: () => ({ id: 5, payload: stop }), admittedBodyOf: () => null, closedWaitAnswersOfCard: () => [] } as unknown as ReturnType<AnswerRounds['cards']>
  const writes = {
    assertHeld: vi.fn<AnswerRounds['assertHeld']>(),
    append: vi.fn<AnswerRounds['append']>(() => true),
    recordGateRuns: vi.fn<AnswerRounds['recordGateRuns']>(),
    openOwnerWait: vi.fn<AnswerRounds['openOwnerWait']>(() => {
      log.push('the duty writes')
      return 'Q1'
    }),
    completeTask: vi.fn<AnswerRounds['completeTask']>((_ts, _lease, _outcome, duty) => {
      log.push('the commit opens')
      duty?.()
      log.push('the commit closes')
    }),
  }
  const answers = {
    ...writes,
    cards: () => cards,
    bodyOf: () => null,
    slices: () => NO_SLICES,
    holds: () => ({ events: () => [] }) as unknown as ReturnType<AnswerRounds['holds']>,
    events: () => [],
    latest: ({ types }) => types?.includes(CARD_STARTED) === true ? started : null,
    sessionsOf: () => [],
    pullRequestsOf: () => [],
    unmergedDependenciesOf: () => [],
    decisionOfKey: () => undefined,
    decisionsInForceAt: () => [],
    decisionLinesOf: () => [],
    latestWidenStopOf: () => null,
    onAnOldCardBody: () => false,
    answeredCauseOf: () => null,
    isStaleLease: error => error instanceof StaleLease,
  } as Partial<AnswerRounds> as AnswerRounds
  return { answers, writes, log }
}

function executorOver(stop: Record<string, unknown>) {
  const worktree = treeOfTheCard()
  const rounds = roundsInMemory(worktree, stop)
  const answerer = vi.fn<Answerer>(async () => ({ session: 's1', resumed: true, before: null, after: HEAD, owner: null }))
  const trees: CardTreeTools = { home: worktree, exists: existsSync, branchOf: () => 'feat/seven', recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ answers: rounds.answers, answerer, trees, ownerMerges: () => OWNER_MERGES, clock: () => NOW, silentMs: 1000, liveSession: () => null, dirty: () => false, ready: () => ({ said: null, broken: null }) })
  return { ...rounds, executor, answerer, worktree }
}

describe('the answer node is given a repository', () => {
  it('no file of the answer node imports node:sqlite', () => {
    const files = filesOfTheNode()
    expect(files).toEqual(expect.arrayContaining(['answer-executor.ts', 'answer-root.ts', path.join('duties', 'outcomes.ts')]))
    const importsTheDatabase = (text: string): boolean => /['"](?:node:)?sqlite['"]/.test(text)
    expect(files.filter(file => importsTheDatabase(textOf(file)))).toEqual([])
    expect(importsTheDatabase(readFileSync(CARD_TREE, 'utf8'))).toBe(false)
  })

  it('only the root of the answer node reads the environment', () => {
    expect(filesOfTheNode().filter(file => READS_THE_ENVIRONMENT.test(textOf(file)))).toEqual(['answer-root.ts'])
  })

  it('the answer executor works over a repository that has no database behind it', async () => {
    const run = executorOver({ reason: QUESTION_AGENT, detail: 'which of the two?' })
    const gateRun = { ts: TS, type: GATE_RUN, actor: 'session', cardId: CARD, pr: null, head: null, dedupeKey: 'gate-1', payload: {}, legacy: false } as BusEventDraft
    writeFileSync(path.join(run.worktree, ANSWER_TREE_GATE_RUN_SPOOL), `${JSON.stringify(gateRun)}\n`)

    expect(await run.executor.answer(LEASE)).toEqual({ kind: 'answered', taskKey: TASK_KEY, session: 's1', resumed: true, head: HEAD })
    expect(run.answerer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lease: LEASE, card: { session: 's1', worktree: run.worktree, branch: 'feat/seven' }, source: expect.objectContaining({ kind: 'question', detail: 'which of the two?' }) }))
    expect(run.writes.recordGateRuns).toHaveBeenCalledExactlyOnceWith([gateRun])
    expect(existsSync(path.join(run.worktree, ANSWER_TREE_GATE_RUN_SPOOL))).toBe(false)
    expect(run.writes.completeTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [expect.objectContaining({ type: CARD_ANSWERED, cardId: CARD })])
  })

  it('what a duty writes and the end of its task are handed over as one commit', async () => {
    const run = executorOver({ reason: QUESTION_AGENT, detail: 'may the card edit it?', widen: [OWNER_PATH] })

    expect(await run.executor.answer(LEASE)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
    expect(run.answerer).not.toHaveBeenCalled()
    expect(run.log).toEqual(['the commit opens', 'the duty writes', 'the commit closes'])
    expect(run.writes.completeTask.mock.calls[0]![2]).toEqual([expect.objectContaining({ type: CARD_STOPPED })])
    expect(run.writes.openOwnerWait).toHaveBeenCalledExactlyOnceWith(TS, LEASE.actor, expect.objectContaining({ need: 'decision', card: CARD }))
  })

  it('a lease the repository calls stale is fenced, and any other error is thrown on', async () => {
    const stale = executorOver({ reason: QUESTION_AGENT, detail: 'which?' })
    stale.writes.assertHeld.mockImplementation(() => {
      throw new StaleLease('taken')
    })
    expect(await stale.executor.answer(LEASE)).toEqual({ kind: 'fenced', taskKey: TASK_KEY })

    const broken = executorOver({ reason: QUESTION_AGENT, detail: 'which?' })
    broken.writes.assertHeld.mockImplementation(() => {
      throw new Error('the disk is full')
    })
    await expect(broken.executor.answer(LEASE)).rejects.toThrow('the disk is full')
  })
})
