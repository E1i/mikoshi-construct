import type { EventType } from '../../../core/events/events.js'
import type { BusCarriedTree, BusEventDraft, BusProcessStartOf } from '../../../core/ports/bus-contract.js'
import type { EventsOf, ExecutorAlive, HeldByExecutors, HolderStart, Lease, LiveIdentity, Queue, QueuedTask, QueueHolder, RegisteredExecutor, TaskRow } from './names.js'
import type { BusEvent, EventData, JournalRow } from './store.js'
import { generationOf, keyOf, RETRY_AFTER } from './keys.js'
import { CHILD_ENDED, CHILD_STARTED, LEASE_MS, POLICY, QUEUES_IN_THE_CARD_TREE, QUEUES_IN_THE_NODE_PROCESS, SAME_START_WITHIN_MS } from './names.js'
import { dataOf, positiveInteger } from './store.js'

export function leaseUntil(ts: string): string {
  return new Date(Date.parse(ts) + LEASE_MS).toISOString()
}

export function holdsATree(data: EventData): boolean {
  return data.tree !== null && typeof data.tree === 'object' && !Array.isArray(data.tree)
}

export function leaseOf(row: TaskRow, actor: string): Lease {
  return { taskKey: row.task_key, queue: row.queue, cardId: row.card_id, pr: row.pr, head: row.head, leaseGen: row.lease_gen, actor }
}

export function carrying(tree: BusCarriedTree | undefined): { tree?: BusCarriedTree } {
  return tree === undefined ? {} : { tree }
}

export function queueEvent(ts: string, type: EventType, task: QueuedTask, after?: number, fields: EventData = {}): BusEvent {
  const key = keyOf(task)
  return {
    ts,
    type,
    actor: POLICY,
    cardId: task.cardId,
    pr: task.pr ?? null,
    head: task.head ?? null,
    dedupeKey: `${type}:${key}${after === undefined ? '' : `:after-${after}`}`,
    payload: { task_key: key, queue: task.queue, ...(task.generation === undefined ? {} : { generation: task.generation }), ...fields },
    legacy: false,
  }
}

export function leaseEvent(ts: string, type: EventType, actor: string, row: TaskRow, leaseGen: number, fields: EventData = {}, suffix = `:${leaseGen}`): BusEvent {
  return { ts, type, actor, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${type}:${row.task_key}${suffix}`, payload: { task_key: row.task_key, queue: row.queue, ...generationOf(row), lease_gen: leaseGen, ...fields }, legacy: false }
}

export function mustWait(error: unknown): error is Error & { retryAfterSeconds: number } {
  const { taskMustWait, retryAfterSeconds }: EventData = error instanceof Error ? { ...error } : {}
  return taskMustWait === true && typeof retryAfterSeconds === 'number'
}

export function retryAfterSecondsIn(message: string): number | null {
  const seconds = RETRY_AFTER.exec(message)?.[1]
  return seconds === undefined ? null : Number(seconds)
}

export function retryAfterIn(ts: string, context: readonly BusEventDraft[]): string | null {
  for (const { payload } of context) {
    const detail = (payload as EventData | null)?.detail
    const seconds = typeof detail === 'string' ? retryAfterSecondsIn(detail) : null
    if (seconds !== null)
      return new Date(Date.parse(ts) + seconds * 1000).toISOString()
  }
  return null
}

export function nodeProcess(kind: Exclude<Queue, 'restart'>): string {
  return `bus:${kind}`
}

export function renewedByTheSupervisorFor(executorPid: number): string {
  return `worker:supervisor:executor-${executorPid}`
}

export function prTree(pr: number | null): string | null {
  return pr === null ? null : `pr:${pr}`
}

function sameStart(recorded: string, running: string): boolean {
  return Math.abs(Date.parse(recorded) - Date.parse(running)) < SAME_START_WITHIN_MS
}

export function runsNow({ pid, lstart }: { pid: number, lstart: string }, startOf: NonNullable<LiveIdentity>): boolean {
  const running = startOf(pid)
  return running !== null && sameStart(lstart, running.lstart)
}

export function aliveBy(startOf: LiveIdentity): ExecutorAlive {
  return startOf === undefined ? undefined : executor => runsNow(executor, startOf)
}

export type HolderJudgement = 'freed' | 'hung' | 'unproven' | 'renewed' | 'returned'

export function startIn(data: EventData | undefined): HolderStart | null {
  const { pid, started } = data ?? {}
  return typeof pid === 'number' && positiveInteger(pid) && typeof started === 'string' && !Number.isNaN(Date.parse(started)) ? { pid, started } : null
}

export function standingOf(start: HolderStart | null, startOf: BusProcessStartOf): 'alive' | 'dead' | 'unproven' {
  const running = start === null ? null : startOf(start.pid)
  if (running === null || running.state === 'unreadable')
    return 'unproven'
  return running.state === 'running' && sameStart(start!.started, running.started) ? 'alive' : 'dead'
}

function executorIn(data: EventData): RegisteredExecutor | null {
  const { mode, instance, pid, lstart, kind, task_key: key, tree } = data
  const readable = typeof pid === 'number' && typeof lstart === 'string' && typeof key === 'string'
  return readable ? { mode: String(mode), instance: String(instance), pid, lstart, kind: String(kind), taskKey: key, tree: typeof tree === 'string' ? tree : null } : null
}

function unendedExecutors(events: EventsOf): RegisteredExecutor[] {
  const unended = new Map<string, RegisteredExecutor>()
  for (const event of events([CHILD_STARTED, CHILD_ENDED])) {
    const data = dataOf(event.payload) ?? {}
    const run = JSON.stringify([data.instance, data.pid, data.task_key])
    const executor = event.type === CHILD_STARTED ? executorIn(data) : null
    if (executor === null)
      unended.delete(run)
    else
      unended.set(run, executor)
  }
  return [...unended.values()]
}

function namedInKey(key: string, part: number): number[] {
  const named = Number(key.split(':')[part])
  return positiveInteger(named) ? [named] : []
}

export function heldByLiveExecutors(events: EventsOf, alive: ExecutorAlive): HeldByExecutors {
  const live = unendedExecutors(events).filter(executor => alive === undefined || alive(executor))
  const ofQueues = (queues: readonly string[]): RegisteredExecutor[] => live.filter(executor => queues.includes(executor.kind))
  return {
    tasks: live.map(executor => executor.taskKey),
    cards: ofQueues(QUEUES_IN_THE_CARD_TREE).filter(executor => executor.tree !== null).flatMap(executor => namedInKey(executor.taskKey, 1)),
    prs: ofQueues(QUEUES_IN_THE_NODE_PROCESS).flatMap(executor => namedInKey(executor.taskKey, 2)),
  }
}

export function holderIn(event: JournalRow): QueueHolder {
  const { pid, lstart, started, generation } = event.data
  return { worker: event.actor ?? '', pid: Number(pid), lstart: String(lstart ?? started ?? ''), generation: String(generation ?? '') }
}

export function processEvent(ts: string, type: EventType, actor: string, key: string, payload: EventData): BusEvent {
  return { ts, type, actor, cardId: null, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false }
}

export function heldElsewhere(row: TaskRow, held: HeldByExecutors): boolean {
  return held.tasks.includes(row.task_key)
    || (QUEUES_IN_THE_CARD_TREE.includes(row.queue) && held.cards.includes(row.card_id))
    || (QUEUES_IN_THE_NODE_PROCESS.includes(row.queue) && row.pr !== null && held.prs.includes(row.pr))
}

export function byGrant(firstCards: readonly number[]): (a: TaskRow, b: TaskRow) => number {
  const ranks = (row: TaskRow): number[] => [
    row.task_key.startsWith(`${row.queue}:${row.card_id}:owner-`) ? 0 : 1,
    firstCards.includes(row.card_id) ? 0 : 1,
    row.queue === 'review' ? row.event_id : row.id,
  ]
  return (a, b) => ranks(a).map((rank, at) => rank - ranks(b)[at]!).find(difference => difference !== 0) ?? 0
}

export class FakeStaleLease extends Error {}
