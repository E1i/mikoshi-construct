import type { BusHolderReading, BusWorkerIdentity } from '../core/bus-contract.js'
import type { WorkerRepository } from '../core/repositories/worker-repository.js'
import type { RunningProcess } from './bg.js'
import process from 'node:process'
import { HOLDER_DEAD, HOLDER_UNPROVEN, QUEUE_HELD, WORKER_HUNG } from '../core/bus-contract.js'
import { BOARD_ALARM, GENERATION_ENDED, RESTARTED, TASK_EXPIRED, WORKER_RETIRING, WORKER_STARTED } from '../core/events.js'
import { QUEUE_ACTOR } from '../core/stored-event.js'
import { UNHANDED } from '../ports/bus-process-flags.js'
import { PREFIX } from './bg.js'
import { ROUND_WORKERS, WORKERS } from './workers.js'

export const DRAIN_LIMIT_MS = 30 * 60_000
export const DRAIN_WHY = 'drain'
export const INLINE_WORKERS: readonly string[] = ['update', 'merge', 'close']
export const RETIRING_WORKERS: readonly string[] = [...ROUND_WORKERS, ...INLINE_WORKERS]

export type HandoverWorkers = Pick<WorkerRepository, 'append' | 'recorded' | 'recordedWorkers' | 'childrenNotEnded' | 'generationStartedAt' | 'codeHandedSinceStart' | 'leasedBy' | 'isRetiring' | 'retireHolders'>

export type Lives = (recorded: { pid: number, lstart: string }) => boolean

export type LivesNow = () => Lives | null

export function recordRestarted(workers: Pick<WorkerRepository, 'append'>, ts: string, sha: string): void {
  workers.append({ ts, type: RESTARTED, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: `${RESTARTED}:${sha}`, payload: { sha }, legacy: false })
}

export function holderLines(reading: BusHolderReading): string[] {
  return [
    ...reading.freed.length === 0 ? [] : [`${PREFIX}the holder process of these leases is gone or its pid now runs another process; freed as ${TASK_EXPIRED} (${HOLDER_DEAD}) and queued again: ${reading.freed.join(', ')}`],
    ...reading.hung.length === 0 ? [] : [`${PREFIX}the holder of these leases is running and has stopped renewing them; the leases stay, ${WORKER_HUNG} is on the board: ${reading.hung.join(', ')}`],
    ...reading.unproven.length === 0 ? [] : [`${PREFIX}the holder of these leases has no readable worker.started record, so whether it is alive cannot be proven; the leases stay, ${HOLDER_UNPROVEN} is on the board: ${reading.unproven.join(', ')}`],
  ]
}

function currentGeneration(workers: Pick<WorkerRepository, 'recorded'>): string | null {
  const handed = workers.recorded(WORKER_STARTED).map(each => each.payload.generation).filter(generation => typeof generation === 'string' && generation !== UNHANDED)
  return (handed.at(-1) as string | undefined) ?? null
}

export function generationsEnded(workers: HandoverWorkers, ts: string, lives: Lives | null): string[] {
  if (lives === null)
    return []
  const current = currentGeneration(workers)
  const ended = new Set(workers.recorded(GENERATION_ENDED).map(each => each.payload.generation))
  const processes = [...workers.recordedWorkers(), ...workers.childrenNotEnded()]
  const living = new Set(processes.filter(lives).map(each => each.generation))
  const over = [...new Set(processes.map(each => each.generation))].filter(generation => generation !== current && generation !== UNHANDED && !ended.has(generation) && !living.has(generation))
  for (const generation of over)
    workers.append({ ts, type: GENERATION_ENDED, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${GENERATION_ENDED}:${generation}`, payload: { generation }, legacy: false })
  return over
}

export function overdueInlineWorkers(workers: Pick<WorkerRepository, 'recorded' | 'recordedWorkers'>, nowMs: number, lives: Lives | null): RunningProcess[] {
  if (lives === null)
    return []
  const byName = new Map(workers.recordedWorkers().map(worker => [worker.worker, worker]))
  return workers.recorded(WORKER_RETIRING).flatMap(({ ts, payload }) => {
    const worker = byName.get(String(payload.worker))
    const overdue = INLINE_WORKERS.includes(String(payload.node)) && nowMs - Date.parse(ts) >= DRAIN_LIMIT_MS
    return overdue && worker !== undefined && lives(worker) ? [{ pid: worker.pid, args: worker.worker }] : []
  })
}

export interface SupersededProcess {
  node: string
  pid: number
  generation: string
  workers: readonly BusWorkerIdentity[]
}

const nodeOf = (worker: string): string => worker.split(':')[1] ?? ''

function heldQueueClaims(workers: Pick<WorkerRepository, 'recorded'>, handed: string | null): Set<string> {
  if (handed === null)
    return new Set()
  return new Set(workers.recorded(BOARD_ALARM).filter(({ payload }) => payload.reason === QUEUE_HELD && payload.cause === handed && typeof payload.worker === 'string').map(({ payload }) => String(payload.worker)))
}

export function supersededProcesses(workers: HandoverWorkers, lives: Lives | null, handed: string | null = null, self: number = process.pid): SupersededProcess[] {
  if (lives === null)
    return []
  const living = workers.recordedWorkers().filter(worker => (WORKERS as readonly string[]).includes(nodeOf(worker.worker)) && worker.pid !== self && lives(worker))
  const claimed = heldQueueClaims(workers, handed)
  const handedRuns = handed !== null && workers.generationStartedAt(handed) !== null
  const outOfHand = (worker: BusWorkerIdentity): boolean => handedRuns && worker.generation !== handed && worker.generation !== UNHANDED && workers.codeHandedSinceStart(nodeOf(worker.worker), worker)
  const newest = new Map(living.map(worker => [nodeOf(worker.worker), worker.pid]))
  const superseded = living.filter(worker => newest.get(nodeOf(worker.worker)) !== worker.pid || ((claimed.has(worker.worker) || outOfHand(worker)) && worker.generation !== handed))
  const byProcess = new Map<number, BusWorkerIdentity[]>()
  for (const worker of superseded)
    byProcess.set(worker.pid, [...byProcess.get(worker.pid) ?? [], worker])
  return [...byProcess.values()].map(held => ({ node: nodeOf(held[0]!.worker), pid: held[0]!.pid, generation: held[0]!.generation, workers: held }))
}

export class GenerationHandover {
  constructor(private readonly workers: HandoverWorkers, private readonly livesNow: LivesNow, private readonly now: () => number, private readonly stop: (running: RunningProcess) => Promise<void>, private readonly handed: () => string | null) {}

  async step(): Promise<string[]> {
    const lines: string[] = []
    for (const running of overdueInlineWorkers(this.workers, this.now(), this.livesNow())) {
      await this.stop(running)
      lines.push(`${PREFIX}the retiring worker pid ${running.pid} still ran its inline task ${DRAIN_LIMIT_MS / 60_000} min after it began to retire; stopped it with signal.sent why ${DRAIN_WHY}, and its lease is not freed as an expiry`)
    }
    for (const superseded of supersededProcesses(this.workers, this.livesNow(), this.handed()))
      lines.push(...await this.handOver(superseded))
    const ended = generationsEnded(this.workers, new Date(this.now()).toISOString(), this.livesNow())
    return [...lines, ...ended.map(generation => `${PREFIX}every process registered under generation ${generation} has ended; ${GENERATION_ENDED} is recorded as its summary`)]
  }

  private async handOver(superseded: SupersededProcess): Promise<string[]> {
    const { node, pid, generation, workers } = superseded
    const held = workers.flatMap(worker => this.workers.leasedBy(worker.worker))
    if (held.length > 0) {
      const retiring = workers.every(worker => this.workers.leasedBy(worker.worker).length === 0 || this.workers.isRetiring(worker.worker))
      const rounds = retiring ? [] : this.workers.retireHolders(new Date(this.now()).toISOString(), { node, pids: [pid], sha: this.handed() ?? UNHANDED, from: generation })
      return rounds.length === 0 ? [] : [`${PREFIX}the ${node} process pid ${pid} of generation ${generation} runs beside a newer ${node} process and holds ${rounds.join(', ')}; it takes no new lease, finishes what it holds and is stopped once it holds nothing`]
    }
    await this.stop({ pid, args: workers[0]!.worker })
    const confirmed = !workers.some(worker => this.livesNow()?.(worker) ?? true)
    return [confirmed
      ? `${PREFIX}the ${node} process pid ${pid} of generation ${generation} ran beside a newer ${node} process and held no lease; stopped it with signal.sent why ${DRAIN_WHY}, and its exit is confirmed`
      : `${PREFIX}the ${node} process pid ${pid} of generation ${generation} ran beside a newer ${node} process and held no lease; it was signalled and its exit is not confirmed yet, so it is stopped again on the next tick`]
  }
}
