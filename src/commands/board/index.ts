import type { BusGlance } from '../../../scripts/core/bus-path.js'
import type { BusGlanceRow, CardReads, EitherJournal, EventsWhere } from '../../../scripts/core/card-reads.js'
import type { EventType } from '../../../scripts/core/events.js'
import type { MutationsRun } from '../../presets/index.js'
import type { Ui } from '../../ui/console.js'
import type { BusDb, ReadOnlyBus } from '../cost/bus.js'
import type { LedgerReading } from '../cost/ledger.js'
import type { LivenessBus } from '../liveness.js'
import type { BusPanelQuery, BusPanelRow } from './bus-panel.js'
import type { BoardBus, BoardBusReader, BusReading, LastReducedRows } from './bus.js'
import type { CardDropBus } from './card-drop.js'
import type { BoardFiller } from './filler.js'
import type { BoardGateRuns } from './gate-runs.js'
import type { CardPorts, OwnerWaitNeed } from './goal.js'
import type { BoardHeal } from './heal.js'
import type { BrowserOpening } from './opener.js'
import type { PrsReading } from './prs.js'
import type { HoldEvent, QuestionLines } from './screens.js'
import type { Fetcher, PageFiles, SessionMarks, ShellPort, TerminalOpening } from './server.js'
import type { BoardView } from './view.js'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { busFolderOf } from '../../../scripts/core/bus-path.js'
import { busGlanceOf, cardReadsOf } from '../../../scripts/core/card-reads.js'
import { CARD_HELD, CARD_RELEASED, OWNER_WAIT_OPENED } from '../../../scripts/core/events.js'
import { ofPr } from '../../../scripts/core/pr-readings.js'
import { windowRoleRows } from '../../../scripts/core/roles.js'
import { downgradeAskedOn } from '../../card/downgrade-asked.js'
import { ATTACH_RECORD_FILE, MANIFEST_FILE, mutationsOf } from '../../manifest.js'
import { readOnlyBus } from '../cost/bus.js'
import { LEDGER_FILE, readLedger } from '../cost/ledger.js'
import { cardDropsOn } from './card-drop.js'
import { drainLines, drainsAt } from './drain.js'
import { fillerAt, fillerLines } from './filler.js'
import { gateRunsLines, gateRunsOf } from './gate-runs.js'
import { ratchetAt } from './goal.js'
import { healAt, healLines } from './heal.js'
import { ladderItems, prItems } from './items.js'
import { browserFor, openBrowser } from './opener.js'
import { PRS_COMMAND, readPrs } from './prs.js'
import { OwnerShells } from './pty.js'
import { ownerHolds, screenLines } from './screens.js'
import { busRoutes, currentBusId, oneBoard, openOwnerTerminal } from './server.js'
import { tableLines } from './table.js'
import { buildView, FINISHED_SHOWN_HOURS, STALE_HOURS } from './view.js'

export type { BusDb } from '../cost/bus.js'
export type { BusPanelQuery, BusPanelRow } from './bus-panel.js'
export { PRS_FROM_STDIN } from './prs.js'
export { STALE_HOURS }

export type { OwnerWaitNeed }

export type EventKey = 'card_id' | 'pr' | `$.${string}`

export const BY_CARD = 'card_id'

export interface EventsQuery {
  types?: readonly string[]
  card?: number
  pr?: number | null
  ids?: readonly number[]
  keys?: readonly string[]
  since?: number
  valid?: boolean
  withCard?: boolean
  withPr?: boolean
  legacy?: boolean | EitherJournal
  newestFirst?: boolean
  limit?: number
}

export interface EventRow {
  id: number
  ts: string
  type: string
  card_id: number | null
  pr: number | null
  head: string | null
  dedupe_key: string
  payload: string
  actor: string | null
  legacy: boolean
  data: Record<string, unknown> | null
}

export interface TaskRow {
  id: number
  task_key: string
  queue: string
  card_id: number
  pr: number | null
  head: string | null
  state: string
  lease_gen: number
  lease_until: string | null
  failures: number
  event_id: number
}

export interface OwnerWait {
  id: string
  need: OwnerWaitNeed
  text: string
  command: string | null
  card: number | null
  pr: number | null
  since: string
  lifter: 'owner' | 'window'
  decision: string | null
  question?: unknown
}

export interface CardEventStamp {
  id: number
  ts: string | null
  type: string
  card: number
  pr: number | null
}

export interface QueueSlotsBeat {
  queue: string
  slots: unknown
}

export interface BoardBusReads {
  eitherJournal: EitherJournal
  events: (query?: EventsQuery) => EventRow[]
  latest: (query: EventsQuery) => EventRow | null
  lastPer: (key: EventKey, query?: EventsQuery) => EventRow[]
  lastObjectFieldPerCard: (type: string, field: string) => Map<number, string>
  lastSlotsPerQueue: (heartbeat: string) => QueueSlotsBeat[]
  newestEventsOfEachCard: (perCard: number) => CardEventStamp[]
  busPanelRow: (query: BusPanelQuery) => BusPanelRow
  tasksInStates: (states: readonly string[]) => TaskRow[]
  stampsAmong: (ids: readonly number[]) => Map<number, string | null>
  lastLaneTurns: () => Map<number, string>
  waitIdsClosedByAnEvent: () => Set<unknown>
  decisionsOfWaitOpenings: (ids: readonly string[]) => Map<string, string | null>
  latestSessionHeartbeat: (card: number) => EventRow | null
}

export interface BoardBusCore {
  busReads: (db: BusDb) => BoardBusReads
  eitherJournal: EitherJournal
  inOrderMark: string
  eventsWhere: EventsWhere
  newestOfType: (db: BusDb, type: EventType) => string | null
  lastReducedCards: <T>(db: BusDb, read: () => T) => LastReducedRows<T>
  lastReducedOwnerWaits: <T>(db: BusDb, read: () => T) => LastReducedRows<T>
  currentLane: (db: BusDb, card: number) => string | null
}

export type BoardPort = BoardBus & { readOnly: LivenessBus, glance: (db: BusDb) => BusGlanceRow }

export const BOARD_EXIT = { shown: 0 }
export const YIELDED_EXIT = 0
export const BOARD_FORMAT = 'user-board/1'
export const BOARD_JSON_SCHEMA_VERSION = 1
export const IMPLEMENT_SKILL = '.claude/skills/implement/SKILL.md'
const PULL_REQUESTS_UNKNOWN = 'pull requests'

export interface BoardOptions {
  all: boolean
  staleHours: number
  prs: string | undefined
  readStdin: () => string
  now?: Date
  bus?: BoardBusReader
  version?: string
  mode?: string
  geek?: boolean
}

export interface BoardReading {
  header: { version: string, mode: string | undefined } | undefined
  geek: boolean
  all: boolean
  bus: BusReading | undefined
  heal?: BoardHeal | null
  filler?: BoardFiller | null
  gateRuns?: BoardGateRuns | null
  ledgerPresent: boolean
  ledger: LedgerReading
  prs: PrsReading
  implement: boolean
  mutations: MutationsRun
  view: BoardView
}

export interface RawSectionFlags {
  geek: boolean
  all: boolean
  staleHours: number
  prs: string | undefined
}

export function rawSectionsAsked(flags: RawSectionFlags): boolean {
  return flags.geek || flags.staleHours !== STALE_HOURS || flags.prs !== undefined
}

type OnDb<Read> = Read extends (...args: infer Args) => infer Result ? (db: BusDb, ...args: Args) => Result : never

export interface BoardReads extends CardPorts {
  busReads: (db: BusDb) => BoardBusReads
  eitherJournal: EitherJournal
  events: OnDb<BoardBusReads['events']>
  latest: OnDb<BoardBusReads['latest']>
  lastObjectFieldPerCard: OnDb<BoardBusReads['lastObjectFieldPerCard']>
  lastSlotsPerQueue: OnDb<BoardBusReads['lastSlotsPerQueue']>
  newestEventsOfEachCard: OnDb<BoardBusReads['newestEventsOfEachCard']>
  busPanelRow: OnDb<BoardBusReads['busPanelRow']>
  tasksInStates: OnDb<BoardBusReads['tasksInStates']>
  cardsWithTheirLines: OnDb<CardReads['cardsWithTheirLines']>
}

const NO_EVENTS_TABLE = /no such table: events/

function newestAtOf(core: BoardBusCore): LivenessBus['newestAt'] {
  return (busPath, type) => {
    try {
      return readOnlyBus(busPath, db => core.newestOfType(db, type))
    }
    catch (error) {
      if (NO_EVENTS_TABLE.test(String(error)))
        return null
      throw error
    }
  }
}

export function livenessBusOf(core: BoardBusCore): ReadOnlyBus & LivenessBus {
  return Object.assign(<T>(busPath: string, read: (db: BusDb) => T): T => readOnlyBus(busPath, read), { newestAt: newestAtOf(core) })
}

function holdEventsOf(reads: BoardBusReads, type: EventType): HoldEvent[] {
  return reads.events({ types: [type] }).map(row => ({ id: row.id, card: row.card_id, fields: row.data ?? {} }))
}

function ownerHoldsRead(reads: BoardBusReads, stoppedOutside?: ReadonlyMap<number, string>): Map<number, string> {
  return ownerHolds(holdEventsOf(reads, CARD_HELD), holdEventsOf(reads, CARD_RELEASED), stoppedOutside)
}

function withTheirQuestions(reads: BoardBusReads, waits: OwnerWait[]): OwnerWait[] {
  const openings = waits.length === 0 ? [] : reads.events({ types: [OWNER_WAIT_OPENED], keys: waits.map(wait => `${OWNER_WAIT_OPENED}:${wait.id}`) })
  const questions = new Map(openings.map(({ data }) => [data?.id, data?.question ?? null]))
  return waits.map((wait) => {
    const question = questions.get(wait.id) ?? downgradeAskedOn(query => reads.events(query), wait.id)?.question ?? null
    return question === null ? wait : { ...wait, question }
  })
}

export function boardBusOf(core: BoardBusCore): BoardPort {
  const cardReads = (db: BusDb): CardReads<OwnerWaitNeed> => cardReadsOf<OwnerWaitNeed>(db, core.busReads(db))
  return {
    eitherJournal: core.eitherJournal,
    events: (db, query) => core.busReads(db).events(query),
    latest: (db, query) => core.busReads(db).latest(query),
    lastObjectFieldPerCard: (db, type, field) => core.busReads(db).lastObjectFieldPerCard(type, field),
    lastSlotsPerQueue: (db, heartbeat) => core.busReads(db).lastSlotsPerQueue(heartbeat),
    newestEventsOfEachCard: (db, perCard) => core.busReads(db).newestEventsOfEachCard(perCard),
    busPanelRow: (db, query) => core.busReads(db).busPanelRow(query),
    tasksInStates: (db, states) => core.busReads(db).tasksInStates(states),
    cardsWithTheirLines: db => cardReads(db).cardsWithTheirLines(),
    busReads: core.busReads,
    cardReads,
    ratchet: () => ratchetAt(process.cwd()),
    exists: existsSync,
    readOnly: livenessBusOf(core),
    inOrderMark: core.inOrderMark,
    lastReducedCards: core.lastReducedCards,
    lastReducedOwnerWaits: db => core.lastReducedOwnerWaits(db, () => withTheirQuestions(core.busReads(db), cardReads(db).openOwnerWaits())),
    currentLane: core.currentLane,
    windowRoles: windowRoleRows,
    reviewVerdict: (db, pr) => ofPr(db, pr)?.verdict_on_head ?? null,
    ownerHolds: (db, stoppedOutside) => ownerHoldsRead(core.busReads(db), stoppedOutside),
    glance: db => busGlanceOf(db, core.eventsWhere),
  }
}

function recordWithMutations(dir: string, file: string): { mutations?: unknown } | null {
  try {
    const record = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { mutations?: unknown } | null
    return record?.mutations === undefined ? null : record
  }
  catch {
    return null
  }
}

export function mutationsRunAt(dir: string): MutationsRun {
  return mutationsOf(recordWithMutations(dir, MANIFEST_FILE) ?? recordWithMutations(dir, ATTACH_RECORD_FILE)).run
}

export function readBoard(dir: string, board: BoardPort, options: BoardOptions): BoardReading {
  const now = options.now ?? new Date()
  const ledger = readLedger(dir, board)
  const prs = readPrs(options.prs, options.readStdin)
  const items = [...ladderItems(ledger.entries), ...(prs.status === 'read' ? prItems(prs.prs) : [])]
  const bus = options.bus?.({ ...board, ratchet: () => ratchetAt(dir) })
  return {
    header: options.version === undefined ? undefined : { version: options.version, mode: options.mode },
    geek: options.geek ?? false,
    all: options.all,
    bus,
    heal: bus?.status === 'read' ? healAt(bus.file, now, board.busReads) : null,
    filler: bus?.status === 'read' ? fillerAt(bus.file, now, board) : null,
    gateRuns: bus?.status === 'read' ? gateRunsOf(bus.gateRuns) : null,
    ledgerPresent: ledger.origin?.kind !== 'absent',
    ledger,
    prs,
    implement: existsSync(path.join(dir, IMPLEMENT_SKILL)),
    mutations: mutationsRunAt(dir),
    view: buildView(items, now, { ...options, drains: bus?.status === 'read' ? drainsAt(bus.file, now, board.busReads) : [] }),
  }
}

function ledgerFile(reading: BoardReading): string {
  return reading.ledger.origin?.file ?? LEDGER_FILE
}

function ledgerLine(ui: Ui, reading: BoardReading): string {
  const { lore } = ui
  const base = reading.ledgerPresent ? lore.boardLedgerRead(ledgerFile(reading), reading.ledger.entries.length) : lore.boardLedgerAbsent(LEDGER_FILE)
  const lines = reading.ledger.malformed.map(entry => entry.line)
  return lines.length === 0 ? base : `${base}; ${lore.boardLedgerMalformed(lines)}`
}

function prsLine(ui: Ui, prs: PrsReading): string {
  switch (prs.status) {
    case 'read': return ui.lore.boardPrsRead(prs.file, prs.prs.length)
    case 'unreadable': return ui.lore.boardPrsUnreadable(prs.file, prs.reason)
    case 'not read': return ui.lore.boardPrsNotRead
  }
}

function ledgerClause(ui: Ui, reading: BoardReading): string | undefined {
  if (!reading.implement)
    return undefined
  return reading.ledger.entries.length === 0 ? ui.lore.boardNoLadderRuns(ledgerFile(reading)) : ui.lore.boardNoRecentLadderRuns(ledgerFile(reading), FINISHED_SHOWN_HOURS)
}

function prsClause(ui: Ui, prs: PrsReading): string {
  switch (prs.status) {
    case 'read': return ui.lore.boardNoOpenPrs
    case 'unreadable': return ui.lore.boardPrsClauseUnreadable(prs.reason)
    case 'not read': return ui.lore.boardPrsClauseNotRead(PRS_COMMAND)
  }
}

function nothingOpenLines(ui: Ui, reading: BoardReading): string[] {
  return [
    ui.lore.boardNothing(ledgerClause(ui, reading), prsClause(ui, reading.prs), reading.prs.status),
    reading.implement ? ui.lore.boardStart : ui.lore.boardNoImplement,
  ]
}

function mergedLines(ui: Ui, view: BoardView): string[] {
  if (view.merged.length === 0 && view.hidden === 0)
    return []
  return [ui.lore.boardMerged(view.merged.map(row => row.task), view.hidden > 0)]
}

function busLines(ui: Ui, bus: BusReading, all: boolean, asked?: QuestionLines): string[] {
  switch (bus.status) {
    case 'read': return screenLines(bus.facts, ui.lore, all, bus.held, asked)
    case 'absent': return [ui.lore.boardBusAbsent(bus.file)]
    case 'unreadable': return [ui.lore.boardBusUnreadable(bus.file, bus.reason)]
  }
}

const NO_GLANCE: BusGlance = { lastAtMs: null, waits: 0 }

export function glanceBus(busPath: string, glance: (db: BusDb) => BusGlanceRow, read: ReadOnlyBus = readOnlyBus): BusGlance {
  try {
    return read(busPath, (db) => {
      const seen = glance(db)
      const at = seen.newest === null ? Number.NaN : Date.parse(seen.newest)
      return Number.isNaN(at) ? NO_GLANCE : { lastAtMs: at, waits: seen.waits }
    })
  }
  catch {
    return NO_GLANCE
  }
}

export function ownerShellIn(folder: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, home: string = homedir()): ShellPort {
  return new OwnerShells({ folder, platform, env, folderOf: repo => busFolderOf(home, repo) })
}

export function serveLiveBoard(env: NodeJS.ProcessEnv, ownerDirectory: string, inSession: SessionMarks, shell: ShellPort = ownerShellIn(process.cwd(), env), page?: PageFiles, fetcher?: Fetcher, dropBus?: CardDropBus): Promise<TerminalOpening> {
  const routes = page === undefined ? busRoutes(homedir(), currentBusId(env, homedir(), process.cwd())) : oneBoard(page)
  const drops = dropBus === undefined ? undefined : cardDropsOn(homedir(), dropBus)
  return openOwnerTerminal(env, { ownerDirectory, shell, inSession, page, routes, drops }, fetcher)
}

export function printLiveBoard(ui: Ui, opening: Exclude<TerminalOpening, { status: 'refused' }>, browser: BrowserOpening, folder: string = process.cwd()): void {
  const words = ui.lore.boardTerminal
  ui.line(opening.status === 'started' ? words.listening(opening.server.url, opening.server.tokenFile) : words.running(opening.server.url))
  if (browser === 'opened')
    ui.line(words.opened)
  else if (browser === 'no-opener')
    ui.line(words.noOpener(process.platform))
  ui.line(words.openPage(opening.server.pageUrl))
  if (opening.status === 'started')
    ui.line(words.shellIn(folder, words.ptyInstall))
}

export function showLiveBoard(ui: Ui, opening: Exclude<TerminalOpening, { status: 'refused' }>, env: NodeJS.ProcessEnv, open: (pageUrl: string) => BrowserOpening = openBrowser): void {
  printLiveBoard(ui, opening, browserFor(env, opening.server.pageUrl, open))
}

export async function runLiveBoard(ui: Ui, env: NodeJS.ProcessEnv, ownerDirectory: string, inSession: SessionMarks, serve: (env: NodeJS.ProcessEnv, ownerDirectory: string, inSession: SessionMarks) => Promise<TerminalOpening> = serveLiveBoard, open: (pageUrl: string) => BrowserOpening = openBrowser): Promise<TerminalOpening> {
  const opening = await serve(env, ownerDirectory, inSession)
  if (opening.status !== 'refused')
    showLiveBoard(ui, opening, env, open)
  return opening
}

export async function exitOnceYielded(ui: Ui, opening: TerminalOpening, exit: (code: number) => void = code => process.exit(code)): Promise<void> {
  if (opening.status !== 'started')
    return
  await opening.server.yielded
  ui.line(ui.lore.boardTerminal.yielded)
  exit(YIELDED_EXIT)
}

export function printBoard(ui: Ui, reading: BoardReading, asked?: QuestionLines): number {
  if (reading.header !== undefined)
    ui.line(ui.lore.boardHeader(reading.header.version, reading.header.mode))
  if (reading.mutations === 'off')
    ui.line(ui.lore.boardMutationsOff)
  if (reading.bus !== undefined && !(reading.geek && reading.bus.status === 'read')) {
    for (const line of [...busLines(ui, reading.bus, reading.all, asked), ...drainLines(ui.lore, reading.view.drains), ...healLines(ui.lore, reading.heal ?? null), ...fillerLines(ui.lore, reading.filler ?? null), ...gateRunsLines((role, task, detail) => ui.lore.boardServiceLine(role, task, undefined, detail), reading.gateRuns ?? null)])
      ui.line(line)
    if (reading.bus.status === 'read')
      return BOARD_EXIT.shown
  }
  const { view } = reading
  const { summary } = view
  ui.line(ui.lore.boardSummary(summary.open, summary.running, summary.waiting, summary.blocked, summary.stale, FINISHED_SHOWN_HOURS, summary.merged))
  ui.line(ledgerLine(ui, reading))
  ui.line(prsLine(ui, reading.prs))
  for (const line of view.table.length === 0 ? nothingOpenLines(ui, reading) : tableLines(view.table, ui.theme, ui.lore))
    ui.line(line)
  for (const line of mergedLines(ui, view))
    ui.line(line)
  return BOARD_EXIT.shown
}

function unknownTally(reading: BoardReading): Record<string, number> {
  const tally: Record<string, number> = {
    [LEDGER_FILE]: (reading.ledgerPresent ? 0 : 1) + reading.ledger.malformed.length,
    [PULL_REQUESTS_UNKNOWN]: reading.prs.status === 'read' ? 0 : 1,
  }
  return Object.fromEntries(Object.entries(tally).filter(([, count]) => count > 0))
}

function prsSource(prs: PrsReading): Record<string, unknown> {
  switch (prs.status) {
    case 'read': return { status: prs.status, file: prs.file, count: prs.prs.length }
    case 'unreadable': return { status: prs.status, file: prs.file, reason: prs.reason }
    case 'not read': return { status: prs.status }
  }
}

export function boardJson(reading: BoardReading): Record<string, unknown> {
  const { view, prs } = reading
  return {
    schemaVersion: BOARD_JSON_SCHEMA_VERSION,
    format: BOARD_FORMAT,
    summary: view.summary,
    mutations: reading.mutations,
    sources: {
      ledger: { status: reading.ledgerPresent ? 'read' : 'absent', file: ledgerFile(reading), malformed: reading.ledger.malformed },
      prs: prsSource(prs),
    },
    rows: view.rows.map(row => ({ task: row.task, path: row.path, stage: row.stage, state: row.state, at: Number.isNaN(row.at.getTime()) ? null : row.at.toISOString(), next: row.next, tone: row.tone, stale: row.stale, shown: row.shown })),
    unknown: unknownTally(reading),
  }
}
