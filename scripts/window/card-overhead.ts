import { ANSWER_STEP, CARD_ADMITTED, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, PR_OPENED, REVIEW_RECORDED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../core/events/events.js'

export interface OverheadEvent {
  type: string
  ts: string
  data: Record<string, unknown> | null
}

export interface LedgerEvent extends OverheadEvent {
  id: number
  card_id: number | null
  pr: number | null
}

export interface LedgerQuery {
  types: readonly string[]
  card?: number
  pr?: number
  since?: number
  before?: number
  from?: string
  mentions?: string
  withCard?: boolean
  newestFirst?: boolean
  limit?: number
}

export type LedgerRead = (query: LedgerQuery) => LedgerEvent[]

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

export const UNREAD = 'UNREAD'
export type Unread = typeof UNREAD
export const CARD_ROLES = ['launch', 'answer', 'review'] as const
export const WINDOW_ROLE = 'window'
export type CardRole = typeof CARD_ROLES[number]
export type LedgerRole = CardRole | typeof WINDOW_ROLE

export interface LedgerSession {
  session: string
  role: CardRole
  model: string | Unread
  spent: number | Unread
}

export interface LedgerCard extends CardOverheadRow {
  endedAt: string
  planMs: number | null
  factMs: number
  sessions: LedgerSession[]
}

export interface LedgerEddies {
  role: LedgerRole
  sessions: number
  unread: number
  spent: number | Unread
}

export interface Ledger {
  day: string
  through: number
  cards: LedgerCard[]
  eddies: LedgerEddies[]
}

export interface OverheadReading {
  cards: CardOverheadRow[]
  days: ShapeDay[]
  ledger: Ledger
}

export interface OverheadWarning {
  level: 'amber'
  text: string
}

export const SESSION_OPENS: readonly string[] = [CARD_STARTED, CARD_CONTINUED]
export const SESSION_ENDS: readonly string[] = [CARD_SESSION_ENDED]
const CARD_END_MARKS: readonly string[] = [MERGE_DONE, CARD_CLOSED, CARD_DROPPED]
export const CARD_ENDS: readonly string[] = [...CARD_END_MARKS, PR_CLOSED]
export const WAIT_CLOSES: readonly string[] = [OWNER_WAIT_CLOSED]
export const CI_READINGS: readonly string[] = [PR_OBSERVED]
export const OVERHEAD_EVENTS: readonly string[] = [...SESSION_OPENS, ...SESSION_ENDS, ANSWER_STEP, GATE_RUN, REVIEW_RECORDED, OWNER_WAIT_OPENED, ...CARD_ENDS]
export const PIPELINE_OVER_WORK = 2
export const UNKNOWN_SHAPE = 'unknown'
const SECOND_MS = 1_000
const MINUTE_MS = 60_000
const OWNER_UTC_OFFSET_MS = 7 * 60 * MINUTE_MS
const DAY_CHARS = 10
const MIDNIGHT = 'T00:00:00.000Z'
const SHAPE_ON_CARD_LINE = /\[([^\]]+)\]/
const CI_RUNNING = 'pending'
export const NORM_MS_BY_SIZE: ReadonlyMap<string, number> = new Map([['XS', 15 * MINUTE_MS], ['S', 30 * MINUTE_MS], ['M', 30 * MINUTE_MS], ['L', 60 * MINUTE_MS]])
const SHAPE_SEPARATOR = '/'

function positive(value: unknown): number {
  return typeof value === 'number' && value > 0 ? value : 0
}

function secondsOf(event: OverheadEvent): number {
  return positive(event.data?.seconds) * SECOND_MS
}

const MERGED_FLAGS: readonly unknown[] = [true, 1]

function endsCard(event: OverheadEvent): boolean {
  return CARD_END_MARKS.includes(event.type) || (event.type === PR_CLOSED && MERGED_FLAGS.includes(event.data?.merged))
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
    if (endsCard(event)) {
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
  let countedTo = span.startMs
  let sum = 0
  for (const opened of events.filter(event => event.type === OWNER_WAIT_OPENED && !Number.isNaN(timeOf(event)))) {
    const openedAt = timeOf(opened)
    const closed = closedAt.get(opened.data?.id)
    const endedAt = closed === undefined || closed < openedAt ? span.endMs : closed
    sum += clippedMs(Math.max(openedAt, countedTo), endedAt, span)
    countedTo = Math.max(countedTo, endedAt)
  }
  return sum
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
    if (endsCard(event)) {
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

export function ownerDayOf(ms: number): string {
  return new Date(ms + OWNER_UTC_OFFSET_MS).toISOString().slice(0, DAY_CHARS)
}

export function ownerDayStartOf(ms: number): string {
  return new Date(Date.parse(`${ownerDayOf(ms)}${MIDNIGHT}`) - OWNER_UTC_OFFSET_MS).toISOString()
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
    const day = ownerDayOf(Date.parse(row.endedAt))
    const key = `${day} ${row.shape}`
    const sum = days.get(key) ?? emptyDay(day, row.shape)
    days.set(key, { ...sum, ...summed(sum, row), cards: sum.cards + 1 })
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day) || a.shape.localeCompare(b.shape))
}

const CARD_OWN_EVENTS: readonly string[] = [...OVERHEAD_EVENTS, PR_OPENED, CARD_ADMITTED]
const HEARTBEATS: readonly string[] = [SESSION_HEARTBEAT, WINDOW_HEARTBEAT]
const CLIENT_UNREAD_GAUGE = 'unread'
const STEP_SEPARATOR = ' '
const SESSION_STEP = 'session'

function waitMentionsOf(own: readonly LedgerEvent[]): string[] {
  const ids = own.filter(event => event.type === OWNER_WAIT_OPENED).flatMap(event => typeof event.data?.id === 'string' || typeof event.data?.id === 'number' ? [JSON.stringify(event.data.id)] : [])
  return [...new Set(ids)]
}

function prsOf(own: readonly LedgerEvent[]): number[] {
  return [...new Set(own.filter(event => event.type === PR_OPENED).flatMap(event => event.pr ?? (typeof event.data?.pr === 'number' ? [event.data.pr] : [])))]
}

function closesOf(read: LedgerRead, mentions: readonly string[]): LedgerEvent[] {
  return mentions.flatMap(mention => read({ types: WAIT_CLOSES, mentions: mention }))
}

function ciReadingsOf(read: LedgerRead, prs: readonly number[]): LedgerEvent[] {
  return prs.flatMap(pr => read({ types: CI_READINGS, pr }))
}

function rowOfEvents(card: number, own: readonly LedgerEvent[], linked: readonly LedgerEvent[], nowMs: number): CardOverheadRow | null {
  const overhead = overheadOf([...own, ...linked].sort((a, b) => a.ts.localeCompare(b.ts)), nowMs)
  if (overhead === null)
    return null
  const admitted = own.filter(event => event.type === CARD_ADMITTED).at(-1)
  return { card, shape: shapeOf(admitted?.data?.text), ...overhead }
}

export function cardOverheadRowOf(read: LedgerRead, card: number, nowMs: number): CardOverheadRow | null {
  const own = read({ types: CARD_OWN_EVENTS, card })
  return rowOfEvents(card, own, [...closesOf(read, waitMentionsOf(own)), ...ciReadingsOf(read, prsOf(own))], nowMs)
}

const TRACKED_EVENTS: readonly string[] = [...CARD_OWN_EVENTS, ...WAIT_CLOSES, ...CI_READINGS]

class CardEvents {
  readonly own: LedgerEvent[] = []
  readonly linked: LedgerEvent[] = []
  readonly waits = new Set<string>()
  readonly prs = new Set<number>()
  private readonly seen = new Set<number>()

  constructor(private readonly read: LedgerRead, readonly card: number) {
    this.addOwn(read({ types: CARD_OWN_EVENTS, card }))
  }

  takes(event: LedgerEvent): boolean {
    if (event.card_id === this.card && CARD_OWN_EVENTS.includes(event.type))
      return true
    if (WAIT_CLOSES.includes(event.type))
      return this.waits.has(JSON.stringify(event.data?.id))
    return CI_READINGS.includes(event.type) && event.pr !== null && this.prs.has(event.pr)
  }

  add(event: LedgerEvent): void {
    if (event.card_id === this.card && CARD_OWN_EVENTS.includes(event.type))
      this.addOwn([event])
    else
      this.addLinked([event])
  }

  private addOwn(events: readonly LedgerEvent[]): void {
    const fresh = this.unseen(events)
    this.own.push(...fresh)
    const waits = waitMentionsOf(fresh).filter(wait => !this.waits.has(wait))
    const prs = prsOf(fresh).filter(pr => !this.prs.has(pr))
    waits.forEach(wait => this.waits.add(wait))
    prs.forEach(pr => this.prs.add(pr))
    this.addLinked([...closesOf(this.read, waits), ...ciReadingsOf(this.read, prs)])
  }

  private addLinked(events: readonly LedgerEvent[]): void {
    this.linked.push(...this.unseen(events))
  }

  private unseen(events: readonly LedgerEvent[]): LedgerEvent[] {
    const fresh = events.filter(event => !this.seen.has(event.id))
    fresh.forEach(event => this.seen.add(event.id))
    return fresh
  }
}

export class InFlightOverheads {
  private through: number | null = null
  private byCard = new Map<number, CardEvents>()

  constructor(private readonly read: LedgerRead) {}

  rowsAt(cards: readonly number[], nowMs: number): CardOverheadRow[] {
    this.catchUp()
    this.byCard = new Map(cards.map(card => [card, this.byCard.get(card) ?? new CardEvents(this.read, card)]))
    return cards.flatMap(card => rowOfEvents(card, this.byCard.get(card)!.own, this.byCard.get(card)!.linked, nowMs) ?? [])
  }

  private catchUp(): void {
    if (this.through === null) {
      this.through = this.read({ types: TRACKED_EVENTS, newestFirst: true, limit: 1 })[0]?.id ?? 0
      return
    }
    const delta = this.read({ types: TRACKED_EVENTS, since: this.through })
    for (const event of delta) {
      for (const known of this.byCard.values()) {
        if (known.takes(event))
          known.add(event)
      }
    }
    this.through = delta.at(-1)?.id ?? this.through
  }
}

export interface SessionTally {
  session: string
  role: LedgerRole
  card: number | null
  model: string | null
  spent: number | null
  lastTs: string
}

function stepOfBeat(beat: LedgerEvent): string | undefined {
  return typeof beat.data?.step === 'string' ? beat.data.step.split(STEP_SEPARATOR, 1)[0] : undefined
}

function startedRoleOf(tallies: ReadonlyMap<string, SessionTally>, beat: LedgerEvent): CardRole | null {
  const session = beat.data?.session
  if (typeof session !== 'string' || session === '')
    return null
  return CARD_ROLES.find(role => tallies.has(`${role} ${session}`)) ?? null
}

function roleOfBeat(tallies: ReadonlyMap<string, SessionTally>, beat: LedgerEvent): LedgerRole | null {
  if (beat.type === WINDOW_HEARTBEAT)
    return WINDOW_ROLE
  const step = stepOfBeat(beat)
  if (step === SESSION_STEP)
    return startedRoleOf(tallies, beat)
  return CARD_ROLES.find(role => role === step) ?? null
}

function sessionOfBeat(beat: LedgerEvent, role: LedgerRole): string | null {
  const session = beat.data?.session
  if (typeof session === 'string' && session !== '')
    return session
  return role === WINDOW_ROLE || beat.card_id === null ? null : `#${beat.card_id}`
}

function spentOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function modelOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' && value !== CLIENT_UNREAD_GAUGE ? value : null
}

function higher(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.max(a, b)
}

function merged(was: SessionTally | undefined, next: SessionTally): SessionTally {
  return was === undefined ? next : { ...next, card: next.card ?? was.card, model: next.model ?? was.model, spent: higher(was.spent, next.spent) }
}

export function foldBeats(tallies: Map<string, SessionTally>, beats: readonly LedgerEvent[]): Map<string, SessionTally> {
  for (const beat of beats) {
    const role = roleOfBeat(tallies, beat)
    const session = role === null ? null : sessionOfBeat(beat, role)
    if (role === null || session === null)
      continue
    const key = `${role} ${session}`
    tallies.set(key, merged(tallies.get(key), { session, role, card: beat.card_id, model: modelOf(beat.data?.model), spent: spentOf(beat.data?.spent), lastTs: beat.ts }))
  }
  return tallies
}

function ledgerSessionOf(tally: SessionTally & { role: CardRole }): LedgerSession {
  return { session: tally.session, role: tally.role, model: tally.model ?? UNREAD, spent: tally.spent ?? UNREAD }
}

function isCardRole(tally: SessionTally): tally is SessionTally & { role: CardRole } {
  return tally.role !== WINDOW_ROLE
}

function eddiesOf(role: LedgerRole, spent: readonly (number | Unread)[]): LedgerEddies[] {
  if (spent.length === 0)
    return []
  const read = spent.flatMap(each => each === UNREAD ? [] : [each])
  return [{ role, sessions: spent.length, unread: spent.length - read.length, spent: read.length === 0 ? UNREAD : read.reduce((sum, each) => sum + each, 0) }]
}

interface LedgerMark {
  day: string
  through: number
}

export interface DayReading {
  days: ShapeDay[]
  ledger: Ledger
}

export class DayLedger {
  private base: number | null = null
  private beatsThrough = 0
  private readonly live = new Map<string, SessionTally>()
  private readonly settled = new Map<number, Map<string, SessionTally>>()
  private cached: { mark: LedgerMark, reading: DayReading } | null = null

  constructor(private readonly read: LedgerRead) {}

  readingAt(nowMs: number): DayReading {
    const mark = { day: ownerDayOf(nowMs), through: this.read({ types: CARD_ENDS, newestFirst: true, limit: 1 })[0]?.id ?? 0 }
    if (this.cached !== null && this.cached.mark.day === mark.day && this.cached.mark.through === mark.through)
      return this.cached.reading
    const dayStart = ownerDayStartOf(nowMs)
    this.foldNewBeats(dayStart)
    const rows = this.closedOn(dayStart, nowMs)
    const cards = rows.map(row => ({ ...row, planMs: normMsOf(row.shape), factMs: row.totalMs, sessions: this.sessionsOf(row.card) }))
    const sessions = cards.flatMap(card => card.sessions)
    const windows = [...this.live.values()].filter(tally => tally.role === WINDOW_ROLE && tally.lastTs >= dayStart).map(tally => tally.spent ?? UNREAD)
    const eddies = [...CARD_ROLES.flatMap(role => eddiesOf(role, sessions.filter(session => session.role === role).map(session => session.spent))), ...eddiesOf(WINDOW_ROLE, windows)]
    this.cached = { mark, reading: { days: shapeDays(rows), ledger: { ...mark, cards, eddies } } }
    return this.cached.reading
  }

  private foldNewBeats(dayStart: string): void {
    if (this.base === null) {
      const first = this.read({ types: HEARTBEATS, from: dayStart, limit: 1 })[0]?.id
      this.base = first === undefined ? this.read({ types: HEARTBEATS, newestFirst: true, limit: 1 })[0]?.id ?? 0 : first - 1
      this.beatsThrough = this.base
    }
    const beats = this.read({ types: HEARTBEATS, since: this.beatsThrough })
    foldBeats(this.live, beats)
    this.beatsThrough = beats.at(-1)?.id ?? this.beatsThrough
  }

  private closedOn(dayStart: string, nowMs: number): (CardOverheadRow & { endedAt: string })[] {
    const cards = [...new Set(this.read({ types: CARD_ENDS, from: dayStart, withCard: true }).filter(endsCard).flatMap(row => row.card_id ?? []))].sort((a, b) => a - b)
    return cards.flatMap((card) => {
      const row = cardOverheadRowOf(this.read, card, nowMs)
      return row !== null && row.endedAt !== null && row.endedAt >= dayStart ? [{ ...row, endedAt: row.endedAt }] : []
    })
  }

  private settledOf(card: number): Map<string, SessionTally> {
    const known = this.settled.get(card)
    if (known !== undefined)
      return known
    const tallies = foldBeats(new Map(), this.read({ types: [SESSION_HEARTBEAT], card, before: (this.base ?? 0) + 1 }))
    this.settled.set(card, tallies)
    return tallies
  }

  private sessionsOf(card: number): LedgerSession[] {
    const tallies = new Map(this.settledOf(card))
    for (const [key, tally] of this.live) {
      if (tally.card === card)
        tallies.set(key, merged(tallies.get(key), tally))
    }
    return [...tallies.values()].filter(isCardRole).map(ledgerSessionOf).sort((a, b) => CARD_ROLES.indexOf(a.role) - CARD_ROLES.indexOf(b.role) || a.session.localeCompare(b.session))
  }
}
