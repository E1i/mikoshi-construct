import { TASK_FAILED, TASK_LEASED, TASK_WITHDRAWN } from '../events/events.js'

export interface EventOnHead {
  id: number
  type: string
  pr: number | null
  head: string | null
  data: Record<string, unknown> | null
}

export interface RestoredStatus {
  pr: number
  head: string
  step: string
  state: string
}

export const TASK_ENDS = [TASK_FAILED, TASK_WITHDRAWN] as const

export function isTaskEnd(type: string): boolean {
  return (TASK_ENDS as readonly string[]).includes(type)
}

export function isWithdrawal(end: EventOnHead, withdrawnNext: string): boolean {
  return end.type === TASK_WITHDRAWN || (end.type === TASK_FAILED && end.data?.next === withdrawnNext)
}

export function sourceIdsOf(statusSets: readonly EventOnHead[]): number[] {
  return statusSets.map(set => set.data?.event_id).filter((id): id is number => typeof id === 'number')
}

function isSetByTheLease(set: EventOnHead, sources: ReadonlyMap<number, EventOnHead>, taskKey: string): boolean {
  const source = sources.get(Number(set.data?.event_id))
  return source?.type === TASK_LEASED && source.data?.task_key === taskKey
}

export function statusTheWithdrawalRestores(end: EventOnHead, withdrawnNext: string, statusSetsOnHead: readonly EventOnHead[], sources: readonly EventOnHead[]): RestoredStatus | null {
  const taskKey = end.data?.task_key
  if (!isWithdrawal(end, withdrawnNext) || end.pr === null || end.head === null || typeof taskKey !== 'string')
    return null
  const byId = new Map(sources.map(source => [source.id, source]))
  const ordered = [...statusSetsOnHead].sort((a, b) => a.id - b.id)
  const last = ordered.at(-1)
  if (last === undefined || !isSetByTheLease(last, byId, taskKey))
    return null
  const before = ordered.filter(set => !isSetByTheLease(set, byId, taskKey)).at(-1)
  if (before === undefined || typeof before.data?.step !== 'string' || typeof before.data.state !== 'string')
    return null
  return { pr: end.pr, head: end.head, step: before.data.step, state: before.data.state }
}
