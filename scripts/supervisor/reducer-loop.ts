import type { BusReduceCount, BusSupervisorDb } from '../core/ports/bus-contract.js'
import type { EventsWaker, ReducerRecords } from '../core/repositories/bus-run-repository.js'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { builtEntry } from '../core/layout/built-entry.js'

export const REDUCER_PERIOD_MS = 2_000
export const REDUCER_PREFIX = '[bus:reducer] '
export const REDUCER_LOOP_BUS_PATH = 'reducerLoopBusPath'
export const REDUCER_LOOP_PERIOD = 'reducerLoopPeriodMs'
export const REDUCER_LOOP_HOME = 'reducerLoopHome'
export const REDUCER_PASS_DONE = 'reducer.pass.done'
export const REDUCER_THREAD = 'scripts/supervisor/reducer-thread-root.ts'

export type LockedBus = Pick<BusSupervisorDb<unknown>, 'isLocked' | 'lockedText'>

export function reducerThreadBeside(module: string): URL {
  return builtEntry(new URL(`./${path.posix.basename(REDUCER_THREAD)}`, module), module).url
}

const NOTHING_REDUCED: BusReduceCount = { applied: 0, rejected: 0 }

export class ReducerPass {
  private lastReducedMs: number | null = null
  private lastPassMs: number | null = null
  private seenThrough: number | null = null
  private notifiedThrough: number | null = null

  constructor(private readonly records: ReducerRecords, private readonly clock: () => Date, private readonly requests: () => void = () => {}, private readonly quietMs: number = 0, private readonly notify: (through: number) => void = () => {}) {}

  run(): BusReduceCount {
    const head = this.records.lastEventId()
    const nowMs = this.clock().getTime()
    if (head === this.seenThrough && this.lastPassMs !== null && nowMs - this.lastPassMs < this.quietMs)
      return NOTHING_REDUCED
    const count = this.fullPass()
    const reduced = this.records.reducedThrough()
    if (reduced !== this.notifiedThrough)
      this.notify(reduced)
    this.notifiedThrough = reduced
    this.lastPassMs = nowMs
    this.seenThrough = this.records.lastEventId()
    return count
  }

  private fullPass(): BusReduceCount {
    const beforeRequests = this.records.reduce()
    this.requests()
    const now = this.clock()
    const through = this.records.lastEventId()
    const afterRequests = this.records.reduce()
    const both = { applied: beforeRequests.applied + afterRequests.applied, rejected: beforeRequests.rejected + afterRequests.rejected }
    if (this.recordsReduced(both, now.getTime())) {
      this.records.recordReduced(now.toISOString(), through, both)
      this.lastReducedMs = now.getTime()
    }
    return both
  }

  private recordsReduced(count: BusReduceCount, nowMs: number): boolean {
    if (count.applied + count.rejected > 0 || this.lastReducedMs === null)
      return true
    return nowMs - this.lastReducedMs >= this.quietMs
  }
}

export function reducedLine(count: BusReduceCount): string {
  return `${REDUCER_PREFIX}reduced: applied ${count.applied}, rejected ${count.rejected}`
}

export function lockedLine(bus: Pick<LockedBus, 'lockedText'>, periodMs: number): string {
  return `${REDUCER_PREFIX}the reducer pass hit ${bus.lockedText}; it is retried in ${periodMs / 1000} s`
}

export class ReducerLoop {
  constructor(private readonly bus: LockedBus, private readonly pass: { run: () => BusReduceCount }, private readonly periodMs: number = REDUCER_PERIOD_MS) {}

  step(): string[] {
    try {
      const count = this.pass.run()
      return count.applied + count.rejected > 0 ? [reducedLine(count)] : []
    }
    catch (error) {
      if (!this.bus.isLocked(error))
        throw error
      return [lockedLine(this.bus, this.periodMs)]
    }
  }
}

export interface StartedReducerLoop {
  failure: () => Error | null
  stop: () => Promise<void>
}

export type ReducerLoopSpawn = (entry: URL, workerData: Record<string, unknown>) => { on: (event: 'error', listener: (error: Error) => void) => unknown, terminate: () => Promise<unknown> }

export function startReducerLoop(busPath: string, home: string, periodMs: number = REDUCER_PERIOD_MS, spawn: ReducerLoopSpawn = (entry, workerData) => new Worker(entry, { workerData })): StartedReducerLoop {
  let failed: Error | null = null
  const worker = spawn(reducerThreadBeside(import.meta.url), { [REDUCER_LOOP_BUS_PATH]: busPath, [REDUCER_LOOP_PERIOD]: periodMs, [REDUCER_LOOP_HOME]: home })
  worker.on('error', (error) => {
    failed = error
    console.error(`${REDUCER_PREFIX}${error.message.split('\n')[0]}`)
  })
  return {
    failure: () => failed,
    stop: async () => void await worker.terminate(),
  }
}

export function eventsNotifier(waker: EventsWaker, busPath: string, log: (line: string) => void): (through: number) => void {
  return waker.wakingEventsNotifier((through) => {
    try {
      waker.writeEventsStamp(busPath, through)
    }
    catch (error) {
      log(`${REDUCER_PREFIX}the events stamp beside ${busPath} was not written (${error instanceof Error ? error.message.split('\n')[0] : String(error)}); idle nodes wake on their minute tick until it is`)
    }
  })
}
