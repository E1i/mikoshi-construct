import type { CompletionRow, CountedTask, OpenWindowCounts, WindowCountRepository } from '../core/repositories/window-board-repository.js'
import { TSX_COMMAND } from '../core/command-registry/owner-commands.js'
import { CARD_CLOSED, MERGE_DONE, NODE_DETECTED, REVIEW_RECORDED, UPDATE_DONE } from '../core/events/events.js'
import { FACTORY_RUNTIME } from '../core/layout/factory-paths.js'

export const PREFIX = '[bus:window] '
export const COMPLETION_OF = { merge: MERGE_DONE, update: UPDATE_DONE, close: CARD_CLOSED, review: REVIEW_RECORDED } as const
export const USAGE = `usage: ${TSX_COMMAND} ${FACTORY_RUNTIME.busWindow} <${Object.keys(COMPLETION_OF).join('|')}>`

const DETECTED_OUTCOMES = new Set(['already', 'queued'])
const DETECTED_VIA = 'event'

export type WindowQueue = keyof typeof COMPLETION_OF

interface KeyInRun {
  key: string
  completion: number
  detected: number
  tasks: number
}

interface OneSidedTick {
  id: number
  only_node: string[]
  only_derive: string[]
}

export interface WindowCount {
  queue: WindowQueue
  run: KeyInRun[]
  stop: { id: number, cardId: number | null, why: string } | null
  ticks: number
  oneSided: OneSidedTick[]
}

function isWindowQueue(value: string | undefined): value is WindowQueue {
  return value !== undefined && Object.hasOwn(COMPLETION_OF, value)
}

function tasksOf(queued: readonly CountedTask[], completion: CompletionRow): string[] {
  return queued.filter(task => task.card_id === completion.card_id && task.pr === completion.pr && task.head === completion.head).sort((a, b) => a.id - b.id).map(task => task.task_key)
}

function liveDetectionBefore(counts: WindowCountRepository, queue: WindowQueue, key: string, before: number): number | null {
  const row = counts.detectionBefore(queue, key, before)
  if (row === null)
    return null
  const payload = (row.data ?? {}) as { key?: unknown, via?: unknown, outcome?: unknown }
  return payload.key === key && payload.via === DETECTED_VIA && typeof payload.outcome === 'string' && DETECTED_OUTCOMES.has(payload.outcome) ? row.id : null
}

function keyOfCompletion(counts: WindowCountRepository, queue: WindowQueue, queued: readonly CountedTask[], completion: CompletionRow): KeyInRun | string {
  const tasks = tasksOf(queued, completion)
  if (tasks.length !== 1)
    return `${tasks.length} ${queue} tasks for card ${completion.card_id ?? '-'} pr ${completion.pr ?? '-'} head ${completion.head ?? '-'}, not one`
  const key = tasks[0]!
  const detected = liveDetectionBefore(counts, queue, key, completion.id)
  return detected === null ? `no live ${NODE_DETECTED} by ${key} via ${DETECTED_VIA} before it` : { key, completion: completion.id, detected, tasks: tasks.length }
}

function equivalenceTicks(counts: WindowCountRepository, queue: WindowQueue, since: number): { ticks: number, oneSided: OneSidedTick[] } {
  const rows = counts.equivalenceTicksOf(queue, since)
  const oneSided = rows.map((row) => {
    const fields = row.fields as Partial<Omit<OneSidedTick, 'id'>>
    return { id: row.id, only_node: fields.only_node ?? [], only_derive: fields.only_derive ?? [] }
  }).filter(tick => tick.only_node.length > 0 || tick.only_derive.length > 0)
  return { ticks: rows.length, oneSided }
}

export function windowOf(counts: WindowCountRepository, queue: WindowQueue): WindowCount {
  const completions = counts.completionsNewestFirst(COMPLETION_OF[queue])
  const queued = counts.tasksOf(queue)
  const run: KeyInRun[] = []
  let stop: WindowCount['stop'] = null
  for (const completion of completions) {
    const found = keyOfCompletion(counts, queue, queued, completion)
    if (typeof found === 'string') {
      stop = { id: Number(completion.id), cardId: completion.card_id === null ? null : Number(completion.card_id), why: found }
      break
    }
    run.push(found)
  }
  const since = run.length === 0 ? null : Math.min(...run.map(entry => entry.detected))
  return { queue, run, stop, ...(since === null ? { ticks: 0, oneSided: [] } : equivalenceTicks(counts, queue, since)) }
}

function sides(tick: OneSidedTick): string {
  return [tick.only_node.length > 0 ? `only node ${tick.only_node.join(', ')}` : null, tick.only_derive.length > 0 ? `only derive ${tick.only_derive.join(', ')}` : null].filter(side => side !== null).join('; ')
}

export function windowLines(count: WindowCount): string[] {
  const since = count.run.length === 0 ? null : Math.min(...count.run.map(entry => entry.detected))
  return [
    `${count.queue}: N ${count.run.length}`,
    count.stop === null ? 'stop: none, every completion is in the run' : `stop: bus id ${count.stop.id} card ${count.stop.cardId === null ? '-' : `#${count.stop.cardId}`}: ${count.stop.why}`,
    ...count.run.map(entry => `key ${entry.key} · tasks ${entry.tasks} · detected bus id ${entry.detected} · done bus id ${entry.completion}`),
    since === null
      ? 'equivalence: no run, no ticks read'
      : `equivalence: ${count.ticks} ticks since bus id ${since}, ${count.oneSided.length === 0 ? 'none with a key on one side only' : `with a key on one side only: ${count.oneSided.map(tick => `bus id ${tick.id} (${sides(tick)})`).join(', ')}`}`,
  ].map(line => `${PREFIX}${line}`)
}

export function main(open: OpenWindowCounts, argv: readonly string[], busPath: string): number {
  const queue = argv[0]
  if (!isWindowQueue(queue)) {
    console.error(`${PREFIX}${USAGE}`)
    return 1
  }
  const counts = open(busPath)
  try {
    console.log(windowLines(windowOf(counts, queue)).join('\n'))
    return 0
  }
  finally {
    counts.close()
  }
}
