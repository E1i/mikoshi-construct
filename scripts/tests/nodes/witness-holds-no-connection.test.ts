import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { HeldTask, WitnessRepository, WitnessRow } from '../../core/repositories/witness-repository.js'
import type { Lease, TimedShellResult, WitnessCards, WitnessTasks } from '../../nodes/witness/witness-executor.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CARD_CLOSED, POLICY_DENIED, WITNESS_PHASE, WITNESS_RECORDED } from '../../core/events/events.js'
import { WITHDRAWN } from '../../core/events/stored-event.js'
import { witnessCandidates, witnessSource } from '../../nodes/witness/witness-candidates.js'
import { WITNESS_UNRUN, WitnessExecutor } from '../../nodes/witness/witness-executor.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/witness')
const NOW = new Date('2026-12-24T10:00:00.000Z')
const TS = NOW.toISOString()
const ACTOR = 'worker:witness:w'
const CARD = 7
const PR = 70
const MAIN = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const BASE = 'c'.repeat(40)
const CARD_BODY = 'd'.repeat(12)
const TREE = '/no/such/tree'
const COMMAND = 'test -f done.txt'
const PID = 4242
const INSTANCE = { instance: 'i-1', generation: 'g-1' }
const IDENTITY = { pid: PID, pgid: PID, lstart: 'Thu Dec 24 10:00:00 2026' }
const ON_MAIN: Lease = { taskKey: `witness:${CARD}:-:${MAIN}`, queue: 'witness', cardId: CARD, pr: null, head: MAIN, leaseGen: 1, actor: ACTOR }
const ON_A_PR: Lease = { ...ON_MAIN, taskKey: `witness:${CARD}:${PR}:${HEAD}`, pr: PR, head: HEAD }

function executorInMemory({ status = 0, cards = {} }: { status?: number, cards?: Partial<WitnessCards> } = {}) {
  const tasks = {
    assertHeld: vi.fn<WitnessTasks['assertHeld']>(),
    complete: vi.fn<WitnessTasks['complete']>(),
    fail: vi.fn<WitnessTasks['fail']>(() => 'queued'),
    appendEvent: vi.fn<WitnessTasks['appendEvent']>(() => true),
    openOwnerWait: vi.fn<WitnessTasks['openOwnerWait']>(() => 'Q1'),
    recordChildStarted: vi.fn<WitnessTasks['recordChildStarted']>(() => true),
    recordChildEnded: vi.fn<WitnessTasks['recordChildEnded']>(() => true),
    isStaleLease: () => false,
    baseOfKey: () => undefined,
    instanceOf: () => INSTANCE,
    budgetMs: 60_000,
  }
  const executor = new WitnessExecutor({
    cards: {
      subjectOf: cardId => ({ cardId, cardBody: CARD_BODY, creates: [], acceptance: [{ criterion: 'W1: the file is there', command: COMMAND }], invariants: [] }),
      eventsOf: () => [],
      latestEvent: () => null,
      pullRequestsOf: () => [],
      closedWaitIds: () => [],
      ...cards,
    },
    tasks,
    env: {},
    clock: () => NOW,
    trees: { baseOf: async () => Promise.reject(new Error('no network')), withTree: async (_base, run) => run(TREE) },
    shell: async (_command, _cwd, _timeoutMs, started): Promise<TimedShellResult> => {
      started?.(PID)
      return { status, output: '', signal: null, timedOut: false }
    },
    log: () => {},
    identity: () => IDENTITY,
  })
  const outcome = (): BusEventDraft[] => tasks.complete.mock.calls.flatMap(([, , events]) => events)
  return { executor, tasks, outcome }
}

function repositoryInMemory(parts: Partial<WitnessRepository> = {}): WitnessRepository {
  return { candidatesOnNoRecord: () => [], candidatesOnADeniedBase: () => [], candidatesOnMain: () => [], openWitnesses: () => [], allTasks: () => [], events: () => [], anOpenPrOnTheHead: () => false, ...parts }
}

const rowOf = (card: number): WitnessRow => ({ pr: null, card_id: card, head: MAIN, text: `card ${card}` })
const eventOf = (data: Record<string, unknown>): ReturnType<WitnessRepository['events']>[number] => ({ id: 1, ts: TS, type: '', card_id: CARD, pr: PR, head: HEAD, dedupe_key: '', payload: '', actor: null, legacy: false, data })

describe('the witness node is given a repository', () => {
  it('no file of the witness node imports node:sqlite', () => {
    const files = readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toContain('witness-executor.ts')
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the witness executor works over parts that have no database behind them', async () => {
    const green = executorInMemory()
    expect(await green.executor.run(ON_MAIN)).toMatchObject({ kind: 'recorded', verdict: 'green', base: MAIN })
    expect(green.tasks.assertHeld).toHaveBeenCalledExactlyOnceWith(ON_MAIN)
    expect(green.tasks.appendEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: WITNESS_PHASE, dedupeKey: `${WITNESS_PHASE}:${ON_MAIN.taskKey}:1:head:W1` }))
    expect(green.tasks.recordChildStarted).toHaveBeenCalledExactlyOnceWith(TS, ACTOR, { mode: 'child', ...INSTANCE, ...IDENTITY, kind: 'witness', taskKey: ON_MAIN.taskKey, tree: TREE })
    expect(green.tasks.recordChildEnded).toHaveBeenCalledExactlyOnceWith(TS, ACTOR, { instance: INSTANCE.instance, pid: PID, taskKey: ON_MAIN.taskKey, exit: 0, signal: null })
    expect(green.outcome()).toEqual([
      expect.objectContaining({ type: WITNESS_RECORDED, dedupeKey: `${WITNESS_RECORDED}:${CARD}:${MAIN}:${MAIN}:${CARD_BODY}` }),
      expect.objectContaining({ type: CARD_CLOSED, dedupeKey: `${CARD_CLOSED}:${CARD}` }),
    ])

    const red = executorInMemory({ status: 1 })
    expect(await red.executor.run(ON_MAIN)).toMatchObject({ kind: 'recorded', verdict: 'red' })
    expect(red.outcome().map(event => event.type)).toEqual([WITNESS_RECORDED])
  })

  it('a card with an open pull request of its own is recorded and not closed', async () => {
    const { executor, outcome } = executorInMemory({ cards: { pullRequestsOf: () => [{ state: 'open' }] } })
    await executor.run(ON_MAIN)
    expect(outcome().map(event => event.type)).toEqual([WITNESS_RECORDED])
  })

  it('a base that could not be read fails the task, and a card with no witness completes it with nothing', async () => {
    const unread = executorInMemory()
    expect(await unread.executor.run(ON_A_PR)).toMatchObject({ kind: 'denied', next: 'queued' })
    expect(unread.tasks.fail).toHaveBeenCalledExactlyOnceWith(TS, ON_A_PR, { reason: WITNESS_UNRUN, withdraw: false })

    const without = executorInMemory({ cards: { subjectOf: () => null } })
    expect(await without.executor.run(ON_A_PR)).toMatchObject({ kind: 'skipped' })
    expect(without.tasks.complete).toHaveBeenCalledExactlyOnceWith(TS, ON_A_PR, [])
  })

  it('opens the candidates on no record first, then on a denied base, then on main', () => {
    const openWitnesses = vi.fn<WitnessRepository['openWitnesses']>(() => [])
    const candidatesOnMain = vi.fn<WitnessRepository['candidatesOnMain']>(() => [rowOf(3)])
    const namesWitnesses = (): boolean => true
    witnessCandidates(repositoryInMemory({ candidatesOnNoRecord: () => [rowOf(1)], candidatesOnADeniedBase: () => [rowOf(2)], candidatesOnMain, openWitnesses }), TS, namesWitnesses)
    expect(openWitnesses).toHaveBeenCalledExactlyOnceWith(TS, [rowOf(1), rowOf(2), rowOf(3)])
    expect(candidatesOnMain).toHaveBeenCalledExactlyOnceWith(namesWitnesses)
  })

  it('the source asks the repository of the connection it is handed for the withdrawn tasks that are green now', () => {
    const held = (queue: string): HeldTask => ({ task_key: `${queue}:${CARD}`, queue, card_id: CARD, pr: PR, head: HEAD, state: WITHDRAWN, event_id: 5 })
    const repositoryOf = (open: boolean): WitnessRepository => repositoryInMemory({
      allTasks: () => [held('merge'), held('close'), held('review')],
      events: ({ types }) => types?.includes(POLICY_DENIED) === true ? [eventOf({ reason: 'witness', command: 'merge', base: BASE }), eventOf({ reason: 'witness', command: 'close', base: BASE })] : [eventOf({ verdict: 'green', base: BASE })],
      anOpenPrOnTheHead: () => open,
    })
    const source = witnessSource(repositoryOf)
    expect(source.requeue(true, TS).map(row => row.task_key)).toEqual([`close:${CARD}`, `merge:${CARD}`])
    expect(source.requeue(false, TS).map(row => row.task_key)).toEqual([`close:${CARD}`])
  })
})
