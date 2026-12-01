import { ANSWER_STEP, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_SESSION_ENDED, CARD_STARTED, MERGE_DONE } from '../core/events.js'

export interface OverheadEvent {
  type: string
  ts: string
  data: Record<string, unknown> | null
}

export interface CardOverhead {
  workMs: number
  pipelineMs: number
  totalMs: number
  endedAt: string | null
}

export interface CardOverheadRow extends CardOverhead {
  card: number
  shape: string
}

export interface ShapeDay {
  day: string
  shape: string
  cards: number
  workMs: number
  pipelineMs: number
  totalMs: number
}

export interface OverheadReading {
  cards: CardOverheadRow[]
  days: ShapeDay[]
}

export interface OverheadWarning {
  level: 'amber'
  text: string
}

export const SESSION_OPENS: readonly string[] = [CARD_STARTED, CARD_CONTINUED]
export const SESSION_ENDS: readonly string[] = [CARD_SESSION_ENDED]
export const CARD_ENDS: readonly string[] = [MERGE_DONE, CARD_CLOSED, CARD_DROPPED]
export const OVERHEAD_EVENTS: readonly string[] = [...SESSION_OPENS, ...SESSION_ENDS, ANSWER_STEP, ...CARD_ENDS]
export const PIPELINE_OVER_WORK = 2
export const UNKNOWN_SHAPE = 'unknown'
const SECOND_MS = 1_000
const MINUTE_MS = 60_000
const DAY_CHARS = 10
const SHAPE_ON_CARD_LINE = /\[([^\]]+)\]/

function stepMs(event: OverheadEvent): number {
  const seconds = event.data?.seconds
  return typeof seconds === 'number' && seconds > 0 ? seconds * SECOND_MS : 0
}

interface Tally {
  workMs: number
  openAt: number | null
  end: OverheadEvent | null
}

function tallyFrom(events: readonly OverheadEvent[], startMs: number): Tally {
  const tally: Tally = { workMs: 0, openAt: null, end: null }
  for (const event of events) {
    const at = Date.parse(event.ts)
    if (Number.isNaN(at) || at < startMs)
      continue
    if (CARD_ENDS.includes(event.type)) {
      tally.end = event
      return tally
    }
    if (SESSION_OPENS.includes(event.type) && tally.openAt === null) {
      tally.openAt = at
    }
    else if (SESSION_ENDS.includes(event.type) && tally.openAt !== null) {
      tally.workMs += at - tally.openAt
      tally.openAt = null
    }
    else if (event.type === ANSWER_STEP) {
      tally.workMs += stepMs(event)
    }
  }
  return tally
}

function latestRun(events: readonly OverheadEvent[]): readonly OverheadEvent[] {
  let runFrom = 0
  let ended = false
  events.forEach((event, index) => {
    if (CARD_ENDS.includes(event.type)) {
      ended = true
    }
    else if (event.type === CARD_STARTED && ended) {
      runFrom = index
      ended = false
    }
  })
  return events.slice(runFrom)
}

export function overheadOf(cardEvents: readonly OverheadEvent[], nowMs: number): CardOverhead | null {
  const events = latestRun(cardEvents)
  const start = events.find(event => SESSION_OPENS.includes(event.type) && !Number.isNaN(Date.parse(event.ts)))
  if (start === undefined)
    return null
  const startMs = Date.parse(start.ts)
  const tally = tallyFrom(events, startMs)
  const endMs = tally.end === null ? nowMs : Date.parse(tally.end.ts)
  const openWorkMs = tally.openAt === null ? 0 : Math.max(0, endMs - tally.openAt)
  const totalMs = Math.max(0, endMs - startMs)
  const workMs = Math.min(totalMs, tally.workMs + openWorkMs)
  return { workMs, pipelineMs: totalMs - workMs, totalMs, endedAt: tally.end?.ts ?? null }
}

export function shapeOf(cardText: unknown): string {
  if (typeof cardText !== 'string')
    return UNKNOWN_SHAPE
  return SHAPE_ON_CARD_LINE.exec(cardText.split('\n', 1)[0] ?? '')?.[1] ?? UNKNOWN_SHAPE
}

export function minutesOf(ms: number): number {
  return Math.round(ms / MINUTE_MS)
}

export function pipelineOverWork(overhead: CardOverhead): boolean {
  return overhead.pipelineMs > PIPELINE_OVER_WORK * overhead.workMs
}

export function overheadWarningText(row: CardOverheadRow): string {
  return `#${row.card} pipeline ${minutesOf(row.pipelineMs)} min is over ${PIPELINE_OVER_WORK} × its work ${minutesOf(row.workMs)} min (total ${minutesOf(row.totalMs)} min) · telemetry only, nothing waits on it`
}

export function overheadWarnings(rows: readonly CardOverheadRow[]): OverheadWarning[] {
  return rows.filter(pipelineOverWork).map(row => ({ level: 'amber', text: overheadWarningText(row) }))
}

export function shapeDays(rows: readonly CardOverheadRow[]): ShapeDay[] {
  const days = new Map<string, ShapeDay>()
  for (const row of rows) {
    if (row.endedAt === null)
      continue
    const day = row.endedAt.slice(0, DAY_CHARS)
    const key = `${day} ${row.shape}`
    const sum = days.get(key) ?? { day, shape: row.shape, cards: 0, workMs: 0, pipelineMs: 0, totalMs: 0 }
    days.set(key, { ...sum, cards: sum.cards + 1, workMs: sum.workMs + row.workMs, pipelineMs: sum.pipelineMs + row.pipelineMs, totalMs: sum.totalMs + row.totalMs })
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day) || a.shape.localeCompare(b.shape))
}
