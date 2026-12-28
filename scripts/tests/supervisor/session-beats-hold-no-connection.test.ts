import type { BusEventDraft, BusWorkerIdentity } from '../../core/ports/bus-contract.js'
import type { WorkerRecord } from '../../core/repositories/worker-repository.js'
import type { RunningProcess } from '../../supervisor/bg.js'
import type { HandoverWorkers, Lives } from '../../supervisor/generation-handover.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GENERATION_ENDED, WORKER_STARTED } from '../../core/events/events.js'
import { GenerationHandover } from '../../supervisor/generation-handover.js'

const SUPERVISOR_DIR = path.join(import.meta.dirname, '../../supervisor')
const FILES_OF_THE_BEATS_AND_THE_WORKERS = ['heartbeat.ts', 'heartbeat-root.ts', 'liveness-judge.ts', 'executor-lease.ts', 'recorded-worker.ts', 'generation-handover.ts', 'signal-sent.ts', 'worker-keeper.ts', 'window-subagent-tick.ts']
const NOW = Date.parse('2026-12-25T10:00:00.000Z')
const STARTED = new Date(NOW - 60_000).toISOString()
const OLD_GENERATION = 'a'.repeat(40)
const NEW_GENERATION = 'b'.repeat(40)
const HELD = 'update:7:70:head'

function worker(name: string, pid: number, generation: string): BusWorkerIdentity {
  return { worker: `worker:update:${name}`, pid, started: STARTED, instance: name, generation, pgid: pid, lstart: STARTED }
}

const OLD = worker('old', 600, OLD_GENERATION)
const NEW = worker('new', 701, NEW_GENERATION)

function handoverInMemory(leases: string[]) {
  const living = new Set([OLD.pid, NEW.pid])
  const appended: BusEventDraft[] = []
  const started: WorkerRecord[] = [OLD, NEW].map((each, at) => ({ id: at + 1, ts: STARTED, payload: { ...each } }))
  const retireHolders = vi.fn<HandoverWorkers['retireHolders']>(() => leases)
  const workers: HandoverWorkers = {
    append: event => appended.push(event) > 0,
    recorded: type => type === WORKER_STARTED ? started : appended.filter(event => event.type === type).map((event, at) => ({ id: started.length + at + 1, ts: event.ts ?? STARTED, payload: event.payload as Record<string, unknown> })),
    recordedWorkers: () => [OLD, NEW],
    childrenNotEnded: () => [],
    generationStartedAt: () => STARTED,
    codeHandedSinceStart: () => false,
    leasedBy: actor => actor === OLD.worker ? leases : [],
    isRetiring: () => false,
    retireHolders,
  }
  const lives: Lives = ({ pid }) => living.has(pid)
  const stop = vi.fn(async (running: RunningProcess): Promise<void> => {
    living.delete(running.pid)
  })
  return { handover: new GenerationHandover(workers, () => lives, () => NOW, stop, () => NEW_GENERATION), appended, retireHolders, stop }
}

describe('the beats of the sessions and the workers are given repositories', () => {
  it('no file of the session beats and the workers imports node:sqlite', () => {
    expect(FILES_OF_THE_BEATS_AND_THE_WORKERS.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(SUPERVISOR_DIR, file), 'utf8')))).toEqual([])
  })

  it('a generation is handed over through a repository that has no database behind it', async () => {
    const leases = [HELD]
    const { handover, appended, retireHolders, stop } = handoverInMemory(leases)

    expect(await handover.step()).toEqual([expect.stringContaining(`holds ${HELD}; it takes no new lease`)])
    expect(retireHolders).toHaveBeenCalledExactlyOnceWith(new Date(NOW).toISOString(), { node: 'update', pids: [OLD.pid], sha: NEW_GENERATION, from: OLD_GENERATION })
    expect(stop).not.toHaveBeenCalled()
    expect(appended).toEqual([])

    leases.splice(0)
    expect(await handover.step()).toEqual([expect.stringContaining('its exit is confirmed'), expect.stringContaining(`generation ${OLD_GENERATION} has ended`)])
    expect(stop).toHaveBeenCalledExactlyOnceWith({ pid: OLD.pid, args: OLD.worker })
    expect(appended.map(event => event.dedupeKey)).toEqual([`${GENERATION_ENDED}:${OLD_GENERATION}`])
    expect(await handover.step()).toEqual([])
  })
})
