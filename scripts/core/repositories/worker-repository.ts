import type { DatabaseSync } from 'node:sqlite'
import type { BusCardStart, BusCardTransitions, BusChildStart, BusEventDraft, BusHolderReading, BusLeaseHolders, BusProcessStartOf, BusRetirement, BusWorkerIdentity } from '../ports/bus-contract.js'
import { UNHANDED } from '../../ports/bus-process-flags.js'
import { CHILD_ENDED, CHILD_STARTED, WORKER_STARTED } from '../events/events.js'
import { payloadOf } from '../events/stored-event.js'

export type WorkerPort = Pick<BusLeaseHolders, 'appendEvent' | 'matchingEvents' | 'executorModes' | 'recordWorkerIdentity' | 'cardsWithAState' | 'lastStartOfEachCard' | 'leasesHeldBy' | 'expireLeasesHeldBy' | 'judgeHolders' | 'generationStartedAt' | 'codeHandedSinceStart' | 'leasedBy' | 'workerRetiring' | 'retireHolders'>

export type WorkerBus = WorkerPort & Pick<BusLeaseHolders, 'openBus'>

export interface WorkerRecord {
  id: number
  ts: string
  payload: Record<string, unknown>
}

export interface WorkerRepository {
  append: (event: BusEventDraft) => boolean
  recorded: (type: string) => WorkerRecord[]
  recordIdentity: (ts: string, identity: BusWorkerIdentity) => boolean
  recordedWorkers: () => BusWorkerIdentity[]
  childrenNotEnded: () => BusChildStart[]
  cardsWithAState: () => ReadonlyMap<number, string>
  lastStartOfEachCard: (types: readonly string[]) => BusCardStart[]
  leasesHeldBy: (workerKinds: readonly string[]) => string[]
  expireLeasesHeldBy: (cards: BusCardTransitions, ts: string, workerKinds: readonly string[], silentMs: number) => string[]
  judgeHolders: (cards: BusCardTransitions, ts: string, startOf: BusProcessStartOf, silentMs: number) => BusHolderReading
  generationStartedAt: (generation: string) => string | null
  codeHandedSinceStart: (kind: string, holder: { worker: string, generation: string }) => boolean
  leasedBy: (actor: string) => string[]
  isRetiring: (actor: string) => boolean
  retireHolders: (ts: string, retirement: BusRetirement) => string[]
}

export type OpenWorkers = (busPath: string) => WorkerRepository & { close: () => void }

const EVERY_EVENT = Number.MAX_SAFE_INTEGER

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function datable(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function textOr(value: unknown, otherwise: string): string {
  return typeof value === 'string' ? value : otherwise
}

function recorded(db: DatabaseSync, port: WorkerPort, type: string): WorkerRecord[] {
  return port.matchingEvents(db, [type], 0, EVERY_EVENT).flatMap((event) => {
    try {
      return [{ id: event.id, ts: event.ts, payload: payloadOf(event) }]
    }
    catch {
      return []
    }
  })
}

function recordedWorkers(db: DatabaseSync, port: WorkerPort): BusWorkerIdentity[] {
  const latest = new Map<string, BusWorkerIdentity>()
  for (const { payload } of recorded(db, port, WORKER_STARTED)) {
    if (typeof payload.worker !== 'string' || !positive(payload.pid) || !datable(payload.started))
      continue
    const lstart = datable(payload.lstart) ? payload.lstart : payload.started
    latest.set(payload.worker, { worker: payload.worker, pid: payload.pid, started: payload.started, instance: textOr(payload.instance, UNHANDED), generation: textOr(payload.generation, UNHANDED), pgid: positive(payload.pgid) ? payload.pgid : null, lstart })
  }
  return [...latest.values()]
}

const childKey = (instance: unknown, pid: unknown, taskKey: unknown): string => JSON.stringify([instance, pid, taskKey])

function childrenNotEnded(db: DatabaseSync, port: WorkerPort): BusChildStart[] {
  const endedAt = new Map(recorded(db, port, CHILD_ENDED).map(ended => [childKey(ended.payload.instance, ended.payload.pid, ended.payload.task_key), ended.id]))
  return recorded(db, port, CHILD_STARTED).flatMap(({ id, payload }) => {
    const mode = port.executorModes.find(each => each === payload.mode)
    const ended = endedAt.get(childKey(payload.instance, payload.pid, payload.task_key))
    if ((ended !== undefined && ended > id) || mode === undefined || !positive(payload.pid) || !positive(payload.pgid) || !datable(payload.lstart) || typeof payload.instance !== 'string' || typeof payload.task_key !== 'string')
      return []
    return [{ mode, instance: payload.instance, generation: textOr(payload.generation, UNHANDED), pid: payload.pid, pgid: payload.pgid, lstart: payload.lstart, kind: textOr(payload.kind, ''), taskKey: payload.task_key, tree: typeof payload.tree === 'string' ? payload.tree : null }]
  })
}

export function workerRepositoryOf(db: DatabaseSync, port: WorkerPort): WorkerRepository {
  return {
    append: event => port.appendEvent(db, event),
    recorded: type => recorded(db, port, type),
    recordIdentity: (ts, identity) => port.recordWorkerIdentity(db, ts, identity),
    recordedWorkers: () => recordedWorkers(db, port),
    childrenNotEnded: () => childrenNotEnded(db, port),
    cardsWithAState: () => port.cardsWithAState(db),
    lastStartOfEachCard: types => port.lastStartOfEachCard(db, types),
    leasesHeldBy: workerKinds => port.leasesHeldBy(db, workerKinds),
    expireLeasesHeldBy: (cards, ts, workerKinds, silentMs) => port.expireLeasesHeldBy(db, cards, ts, workerKinds, silentMs),
    judgeHolders: (cards, ts, startOf, silentMs) => port.judgeHolders(db, cards, ts, startOf, silentMs),
    generationStartedAt: generation => port.generationStartedAt(db, generation),
    codeHandedSinceStart: (kind, holder) => port.codeHandedSinceStart(db, kind, holder),
    leasedBy: actor => port.leasedBy(db, actor),
    isRetiring: actor => port.workerRetiring(db, actor),
    retireHolders: (ts, retirement) => port.retireHolders(db, ts, retirement),
  }
}

export function workersAt(bus: WorkerBus): OpenWorkers {
  return (busPath) => {
    const db = bus.openBus(busPath)
    return { ...workerRepositoryOf(db, bus), close: () => db.close() }
  }
}
