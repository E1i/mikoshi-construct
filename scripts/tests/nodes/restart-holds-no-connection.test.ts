import type { ChainRepository } from '../../core/repositories/chain-repository.js'
import type { ChainObservation, ChainRow } from '../../core/session/chain.js'
import type { Lease, RestartTasks } from '../../nodes/restart/restart-executor.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CARD_STOPPED, POLICY_DENIED } from '../../core/events/events.js'
import { RestartExecutor } from '../../nodes/restart/restart-executor.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/restart')
const NOW = new Date('2026-12-23T10:00:00.000Z')
const TS = NOW.toISOString()
const ACTOR = 'worker:restart:w'
const CARD = 7
const DIR = '/shift/lane-1'
const LEADER = 4242
const OLD = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const TASK_KEY = `restart:${CARD}:${HEAD}`
const LEASE: Lease = { taskKey: TASK_KEY, queue: 'restart', cardId: CARD, pr: null, head: HEAD, leaseGen: 1, actor: ACTOR } as Lease
const CHAIN = { dir: DIR, parking: '/parking/lane-1', card_id: CARD, sha: OLD, pid: LEADER, leader: LEADER, boundary: 1, state: 'running' } as ChainRow

function executorInMemory({ chain, cardState, processAlive }: { chain: ChainRow, cardState: string, processAlive: boolean }) {
  const observed: ChainObservation[] = []
  const signalled: number[] = []
  const chains: ChainRepository = {
    ofCard: cardId => cardId === chain.card_id ? chain : undefined,
    ofDir: dir => dir === chain.dir ? chain : undefined,
    dirsOnTheBus: () => ['/shift/never-observed', chain.dir],
    observe: (_ts, _actor, seen) => observed.push(seen) > 0,
  }
  const tasks = {
    assertHeld: vi.fn<RestartTasks['assertHeld']>(),
    complete: vi.fn<RestartTasks['complete']>(),
    fail: vi.fn<RestartTasks['fail']>(() => 'withdrawn'),
    release: vi.fn<RestartTasks['release']>(),
    inTransaction: <T>(work: () => T): T => work(),
    isStaleLease: () => false,
  }
  const executor = new RestartExecutor({
    chains,
    cards: { cardStatesAmong: ids => new Map(ids.map(id => [id, cardState])) },
    tasks,
    processes: { commandLine: () => processAlive ? `node runner.js ${DIR}` : null, signalGroup: leader => signalled.push(leader) },
    launchSwitchedOn: () => false,
    clock: () => NOW,
  })
  return { executor, observed, signalled, tasks }
}

describe('the restart node is given a repository', () => {
  it('no file of the restart node imports node:sqlite', () => {
    const files = readdirSync(NODE_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toContain('restart-executor.ts')
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the restart executor works over repositories that have no database behind them', () => {
    const live = executorInMemory({ chain: CHAIN, cardState: 'running', processAlive: true })
    expect(live.executor.restart(LEASE)).toEqual({ kind: 'handed', taskKey: TASK_KEY, dir: DIR, cardId: CARD, cardStopped: true })
    expect(live.signalled).toEqual([LEADER])
    expect(live.observed).toEqual([{ dir: DIR, parking: '/parking/lane-1', cardId: CARD, sha: OLD, pid: LEADER, leader: LEADER, boundary: true, state: 'stopped' }])
    expect(live.tasks.complete).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [expect.objectContaining({ type: CARD_STOPPED, cardId: CARD, dedupeKey: `${CARD_STOPPED}:${TASK_KEY}` })])

    const dead = executorInMemory({ chain: CHAIN, cardState: 'running', processAlive: false })
    expect(dead.executor.deadChains(ACTOR)).toEqual([{ dir: DIR, cardId: CARD, state: 'fault' }])
    expect(dead.executor.restart(LEASE)).toMatchObject({ kind: 'denied', reason: 'launch_off', next: 'withdrawn' })
    expect(dead.signalled).toEqual([])
    expect(dead.observed.map(({ state }) => state)).toEqual(['fault', 'fault'])
    expect(dead.tasks.fail).toHaveBeenCalledExactlyOnceWith(TS, LEASE, { reason: 'launch_off', withdraw: true }, [expect.objectContaining({ type: POLICY_DENIED, dedupeKey: `${POLICY_DENIED}:${TASK_KEY}:1` })])
  })
})
