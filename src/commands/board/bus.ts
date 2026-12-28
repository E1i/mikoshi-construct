import type { BusPanelFacts } from './bus-panel.js'
import type { GateRunRow } from './gate-runs.js'
import type { Goal } from './goal.js'
import type { BoardReads, BusDb, OwnerWait, EventRow as QueriedEvent, TaskRow } from './index.js'
import type { Ledger, OverheadSplit } from './ledger-reading.js'
import type { CardStage } from './live-view.js'
import type { QueuedStanding, TranscriptReader } from './sessions.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, BUS_PULSE, CARD_FELL, CARD_PULSE, CARD_SESSION_ENDED, CARD_START_HELD, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, CHECKS_MATRIX_EVENT, GATE_RUN, LANE_ASSIGNED, LANE_HELD, NETWATCH_SKIPPED, PR_GROUPS, PROCESS_HEARTBEAT, RESTARTED, REVIEW_DRIP, SESSION_HEARTBEAT, TASK_RENEWED, WINDOW_HEARTBEAT, WINDOW_SUBAGENT_EVENT } from '../../../scripts/core/events/events.js'
import { cardsOf, laneAfterFacts, laneHeadFacts, LEASED, numbers, OPEN_TASK_STATES, openLineCards, SESSION_STARTS, slotsOf, stampsOf, startHoldFacts } from './bus-lanes.js'
import { busPanelFacts, panelSince, payloadOf, RECENT_EVENTS, text } from './bus-panel.js'
import { activeWindowShard, lastWindowBeat, sessionServices, windowTiles } from './bus-sessions.js'
import { gateRunFacts } from './gate-runs.js'
import { goalOf } from './goal.js'
import { clientTranscriptReader } from './sessions.js'

export interface LastReducedRows<T> {
  rows: T
  behind: string | null
}

export interface BoardBus extends BoardReads {
  exists: (file: string) => boolean
  readOnly: <T>(file: string, read: (db: BusDb) => T) => T
  inOrderMark: string
  lastReducedCards: <T>(db: BusDb, read: () => T) => LastReducedRows<T>
  lastReducedOwnerWaits: (db: BusDb) => LastReducedRows<OwnerWait[]>
  currentLane: (db: BusDb, card: number) => string | null
  windowRoles: (db: BusDb) => WindowRole[]
  reviewVerdict: (db: BusDb, pr: number) => string | null
  ownerHolds: (db: BusDb, stoppedOutside?: ReadonlyMap<number, string>) => Map<number, string>
  overhead?: (db: BusDb, now: Date) => OverheadReading
}

export interface WindowRole {
  role: string
  status: string
  state: string
}

export const SESSION_DEATH_KEY = `${CARD_STOPPED}:session-end:`
export const SHORT_SHA = 7

const REVIEW_QUEUE = 'review'

export interface SliceParent {
  card: number
  part: number
  of: number
}

export interface BusCard {
  id: number
  state: string | null
  stage: CardStage
  lane: string | null
  line: string | null
  since: string | null
  body: boolean
  closed: boolean
  closedAt: string | null
  parent?: SliceParent
}

export interface CardsAtStage {
  stage: CardStage
  cards: number[]
}

export interface ServiceGauges {
  context: number | null
  spent: number | null
  model: string | null
}

export interface SubagentReading {
  name: string
  context: number | null
  spent: number | null
  at: string | null
}

export interface CrawlerReading {
  id: string
  kind: string
  description: string | null
  startedAt: string | null
  state: string
  context: number | null
  spent: number | null
}

export interface BusWindow {
  core: number | null
  skills: string[]
  crawlers: CrawlerReading[]
  shard?: { scope: string, until: string } | null
}

export interface BusService {
  role: string
  task: string
  tree: string | null
  step: string
  session?: string
  gauges?: ServiceGauges
  subagents?: SubagentReading[]
}

export interface BusMatrix {
  pr: number
  head: string | null
  full: string | null
  killed: number
  survived: number
  notRun: number
}

export interface BusSlot {
  queue: string
  used: number
  total: number | null
}

export interface OverheadReading {
  cards: readonly (OverheadSplit & { card: number })[]
  days: readonly (OverheadSplit & { day: string, shape: string, cards: number, normMs: number | null })[]
  ledger?: Ledger
}

export interface BusFacts {
  at: string
  goal: Goal | null
  waits: OwnerWait[]
  waitsStale?: string
  cardsStale?: string
  pulse: string | null
  slots: BusSlot[]
  cards: BusCard[]
  services: BusService[]
  matrices: BusMatrix[]
  failure: string | null
  reviewQueue: number
  groups?: BusGroup[]
  shadow?: BusShadow
  tails?: BusTail[]
  queued?: QueuedStanding[]
  laneHeads?: LaneHead[]
  laneAfter?: LaneAfter[]
  startHolds?: StartHold[]
  window?: BusWindow
  panel?: BusPanelFacts
  restart?: BusRestart
  overhead?: OverheadReading
}

export interface BusRestart {
  sha: string | null
  at: string
}

export interface StartHold {
  card: number
  reason: string
}

export interface LaneHead {
  lane: string
  card: number
  reason: string
}

export interface LaneAfter {
  card: number
  after: number[]
}

export interface BusTail {
  card: number
  pr: number | null
  head: string | null
  finding: string
}

export interface BusGroup {
  prs: readonly number[]
  modules: readonly string[]
  turn: number | null
}

export interface BusShadow {
  needsUpdate: number
  needsVerification: number
}

export type BusReading
  = | { status: 'read', file: string, facts: BusFacts, held?: ReadonlyMap<number, string>, gateRuns?: GateRunRow[] }
    | { status: 'absent', file: string }
    | { status: 'unreadable', file: string, reason: string }

export type BoardBusReader = (bus: BoardBus) => BusReading

export interface EventRow {
  id: number
  ts: string | null
  type: string
  card_id: number | null
  pr: number | null
  dedupe_key: string | null
  legacy: number
  payload: string
}

export interface BoardEvents {
  of: (type: string) => EventRow[]
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function stepOf(bus: BoardBus, db: BusDb, row: TaskRow): string {
  if (row.queue === REVIEW_QUEUE)
    return `review ${(row.pr === null ? null : bus.reviewVerdict(db, row.pr)) ?? 'pending'}`
  return row.head === null ? row.queue : `${row.queue} ${row.head.slice(0, SHORT_SHA)}`
}

function taskServices(bus: BoardBus, db: BusDb): BusService[] {
  return bus.tasksInStates(db, [LEASED]).map(row => ({ role: row.queue, task: `#${row.card_id}`, tree: null, step: stepOf(bus, db, row) }))
}

const BOARD_EVENT_TYPES = [WINDOW_SUBAGENT_EVENT, SESSION_HEARTBEAT, CARD_PULSE, ...SESSION_STARTS, CARD_SESSION_ENDED, CARD_FELL, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, PR_GROUPS, REVIEW_DRIP, GATE_RUN, LANE_ASSIGNED, LANE_HELD, CARD_START_HELD]

function boardRowOf(row: QueriedEvent): EventRow {
  return { id: row.id, ts: row.ts, type: row.type, card_id: row.card_id, pr: row.pr, dedupe_key: row.dedupe_key, legacy: row.legacy ? 1 : 0, payload: row.payload }
}

function boardEvents(bus: BoardBus, db: BusDb): BoardEvents {
  const rows = bus.events(db, { types: BOARD_EVENT_TYPES, legacy: bus.eitherJournal }).map(boardRowOf)
  return { of: type => rows.filter(row => row.type === type) }
}

function checkMatrices(bus: BoardBus, db: BusDb): BusMatrix[] {
  const rows = bus.events(db, { types: [CHECKS_MATRIX_EVENT], withPr: true, legacy: bus.eitherJournal })
  const newest = new Map<number, BusMatrix>()
  for (const row of rows) {
    const payload = payloadOf(row.payload)
    const pr = row.pr!
    newest.set(pr, { pr, head: row.head, full: text(payload.full), killed: count(payload.killed), survived: count(payload.survived), notRun: count(payload.notRun) })
  }
  return [...newest.values()].sort((a, b) => a.pr - b.pr)
}

function queuedStandings(bus: BoardBus, db: BusDb): QueuedStanding[] {
  const rows = openTasks(bus, db)
  return rows.flatMap((row, index) => {
    if (row.state === LEASED)
      return []
    const behind = rows.slice(0, index).filter(ahead => ahead.queue === row.queue).map(ahead => ahead.card)
    return [{ card: row.card, queue: row.queue, since: row.since, behind }]
  })
}

function processKey(service: BusService): string {
  return `${service.role} ${service.task}`
}

function oneTilePerProcess(tasks: BusService[], sessions: BusService[]): BusService[] {
  const shown = new Set(sessions.map(processKey))
  return tasks.filter(task => !shown.has(processKey(task)))
}

const FAULT_REASON = 'fault'

function isSessionDeath(row: EventRow): boolean {
  return (row.dedupe_key ?? '').startsWith(SESSION_DEATH_KEY)
}

function isFailure(row: EventRow): boolean {
  return row.type === CARD_FELL || isSessionDeath(row) || payloadOf(row.payload).reason === FAULT_REASON
}

function failureOf(row: EventRow): string {
  if (row.type === CARD_FELL)
    return 'fell'
  return isSessionDeath(row) ? 'lost its session' : 'stopped on a fault'
}

function lastFailure(events: BoardEvents): string | null {
  const row = [...events.of(CARD_FELL), ...events.of(CARD_STOPPED)].filter(isFailure).sort((a, b) => b.id - a.id)[0]
  if (row === undefined)
    return null
  return `card #${row.card_id ?? '?'} ${failureOf(row)}${row.ts === null ? '' : ` at ${row.ts}`}`
}

export interface BusTask {
  id: number
  queue: string
  card: number
  pr: number | null
  head: string | null
  state: string
  since: string | null
}

export interface BusCardEvent {
  id: number
  ts: string | null
  type: string
  pr: number | null
}

export function openTasks(bus: BoardBus, db: BusDb): BusTask[] {
  const tasks = bus.tasksInStates(db, OPEN_TASK_STATES)
  const since = stampsOf(bus, db, tasks.map(task => task.event_id))
  return tasks.map(task => ({ id: task.id, queue: task.queue, card: task.card_id, pr: task.pr, head: task.head, state: task.state, since: since.get(task.event_id) ?? null }))
}

function groupOf(value: unknown): BusGroup[] {
  if (value == null || typeof value !== 'object')
    return []
  const { prs, modules, turn } = value as Record<string, unknown>
  const members = numbers(prs)
  const names = Array.isArray(modules) && modules.every(name => typeof name === 'string') ? modules as string[] : null
  return members === null || names === null ? [] : [{ prs: members, modules: names, turn: Number.isSafeInteger(turn) ? turn as number : null }]
}

function orderFacts(events: BoardEvents): Pick<BusFacts, 'groups' | 'shadow'> {
  const last = events.of(PR_GROUPS).at(-1)
  if (last === undefined)
    return {}
  const payload = payloadOf(last.payload)
  return {
    groups: Array.isArray(payload.groups) ? payload.groups.flatMap(groupOf) : [],
    shadow: { needsUpdate: count(payload.needsUpdate), needsVerification: count(payload.needsVerification) },
  }
}

function cardTails(events: BoardEvents): BusTail[] {
  const standing = new Map<string, BusTail>()
  for (const row of events.of(REVIEW_DRIP)) {
    const payload = payloadOf(row.payload)
    const finding = text(payload.finding)
    if (row.legacy !== 0 || row.card_id === null || finding === null)
      continue
    const key = `${row.card_id}\n${finding}`
    standing.delete(key)
    standing.set(key, { card: row.card_id, pr: row.pr, head: text(payload.head), finding })
  }
  return [...standing.values()].sort((a, b) => a.card - b.card)
}

function tailFacts(events: BoardEvents): Pick<BusFacts, 'tails'> {
  const tails = cardTails(events)
  return tails.length === 0 ? {} : { tails }
}

function queuedFacts(bus: BoardBus, db: BusDb): Pick<BusFacts, 'queued'> {
  const queued = queuedStandings(bus, db)
  return queued.length === 0 ? {} : { queued }
}

export const QUIET_EVENT_TYPES: readonly string[] = [SESSION_HEARTBEAT, BUS_PULSE, WINDOW_HEARTBEAT, PROCESS_HEARTBEAT, CARD_PULSE, NETWATCH_SKIPPED, TASK_RENEWED]

function panelOf(bus: BoardBus, db: BusDb, now: Date): BusPanelFacts {
  const row = bus.busPanelRow(db, {
    since: panelSince(now),
    mark: bus.inOrderMark,
    pulse: BUS_PULSE,
    quiet: QUIET_EVENT_TYPES,
    recent: RECENT_EVENTS,
    heartbeat: PROCESS_HEARTBEAT,
    alarm: BOARD_ALARM,
    cleared: BOARD_ALARM_CLEARED,
  })
  return busPanelFacts(row, now)
}

function lastRestart(bus: BoardBus, db: BusDb): Pick<BusFacts, 'restart'> {
  const row = bus.latest(db, { types: [RESTARTED] })
  return row === null || row.ts === null ? {} : { restart: { sha: text(payloadOf(row.payload).sha), at: row.ts } }
}

export function boardFacts(bus: BoardBus, db: BusDb, now: Date, transcripts: TranscriptReader = clientTranscriptReader): BusFacts {
  const reviewQueue = bus.tasksInStates(db, OPEN_TASK_STATES).filter(task => task.queue === REVIEW_QUEUE).length
  const events = boardEvents(bus, db)
  const goal = goalOf(db, now, bus)
  const cardReading = bus.lastReducedCards(db, () => cardsOf(bus, db, events, openLineCards(goal)))
  const cards = cardReading.rows
  const sessions = sessionServices(events, cards, now, transcripts)
  const waits = bus.lastReducedOwnerWaits(db)
  const panel = panelOf(bus, db, now)
  return {
    at: now.toISOString(),
    goal,
    waits: waits.rows,
    ...waits.behind === null ? {} : { waitsStale: waits.behind },
    pulse: panel.pulses[0] ?? null,
    slots: slotsOf(bus, db, sessions),
    window: { ...lastWindowBeat(bus, db, now).window, shard: activeWindowShard(bus, db, now) },
    cards,
    ...cardReading.behind === null ? {} : { cardsStale: cardReading.behind },
    services: [...windowTiles(bus, db, events, now), ...oneTilePerProcess(taskServices(bus, db), sessions), ...sessions],
    matrices: checkMatrices(bus, db),
    failure: lastFailure(events),
    reviewQueue,
    ...orderFacts(events),
    ...tailFacts(events),
    ...queuedFacts(bus, db),
    ...laneHeadFacts(events, cards),
    ...laneAfterFacts(events, cards),
    ...startHoldFacts(events, cards),
    ...lastRestart(bus, db),
    ...bus.overhead === undefined ? {} : { overhead: bus.overhead(db, now) },
    panel,
  }
}

export function busReaderAt(file: string, clock: () => Date = () => new Date(), transcripts: TranscriptReader = clientTranscriptReader): BoardBusReader {
  return (bus) => {
    if (!bus.exists(file))
      return { status: 'absent', file }
    try {
      return bus.readOnly(file, (db) => {
        const now = clock()
        return { status: 'read', file, facts: boardFacts(bus, db, now, transcripts), held: bus.ownerHolds(db), ...gateRunFacts(boardEvents(bus, db).of(GATE_RUN), now) }
      })
    }
    catch (error) {
      return { status: 'unreadable', file, reason: error instanceof Error ? error.message : String(error) }
    }
  }
}
