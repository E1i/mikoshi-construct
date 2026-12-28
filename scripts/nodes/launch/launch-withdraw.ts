import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { LaunchQueue } from './launch-executor.js'
import { TASK_FAILED, TASK_LEASED, TASK_REQUEUED } from '../../core/events/events.js'
import { QUEUE_ACTOR, QUEUED, WITHDRAWN } from '../../core/events/stored-event.js'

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

function taskEvent(launches: LaunchRepository, ts: string, type: string, row: WithdrawnRow, dedupeKey: string, fields: object): BusEvent {
  const generation = launches.generationOfKey(row.task_key, { queue: row.queue, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined })
  return { ts, type, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey, payload: { task_key: row.task_key, queue: row.queue, ...(generation === undefined ? {} : { generation }), ...fields }, legacy: false }
}

function withdrawn(launches: LaunchRepository, ts: string, row: WithdrawnRow): void {
  const leaseGen = row.lease_gen + 1
  if (row.state === launches.stoppedState)
    launches.appendReduced(taskEvent(launches, ts, TASK_REQUEUED, row, `${TASK_REQUEUED}:${row.task_key}:${LEGACY_REASON}:${row.lease_gen}`, {}))
  launches.appendReduced(taskEvent(launches, ts, TASK_LEASED, row, `${TASK_LEASED}:${row.task_key}:${leaseGen}`, { lease_gen: leaseGen }))
  launches.appendReduced(taskEvent(launches, ts, TASK_FAILED, row, `${TASK_FAILED}:${row.task_key}:${leaseGen}`, { lease_gen: leaseGen, reason: LEGACY_REASON, next: WITHDRAWN }))
}

export function withdrawLegacyLaunchTasks(launches: LaunchRepository, ts: string): string[] {
  const rows = launches.tasksOfQueue('launch').filter(task => task.state === QUEUED || task.state === launches.stoppedState).sort((a, b) => a.id - b.id) as WithdrawnRow[]
  for (const row of rows)
    launches.inTransaction(() => withdrawn(launches, ts, row))
  return rows.map(row => row.task_key)
}
