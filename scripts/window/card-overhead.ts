import { ANSWER_STEP, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_OBSERVED, REVIEW_RECORDED } from '../core/events.js'

export interface OverheadEvent {
  type: string
  ts: string
  data: Record<string, unknown> | null
}

export interface OverheadParts {
  workMs: number
  gatesMs: number
  reviewMs: number
  answerMs: number
  waitMs: number
  ciMs: number
}

export interface OverheadTotals extends OverheadParts {
  pipelineMs: number
  totalMs: number
}

export interface CardOverhead extends OverheadTotals {
  endedAt: string | null
}

export interface CardOverheadRow extends CardOverhead {
  card: number
  shape: string
}

export interface ShapeDay extends OverheadTotals {
  day: string
  shape: string
  cards: number
  normMs: number | null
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
export const WAIT_CLOSES: readonly string[] = [OWNER_WAIT_CLOSED]
export const CI_READINGS: readonly string[] = [PR_OBSERVED]
export const OVERHEAD_EVENTS: readonly string[] = [...SESSION_OPENS, ...SESSION_ENDS, ANSWER_STEP, GATE_RUN, REVIEW_RECORDED, OWNER_WAIT_OPENED, ...CARD_ENDS]
export const PIPELINE_OVER_WORK = 2
export const UNKNOWN_SHAPE = 'unknown'
const SECOND_MS = 1_000
const MINUTE_MS = 60_000
const DAY_CHARS = 10
const SHAPE_ON_CARD_LINE = /\[([^\]]+)\]/
const CI_RUNNING = 'pending'
export const NORM_MS_BY_SIZE: ReadonlyMap<string, number> = new Map([['XS', 15 * MINUTE_MS], ['S', 30 * MINUTE_MS]])
const SHAPE_SEPARATOR = '/'

function positive(value: unknown): number {
  return typeof value === 'number' && value > 0 ? value : 0
}

function secondsOf(event: OverheadEvent): number {
  return positive(event.data?.seconds) * SECOND_MS
}

function timeOf(event: OverheadEvent): number {
  return Date.parse(event.ts)
}

interface Span {
  startMs: number
  endMs: number
}

interface Tally {
  sessionMs: number
  ownGatesMs: number
  gatesMs: number
  reviewMs: number
  answerMs: number
  openAt: number | null
  end: OverheadEvent | null
}

function addStep(tally: Tally, event: OverheadEvent): void {
  if (event.type === GATE_RUN) {
    tally.gatesMs += secondsOf(event)
    if (tally.openAt !== null)
      tally.ownGatesMs += secondsOf(event)
  }
  else if (event.type === ANSWER_STEP) {
    tally.answerMs += secondsOf(event)
  }
  else if (event.type === REVIEW_RECORDED) {
    tally.reviewMs += positive(event.data?.review_ms)
  }
}

function tallyFrom(events: readonly OverheadEvent[], startMs: number): Tally {
  const tally: Tally = { sessionMs: 0, ownGatesMs: 0, gatesMs: 0, reviewMs: 0, answerMs: 0, openAt: null, end: null }
  for (const event of events) {
    const at = timeOf(event)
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
      tally.sessionMs += at - tally.openAt
      tally.openAt = null
    }
    addStep(tally, event)
  }
  return tally
}

function clippedMs(fromMs: number, toMs: number, span: Span): number {
  return Math.max(0, Math.min(toMs, span.endMs) - Math.max(fromMs, span.startMs))
}

function ownerWaitsMs(events: readonly OverheadEvent[], span: Span): number {
  const closedAt = new Map<unknown, number>()
  for (const event of events) {
    if (WAIT_CLOSES.includes(event.type) && !closedAt.has(event.data?.id))
      closedAt.set(event.data?.id, timeOf(event))
  }
  return events.filter(event => event.type === OWNER_WAIT_OPENED && !Number.isNaN(timeOf(event))).reduce((sum, opened) => {
    const openedAt = timeOf(opened)
    const closed = closedAt.get(opened.data?.id)
    return sum + clippedMs(openedAt, closed === undefined || closed < openedAt ? span.endMs : closed, span)
  }, 0)
}

function ciMs(events: readonly OverheadEvent[], span: Span): number {
  let runningAt: number | null = null
  let sum = 0
  for (const event of events.filter(each => CI_READINGS.includes(each.type) && !Number.isNaN(timeOf(each)))) {
    const running = event.data?.ci === CI_RUNNING
    if (running && runningAt === null) {
      runningAt = timeOf(event)
    }
    else if (!running && runningAt !== null) {
      sum += clippedMs(runningAt, timeOf(event), span)
      runningAt = null
    }
  }
  return runningAt === null ? sum : sum + clippedMs(runningAt, span.endMs, span)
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
  const start = events.find(event => SESSION_OPENS.includes(event.type) && !Number.isNaN(timeOf(event)))
  if (start === undefined)
    return null
  const startMs = timeOf(start)
  const tally = tallyFrom(events, startMs)
  const span = { startMs, endMs: tally.end === null ? nowMs : timeOf(tally.end) }
  const openSessionMs = tally.openAt === null ? 0 : Math.max(0, span.endMs - tally.openAt)
  const totalMs = Math.max(0, span.endMs - startMs)
  const workMs = Math.min(totalMs, Math.max(0, tally.sessionMs + openSessionMs - tally.ownGatesMs))
  const waitMs = ownerWaitsMs(events, span)
  const ci = ciMs(events, span)
  const pipelineMs = Math.min(totalMs, tally.gatesMs + tally.reviewMs + tally.answerMs + waitMs + ci)
  return { workMs, gatesMs: tally.gatesMs, reviewMs: tally.reviewMs, answerMs: tally.answerMs, waitMs, ciMs: ci, pipelineMs, totalMs, endedAt: tally.end?.ts ?? null }
}

export function shapeOf(cardText: unknown): string {
  if (typeof cardText !== 'string')
    return UNKNOWN_SHAPE
  return SHAPE_ON_CARD_LINE.exec(cardText.split('\n', 1)[0] ?? '')?.[1] ?? UNKNOWN_SHAPE
}

export function normMsOf(shape: string): number | null {
  const size = shape.split(SHAPE_SEPARATOR).find(part => NORM_MS_BY_SIZE.has(part))
  return size === undefined ? null : NORM_MS_BY_SIZE.get(size) ?? null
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

function emptyDay(day: string, shape: string): ShapeDay {
  return { day, shape, cards: 0, normMs: normMsOf(shape), workMs: 0, gatesMs: 0, reviewMs: 0, answerMs: 0, waitMs: 0, ciMs: 0, pipelineMs: 0, totalMs: 0 }
}

function summed(sum: OverheadTotals, row: OverheadTotals): OverheadTotals {
  return {
    workMs: sum.workMs + row.workMs,
    gatesMs: sum.gatesMs + row.gatesMs,
    reviewMs: sum.reviewMs + row.reviewMs,
    answerMs: sum.answerMs + row.answerMs,
    waitMs: sum.waitMs + row.waitMs,
    ciMs: sum.ciMs + row.ciMs,
    pipelineMs: sum.pipelineMs + row.pipelineMs,
    totalMs: sum.totalMs + row.totalMs,
  }
}

export function shapeDays(rows: readonly CardOverheadRow[]): ShapeDay[] {
  const days = new Map<string, ShapeDay>()
  for (const row of rows) {
    if (row.endedAt === null)
      continue
    const day = row.endedAt.slice(0, DAY_CHARS)
    const key = `${day} ${row.shape}`
    const sum = days.get(key) ?? emptyDay(day, row.shape)
    days.set(key, { ...sum, ...summed(sum, row), cards: sum.cards + 1 })
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day) || a.shape.localeCompare(b.shape))
}
