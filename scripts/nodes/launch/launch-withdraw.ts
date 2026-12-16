import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { LaunchBus, LaunchQueue } from './launch-executor.js'
import { TASK_FAILED, TASK_LEASED, TASK_REQUEUED } from '../../core/events.js'
import { QUEUE_ACTOR, QUEUED, WITHDRAWN } from '../../core/stored-event.js'

export const WITHDRAW_LEGACY_FLAG = '--withdraw-legacy'
export const LEGACY_REASON = 'legacy'

interface WithdrawnRow {
  task_key: string
  queue: LaunchQueue
  card_id: number
  pr: number | null
  head: string | null
  state: string
  lease_gen: number
}

function taskEvent(bus: LaunchBus, ts: string, type: string, row: WithdrawnRow, dedupeKey: string, fields: object): BusEvent {
  const generation = bus.generationOfKey(row.task_key, { queue: row.queue, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined })
  return { ts, type, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey, payload: { task_key: row.task_key, queue: row.queue, ...(generation === undefined ? {} : { generation }), ...fields }, legacy: false }
}

function withdrawn(bus: LaunchBus, db: DatabaseSync, ts: string, row: WithdrawnRow): void {
  const leaseGen = row.lease_gen + 1
  if (row.state === bus.STOPPED)
    bus.appendedAndReduced(db, taskEvent(bus, ts, TASK_REQUEUED, row, `${TASK_REQUEUED}:${row.task_key}:${LEGACY_REASON}:${row.lease_gen}`, {}))
  bus.appendedAndReduced(db, taskEvent(bus, ts, TASK_LEASED, row, `${TASK_LEASED}:${row.task_key}:${leaseGen}`, { lease_gen: leaseGen }))
  bus.appendedAndReduced(db, taskEvent(bus, ts, TASK_FAILED, row, `${TASK_FAILED}:${row.task_key}:${leaseGen}`, { lease_gen: leaseGen, reason: LEGACY_REASON, next: WITHDRAWN }))
}

export function withdrawLegacyLaunchTasks(bus: LaunchBus, db: DatabaseSync, ts: string): string[] {
  const rows = bus.tasksOfQueue(db, 'launch').filter(task => task.state === QUEUED || task.state === bus.STOPPED).sort((a, b) => a.id - b.id) as WithdrawnRow[]
  for (const row of rows)
    bus.inTransaction(db, () => withdrawn(bus, db, ts, row))
  return rows.map(row => row.task_key)
}
