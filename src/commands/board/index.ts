import type { BusCardReads, LastReduced, OwnerWaitNeed } from '../../../scripts/core/bus-readings.js'
import type { CardReads } from '../../../scripts/core/card-reads.js'
import type { Ui } from '../../ui/console.js'
import type { BusDb } from '../cost/bus.js'
import type { LedgerReading } from '../cost/ledger.js'
import type { BoardBus, BusFacts, BusReader, BusReading, LastReducedRows } from './bus.js'
import type { BoardGateRuns } from './gate-runs.js'
import type { CardPorts } from './goal.js'
import type { BoardHeal } from './heal.js'
import type { PrsReading } from './prs.js'
import type { PageFiles, ServedFile, SessionMarks, ShellPort, TerminalAsk, TerminalOpening, TerminalServer } from './server.js'
import type { BoardView } from './view.js'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busDirOf, busPathOf } from '../../../scripts/core/bus-path.js'
import { behindLine, busCardReads, CARDS, currentLane, EITHER_JOURNAL, IN_ORDER_MARK, OWNER_WAITS, readLastReduced } from '../../../scripts/core/bus-readings.js'
import { cardReadsOf } from '../../../scripts/core/card-reads.js'
import { ofPr } from '../../../scripts/core/pr-readings.js'
import { windowRoleRows } from '../../../scripts/nodes/restart/role-readings.js'
import { readOnlyBus } from '../cost/bus.js'
import { LEDGER_FILE, readLedger } from '../cost/ledger.js'
import { boardFacts } from './bus.js'
import { drainLines, drainsAt } from './drain.js'
import { gateRunsLines, gateRunsOf } from './gate-runs.js'
import { healAt, healLines } from './heal.js'
import { ladderItems, prItems } from './items.js'
import { PRS_COMMAND, readPrs } from './prs.js'
import { OwnerShells } from './pty.js'
import { screenLines } from './screens.js'
import { BOARD_PAGE, openOwnerTerminal, XTERM_ROUTES } from './server.js'
import { tableLines } from './table.js'
import { buildView, FINISHED_SHOWN_HOURS, STALE_HOURS } from './view.js'

export type { EventRow, OwnerWait, OwnerWaitNeed, TaskRow } from '../../../scripts/core/bus-readings.js'
export type { BusDb } from '../cost/bus.js'
export { PRS_FROM_STDIN } from './prs.js'
export { STALE_HOURS }

export const BOARD_EXIT = { shown: 0 }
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
  bus?: BusReader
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
  gateRuns?: BoardGateRuns | null
  ledgerPresent: boolean
  ledger: LedgerReading
  prs: PrsReading
  implement: boolean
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

function behindAsLine<T>(reading: LastReduced<T>): LastReducedRows<T> {
  return { rows: reading.rows, behind: reading.behind === null ? null : behindLine(reading.behind) }
}

type OnDb<Read> = Read extends (...args: infer Args) => infer Result ? (db: BusDb, ...args: Args) => Result : never

export interface BoardReads extends CardPorts {
  eitherJournal: BusCardReads['eitherJournal']
  events: OnDb<BusCardReads['events']>
  latest: OnDb<BusCardReads['latest']>
  lastObjectFieldPerCard: OnDb<BusCardReads['lastObjectFieldPerCard']>
  lastSlotsPerQueue: OnDb<BusCardReads['lastSlotsPerQueue']>
  newestEventsOfEachCard: OnDb<BusCardReads['newestEventsOfEachCard']>
  busPanelRow: OnDb<BusCardReads['busPanelRow']>
  tasksInStates: OnDb<BusCardReads['tasksInStates']>
  cardsWithTheirLines: OnDb<CardReads['cardsWithTheirLines']>
}

function cardReadsOn(db: BusDb): CardReads<OwnerWaitNeed> {
  return cardReadsOf<OwnerWaitNeed>(db, busCardReads(db))
}

export const BOARD_BUS: BoardBus = {
  eitherJournal: EITHER_JOURNAL,
  events: (db, query) => busCardReads(db).events(query),
  latest: (db, query) => busCardReads(db).latest(query),
  lastObjectFieldPerCard: (db, type, field) => busCardReads(db).lastObjectFieldPerCard(type, field),
  lastSlotsPerQueue: (db, heartbeat) => busCardReads(db).lastSlotsPerQueue(heartbeat),
  newestEventsOfEachCard: (db, perCard) => busCardReads(db).newestEventsOfEachCard(perCard),
  busPanelRow: (db, query) => busCardReads(db).busPanelRow(query),
  tasksInStates: (db, states) => busCardReads(db).tasksInStates(states),
  cardsWithTheirLines: db => cardReadsOn(db).cardsWithTheirLines(),
  busReads: busCardReads,
  cardReads: cardReadsOn,
  exists: existsSync,
  readOnly: readOnlyBus,
  inOrderMark: IN_ORDER_MARK,
  lastReducedCards: (db, read) => behindAsLine(readLastReduced(db, [CARDS], read)),
  lastReducedOwnerWaits: db => behindAsLine(readLastReduced(db, [OWNER_WAITS], () => cardReadsOn(db).openOwnerWaits())),
  currentLane,
  windowRoles: windowRoleRows,
  reviewVerdict: (db, pr) => ofPr(db, pr)?.verdict_on_head ?? null,
}

export function busFacts(db: BusDb, now: Date): BusFacts {
  return boardFacts(BOARD_BUS, db, now)
}

export function readBoard(dir: string, options: BoardOptions): BoardReading {
  const now = options.now ?? new Date()
  const ledger = readLedger(dir)
  const prs = readPrs(options.prs, options.readStdin)
  const items = [...ladderItems(ledger.entries), ...(prs.status === 'read' ? prItems(prs.prs) : [])]
  const bus = options.bus?.(BOARD_BUS)
  return {
    header: options.version === undefined ? undefined : { version: options.version, mode: options.mode },
    geek: options.geek ?? false,
    all: options.all,
    bus,
    heal: bus?.status === 'read' ? healAt(bus.file, now, BOARD_BUS.busReads) : null,
    gateRuns: bus?.status === 'read' ? gateRunsOf(bus.gateRuns) : null,
    ledgerPresent: ledger.origin?.kind !== 'absent',
    ledger,
    prs,
    implement: existsSync(path.join(dir, IMPLEMENT_SKILL)),
    view: buildView(items, now, { ...options, drains: bus?.status === 'read' ? drainsAt(bus.file, now, BOARD_BUS.busReads) : [] }),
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

function busLines(ui: Ui, bus: BusReading, all: boolean): string[] {
  switch (bus.status) {
    case 'read': return screenLines(bus.facts, ui.lore, all)
    case 'absent': return [ui.lore.boardBusAbsent(bus.file)]
    case 'unreadable': return [ui.lore.boardBusUnreadable(bus.file, bus.reason)]
  }
}

export function ownerShellIn(folder: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): ShellPort {
  return new OwnerShells({ folder, platform, env })
}

const BOARD_PAGE_FILE = /^\/(board(?:-[\w.-]+)?\.(html|js))$/
const XTERM_PACKAGE = '@xterm/xterm'
const XTERM_STYLE_FROM_SCRIPT = path.join('..', 'css', 'xterm.css')
const SERVED_TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' }

export interface PageSources {
  boardDirectory: string
  xtermScript: string | null
}

export function xtermScriptFile(resolve: (specifier: string) => string = specifier => import.meta.resolve(specifier)): string | null {
  try {
    return fileURLToPath(resolve(XTERM_PACKAGE))
  }
  catch {
    return null
  }
}

function servedFrom(file: string, type: string): ServedFile | null {
  return existsSync(file) ? { type: SERVED_TYPES[type]!, body: readFileSync(file) } : null
}

export function boardPageFiles(sources: PageSources): PageFiles {
  const xterm = sources.xtermScript === null ? {} : { [XTERM_ROUTES.script]: [sources.xtermScript, 'js'], [XTERM_ROUTES.style]: [path.resolve(path.dirname(sources.xtermScript), XTERM_STYLE_FROM_SCRIPT), 'css'] }
  return (pathname) => {
    const asset = Object.hasOwn(xterm, pathname) ? xterm[pathname]! : null
    if (asset !== null)
      return servedFrom(asset[0], asset[1])
    const board = BOARD_PAGE_FILE.exec(pathname === '/' ? `/${BOARD_PAGE}` : pathname)
    return board === null ? null : servedFrom(path.join(sources.boardDirectory, board[1]!), board[2]!)
  }
}

export function ownerBoardPage(env: NodeJS.ProcessEnv, dir: string = process.cwd()): PageFiles {
  return boardPageFiles({ boardDirectory: busDirOf(busPathOf(env, homedir(), dir)), xtermScript: xtermScriptFile() })
}

export function startBoardTerminal(ask: TerminalAsk, env: NodeJS.ProcessEnv, ownerDirectory: string, inSession: SessionMarks, shell: ShellPort = ownerShellIn(process.cwd(), env), page: PageFiles = ownerBoardPage(env)): Promise<TerminalOpening> {
  return openOwnerTerminal(ask, env, { ownerDirectory, shell, inSession, page })
}

export function printBoardTerminal(ui: Ui, server: TerminalServer, folder: string = process.cwd()): void {
  ui.line(ui.lore.boardTerminal.listening(server.url, server.tokenFile))
  ui.line(ui.lore.boardTerminal.openPage(server.pageUrl))
  ui.line(ui.lore.boardTerminal.shellIn(folder, ui.lore.boardTerminal.ptyInstall))
}

export function printBoard(ui: Ui, reading: BoardReading): number {
  if (reading.header !== undefined)
    ui.line(ui.lore.boardHeader(reading.header.version, reading.header.mode))
  if (reading.bus !== undefined && !(reading.geek && reading.bus.status === 'read')) {
    for (const line of [...busLines(ui, reading.bus, reading.all), ...drainLines(ui.lore, reading.view.drains), ...healLines(ui.lore, reading.heal ?? null), ...gateRunsLines((role, task, detail) => ui.lore.boardServiceLine(role, task, undefined, detail), reading.gateRuns ?? null)])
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
    sources: {
      ledger: { status: reading.ledgerPresent ? 'read' : 'absent', file: ledgerFile(reading), malformed: reading.ledger.malformed },
      prs: prsSource(prs),
    },
    rows: view.rows.map(row => ({ task: row.task, path: row.path, stage: row.stage, state: row.state, at: Number.isNaN(row.at.getTime()) ? null : row.at.toISOString(), next: row.next, tone: row.tone, stale: row.stale, shown: row.shown })),
    unknown: unknownTally(reading),
  }
}
