import type { Ui } from '../../ui/console.js'
import type { Signal, SignalStyle } from '../../ui/signal.js'
import type { CheapClassReading, CheapReading } from './cheap.js'
import type { DaemonCostReport } from './daemon.js'
import type { EddiesSummary } from './eddies.js'
import type { LedgerSummary, Reconciliation, TokenCount } from './ledger.js'
import type { CostReport, CostStatus } from './source.js'
import type { TurnSummary } from './turns.js'
import type { WorkflowRun } from './usage.js'
import { renderSignal, themePainter } from '../../ui/signal.js'
import { EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR } from './eddies.js'
import { MINIMUM_SAMPLE } from './sample.js'
import { TURN_JOURNAL_FILE } from './turns.js'
import { add, emptyUsage, PRICE_RELATIVE_TO_INPUT, tokensWithoutCacheReads, weighted } from './usage.js'

export const COST_EXIT: Record<CostStatus, number> = {
  ok: 0,
  empty: 0,
  mismatch: 1,
  unknown: 1,
  unsupported: 3,
}

export const COST_JSON_SCHEMA_VERSION = 1

function selectRuns(report: CostReport, last: boolean): WorkflowRun[] {
  const runs = report.runs ?? []
  return last ? runs.slice(-1) : runs
}

export function costJson(report: DaemonCostReport, last: boolean): Record<string, unknown> {
  const runs = selectRuns(report, last)
  return {
    schemaVersion: COST_JSON_SCHEMA_VERSION,
    status: report.status,
    runtime: report.runtime,
    version: report.version,
    ...(report.key == null ? {} : { key: report.key }),
    ...(report.candidates == null || report.candidates.length === 0 ? {} : { candidates: report.candidates }),
    ...(runs.length === 0 ? {} : { runs }),
    ...(report.daemon == null ? {} : { daemon: report.daemon }),
    ...(report.ledger == null ? {} : { ledger: report.ledger }),
    ...(report.reconciliation == null ? {} : { reconciliation: report.reconciliation }),
    turns: report.turns,
    eddies: report.eddies,
  }
}

function fmt(value: number): string {
  return value.toLocaleString('en-US')
}

function tokens(value: TokenCount): string {
  return value === 'unknown' ? 'unknown' : fmt(value)
}

function printLedger(ui: Ui, ledger: LedgerSummary | undefined, reconciliation: Reconciliation | undefined): void {
  if (ledger == null && reconciliation == null)
    return
  if (ledger != null) {
    ui.line(ui.theme.dim(ui.lore.ledgerCounts(ledger.runs, ledger.agents, ledger.failures, tokens(ledger.tokens))))
    if (ledger.malformed.length > 0)
      ui.glitch(ui.lore.ledgerMalformed(ledger.malformed.length), ledger.malformed.map(entry => `line ${entry.line}: ${entry.reason}`))
  }
  if (reconciliation == null)
    return
  ui.line(ui.theme.dim(ui.lore.ledgerDrift(reconciliation.entriesWithoutSession.length, reconciliation.sessionsWithoutEntry.length, reconciliation.unjoinable)))
  for (const run of reconciliation.entriesWithoutSession)
    ui.line(ui.theme.dim(`    ${run}: ${ui.lore.ledgerEntryWithoutSession}`))
  for (const run of reconciliation.sessionsWithoutEntry)
    ui.line(ui.theme.dim(`    ${run}: ${ui.lore.ledgerSessionWithoutEntry}`))
}

function printTurns(ui: Ui, turns: TurnSummary): void {
  if (turns.status === 'not recorded') {
    ui.line(ui.theme.dim(ui.lore.turnsNotRecorded(TURN_JOURNAL_FILE)))
    return
  }
  ui.line(ui.theme.dim(ui.lore.turnsCounts(turns.turns, turns.sessions, fmt(tokensWithoutCacheReads(turns.main)), fmt(tokensWithoutCacheReads(turns.subagents)), turns.unmeasured, turns.unread, turns.gaps)))
  if (turns.malformed.length > 0)
    ui.glitch(ui.lore.turnsMalformed(turns.malformed.length), turns.malformed.map(entry => `line ${entry.line}: ${entry.reason}`))
}

function printEddies(ui: Ui, eddies: EddiesSummary): void {
  if (eddies.status === 'not recorded') {
    ui.line(ui.theme.dim(ui.lore.eddiesNotRecorded(EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR)))
    return
  }
  const { measured, sessions, unreadStates, malformed } = eddies
  ui.line(ui.theme.dim(measured == null
    ? ui.lore.eddiesNoTranscripts(EDDIES_STATE_DIR)
    : ui.lore.eddiesTranscripts(measured.transcripts, fmt(measured.tokens.input), fmt(measured.tokens.cacheWrite), fmt(measured.tokens.cacheRead))))
  ui.line(ui.theme.dim(sessions.length === 0 ? ui.lore.eddiesNoSessions(EDDIES_JOURNAL_FILE) : ui.lore.eddiesSessions(sessions.length)))
  for (const { session, spent, limit, at } of sessions)
    ui.line(ui.theme.dim(`    ${ui.lore.eddiesSession(session, fmt(Math.round(spent)), fmt(limit), at)}`))
  if (unreadStates > 0)
    ui.glitch(ui.lore.eddiesUnreadStates(unreadStates, EDDIES_STATE_DIR))
  if (malformed.length > 0)
    ui.glitch(ui.lore.eddiesMalformed(malformed.length), malformed.map(entry => `line ${entry.line}: ${entry.reason}`))
}

function tenths(value: number): number {
  return Math.round(value * 10) / 10
}

function cheapSignal(ui: Ui, cheap: CheapReading, { forecast, tasks, notes }: CheapClassReading): Signal {
  return {
    CONTRACT: ui.lore.costCheapContract(forecast.taskClass, cheap.shiftRoot, cheap.bus),
    EXPECT: forecast.kind === 'forecast'
      ? ui.lore.costCheapForecast(fmt(forecast.tokens), tenths(forecast.minutes), forecast.taskClass, forecast.n)
      : ui.lore.costCheapNone(forecast.taskClass, forecast.n, MINIMUM_SAMPLE),
    ACTION: ui.lore.costCheapAction(tasks, forecast.n, cheap.projectsDir, notes),
    RESULT: forecast.kind === 'forecast' ? ui.lore.costCheapResultForecast : ui.lore.costCheapResultNone,
  }
}

function printCheap(ui: Ui, cheap: CheapReading | undefined): void {
  if (cheap == null)
    return
  const style: SignalStyle = { ascii: ui.theme.name === 'plain', paint: themePainter(ui.theme) }
  const blocks = cheap.classes.length === 0
    ? [renderSignal(ui.lore.costCheapNoTasksTitle, {
        CONTRACT: ui.lore.costCheapNoTasksContract(cheap.shiftRoot, cheap.bus),
        EXPECT: ui.lore.costCheapNoTasksExpect(cheap.shiftRoot, cheap.bus),
        ACTION: ui.lore.costCheapNoTasksAction(cheap.shiftRoot, cheap.bus),
        RESULT: ui.lore.costCheapResultNone,
      }, style, 'grey')]
    : cheap.classes.map(reading => renderSignal(ui.lore.costCheapTitle(reading.forecast.taskClass), cheapSignal(ui, cheap, reading), style, reading.forecast.kind === 'forecast' ? undefined : 'grey'))
  for (const block of blocks) {
    ui.line()
    for (const line of block)
      ui.line(line)
  }
}

function printRuns(ui: Ui, runs: WorkflowRun[]): void {
  const grand = emptyUsage()
  for (const run of runs) {
    ui.line(`${ui.theme.accent(run.run)} ${ui.theme.dim(`${run.startedAt} · ${run.total.models.join(', ')}`)}`)
    for (const agent of run.agents)
      ui.line(`  ${agent.type.padEnd(12)} ${agent.label.padEnd(28)} calls ${String(agent.usage.calls).padStart(3)}  in ${fmt(agent.usage.input).padStart(8)}  cache-w ${fmt(agent.usage.cacheWrite).padStart(9)}  cache-r ${fmt(agent.usage.cacheRead).padStart(10)}  out ${fmt(agent.usage.output).padStart(7)}`)
    ui.line(`  ${ui.theme.bold(ui.lore.costRunTotal(fmt(tokensWithoutCacheReads(run.total)), run.total.calls, fmt(weighted(run.total))))}`)
    ui.line()
    add(grand, run.total)
  }
  if (runs.length > 1)
    ui.line(ui.theme.bold(ui.lore.costRunsTotal(runs.length, fmt(tokensWithoutCacheReads(grand)), grand.calls, fmt(weighted(grand)), PRICE_RELATIVE_TO_INPUT.cacheWrite, PRICE_RELATIVE_TO_INPUT.cacheRead, PRICE_RELATIVE_TO_INPUT.output)))
}

export function printCost(ui: Ui, report: CostReport, last: boolean): number {
  ui.line(ui.theme.dim(ui.lore.costMeasuredBy(report.version)))
  const key = report.key ?? ''
  const candidates = report.candidates ?? []
  switch (report.status) {
    case 'unsupported':
      ui.glitch(ui.lore.costUnsupported(report.runtime))
      break
    case 'mismatch':
      ui.glitch(ui.lore.costKeyMismatch(key), candidates)
      break
    case 'unknown':
      ui.glitch(ui.lore.costKeyUnknown(key), candidates)
      break
    case 'empty':
      ui.glitch(ui.lore.costEmpty)
      break
    case 'ok':
      printRuns(ui, selectRuns(report, last))
      break
  }
  printLedger(ui, report.ledger, report.reconciliation)
  printTurns(ui, report.turns)
  printEddies(ui, report.eddies)
  printCheap(ui, report.cheap)
  return COST_EXIT[report.status]
}
