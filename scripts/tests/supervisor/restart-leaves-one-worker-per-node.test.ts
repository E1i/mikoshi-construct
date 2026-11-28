import type { DatabaseSync } from 'node:sqlite'
import type { Lease } from '../../core/lease.js'
import type { ProcessRow } from '../../ports/process-table.js'
import type { RunningProcess } from '../../supervisor/bg.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendEvent, openBus } from '../../core/db.js'
import { PR_OBSERVED, WORKER_RETIRING } from '../../core/events.js'
import { recordWorkerIdentity } from '../../core/handover.js'
import { completeTask, leaseNext, refusedForAHeldQueue, slotsHeldInHandover } from '../../core/lease.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { queueTask } from '../../core/queue.js'
import { reduce } from '../../core/reducer.js'
import { BusRead } from '../../ports/bus-read.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { busProjections, cardTransitions } from '../../supervisor/composition.js'
import { DRAIN_WHY, GenerationHandover } from '../../supervisor/generation-handover.js'
import { recordedWorkers } from '../../supervisor/recorded-worker.js'
import { signalLog } from '../../supervisor/signal-sent.js'
import { livesIn } from '../../supervisor/supervisor.js'
import { WORKERS } from '../../supervisor/workers.js'

const OLD_GENERATION = 'a'.repeat(40)
const NEW_GENERATION = 'b'.repeat(40)
const HEAD = 'c'.repeat(40)
const OLD_STARTED = '2026-11-29T15:00:00.000Z'
const NEW_STARTED = '2026-11-29T17:37:29.000Z'
const NOW = Date.parse('2026-11-29T17:38:00.000Z')
const SLOTS = 1
const roots: string[] = []
const dbs: DatabaseSync[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function bus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'restart-one-per-node-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  return db
}

const iso = (ms: number): string => new Date(ms).toISOString()
const oldPid = (index: number): number => 600 + index
const newPid = (index: number): number => 700 + index
const oldActor = (node: string): string => `worker:${node}:old`
const newActor = (node: string): string => `worker:${node}:new`

class LiveTable {
  private rows = new Map<number, ProcessRow>()

  add(pid: number, started: string): void {
    this.rows.set(pid, { pid, ppid: 1, pgid: pid, started, command: 'node' })
  }

  exit(pid: number): void {
    this.rows.delete(pid)
  }

  table(): InMemoryProcessTable {
    return new InMemoryProcessTable({ rows: [...this.rows.values()] })
  }

  lives(): ReturnType<ReturnType<typeof livesIn>> {
    return livesIn(this.table())()
  }
}

function started(db: DatabaseSync, live: LiveTable, worker: string, pid: number, generation: string, at: string): void {
  live.add(pid, at)
  recordWorkerIdentity(db, at, { worker, pid, started: at, instance: worker, generation, pgid: pid, lstart: at })
}

function leased(db: DatabaseSync, node: 'merge' | 'answer', card: number, actor: string): Lease {
  const pr = card - 1000
  appendEvent(db, { ts: OLD_STARTED, type: PR_OBSERVED, actor: 'netwatch', cardId: card, pr, head: HEAD, dedupeKey: `${PR_OBSERVED}:${pr}:${HEAD}`, payload: { card_id: card, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
  reduce(db, 'pending', busProjections())
  queueTask(db, OLD_STARTED, { queue: node, cardId: card, pr, head: HEAD })
  return leaseNext(db, pullRequests(db), OLD_STARTED, node, actor)!
}

function handover(db: DatabaseSync, live: LiveTable, exits: boolean): { step: GenerationHandover, stopped: number[] } {
  const stopped: number[] = []
  const stop = async (running: RunningProcess): Promise<void> => {
    stopped.push(running.pid)
    signalLog(db, DRAIN_WHY, () => new Date(NOW))(running.pid, 'SIGTERM')
    if (exits)
      live.exit(running.pid)
  }
  return { step: new GenerationHandover(db, () => live.lives(), () => NOW, stop, () => NEW_GENERATION), stopped }
}

function liveProcessesPerNode(db: DatabaseSync, live: LiveTable): Record<string, number[]> {
  const lives = live.lives()!
  const perNode: Record<string, number[]> = {}
  for (const worker of recordedWorkers(db).filter(each => lives(each))) {
    const node = worker.worker.split(':')[1]!
    perNode[node] = [...new Set([...perNode[node] ?? [], worker.pid])]
  }
  return perNode
}

function restartedBus(): { db: DatabaseSync, live: LiveTable, merge: Lease, answer: Lease } {
  const db = bus()
  const live = new LiveTable()
  WORKERS.forEach((node, index) => started(db, live, oldActor(node), oldPid(index), OLD_GENERATION, OLD_STARTED))
  const merge = leased(db, 'merge', 2412, oldActor('merge'))
  const answer = leased(db, 'answer', 2413, oldActor('answer'))
  WORKERS.forEach((node, index) => started(db, live, newActor(node), newPid(index), NEW_GENERATION, NEW_STARTED))
  return { db, live, merge, answer }
}

describe('a restart leaves exactly one process per node', () => {
  it('stops every idle process of the previous generation and confirms each exit', async () => {
    const { db, live } = restartedBus()
    expect(Object.values(liveProcessesPerNode(db, live)).every(pids => pids.length === 2)).toBe(true)

    const { step, stopped } = handover(db, live, true)
    const lines = await step.step()

    const holders = new Set([WORKERS.indexOf('merge'), WORKERS.indexOf('answer')].map(oldPid))
    const idle = WORKERS.map((_node, index) => oldPid(index)).filter(pid => !holders.has(pid))
    expect(stopped).toEqual(idle)
    expect(lines.filter(line => line.includes('its exit is confirmed'))).toHaveLength(idle.length)
    for (const node of ['merge', 'answer'])
      expect(new BusRead(db).slice(WORKER_RETIRING, ['worker']).map(each => each.fields.worker)).toContain(oldActor(node))
  })

  it('the new generation takes no inline queue before the previous process exits', async () => {
    const { db, live, merge, answer } = restartedBus()
    const { step, stopped } = handover(db, live, true)
    await step.step()

    expect(slotsHeldInHandover(db, 'merge', SLOTS)).toBeGreaterThanOrEqual(SLOTS)
    expect(slotsHeldInHandover(db, 'merge', 3)).toBe(3)
    expect(stopped).not.toContain(oldPid(WORKERS.indexOf('merge')))

    completeTask(db, cardTransitions(), iso(NOW), merge, [])
    completeTask(db, cardTransitions(), iso(NOW), answer, [])
    expect(slotsHeldInHandover(db, 'merge', SLOTS)).toBe(0)
    const lines = await step.step()

    expect(stopped).toEqual(expect.arrayContaining([oldPid(WORKERS.indexOf('merge')), oldPid(WORKERS.indexOf('answer'))]))
    expect(lines.filter(line => line.includes('its exit is confirmed'))).toHaveLength(2)
    expect(liveProcessesPerNode(db, live)).toEqual(Object.fromEntries(WORKERS.map((node, index) => [node, [newPid(index)]])))
  })

  it('a process that does not exit is reported unconfirmed and stopped again on the next tick', async () => {
    const { db, live } = restartedBus()
    const { step, stopped } = handover(db, live, false)
    const first = await step.step()
    expect(first.some(line => line.includes('its exit is not confirmed yet'))).toBe(true)
    const again = stopped.length
    await step.step()
    expect(stopped.length).toBe(2 * again)
  })

  it('a node refused for a held queue: the handover stops the holder of a previous generation, and the next start is not refused', async () => {
    const db = bus()
    const live = new LiveTable()
    started(db, live, oldActor('update'), oldPid(0), OLD_GENERATION, OLD_STARTED)
    const identityOf = (pid: number): { lstart: string } | null => live.lives()!({ pid, lstart: OLD_STARTED }) ? { lstart: OLD_STARTED } : null
    const starter = { worker: newActor('update'), pid: newPid(0), generation: NEW_GENERATION }
    expect(refusedForAHeldQueue(db, iso(NOW), 'update', starter, identityOf)).toContain(oldActor('update'))

    const { step, stopped } = handover(db, live, true)
    const lines = await step.step()

    expect(stopped).toEqual([oldPid(0)])
    expect(lines.some(line => line.includes('its exit is confirmed'))).toBe(true)
    expect(refusedForAHeldQueue(db, iso(NOW), 'update', { ...starter, worker: `${newActor('update')}-2` }, identityOf)).toBeNull()
  })
})
