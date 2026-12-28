import type { Lore } from '../../ui/lore/index.js'
import type { CostBus } from './bus.js'
import type { DaemonCostReport } from './daemon.js'
import type { ExpectResult } from './expect.js'
import type { CostSource } from './source.js'
import type { StepCache } from './step-cache.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { defaultBusPath } from '../../../scripts/core/layout/bus-path.js'
import { VERSION } from '../../version.js'
import { defaultShiftRoot, readCheapClasses } from './cheap.js'
import { readDaemonObjects } from './daemon.js'
import { readEddies } from './eddies.js'
import { expectFor, stepsOfRepository } from './expect.js'
import { hasLedgerFindings, LEDGER_FILE, parseLedgerLine, readLedger, reconcile, summarizeLedger, withoutTokenTotals } from './ledger.js'
import { resolveRuntime } from './runtime.js'
import { claudeProjectsDir, costSourceFor, recordingSource } from './source.js'
import { readStepCache, recordRunSteps } from './step-cache.js'
import { readTurnJournal } from './turns.js'

export type { CostBus } from './bus.js'
export { cheapClass, cheapForecast, cheapForecastOf, cheapRows, defaultShiftRoot, readCheapClasses, readCheapTasks, sessionTokens, SHIFT_JOURNAL_FILE } from './cheap.js'
export type { CheapClassReading, CheapForecast, CheapNote, CheapReading, CheapRow, CheapSample, CheapSession, CheapTask } from './cheap.js'
export { EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR, readEddies } from './eddies.js'
export { EFFORTS, expectFor, expectLines, expectRefusal, formatContour, formatRoleExpect, formatStepExpect, formatTokens, knownSteps, readLedgerEntries, stepExpects, stepsOfRepository } from './expect.js'
export type { ExpectHead, ExpectInput, ExpectResult, ImplementSubsample, RoleBand, RoleMinutes, SampleRow, SampleSource, StepExpect, Subsample } from './expect.js'
export { CAUSES, LEDGER_FILE, readLedger, reconcile, summarizeLedger, TOKEN_SOURCES } from './ledger.js'
export type { Cause, LedgerEntry, LedgerSummary, MalformedLedgerLine, Reconciliation, TokenCount, TokenSource } from './ledger.js'
export { COST_EXIT, COST_JSON_SCHEMA_VERSION, costJson, printCost } from './report.js'
export { resolveRuntime } from './runtime.js'
export { median, MINIMUM_SAMPLE } from './sample.js'
export { ClaudeCodeCostSource, collectWorkflowRuns, costSourceFor, projectKey, recordingSource } from './source.js'
export type { CostReport, CostSource, CostStatus, Runtime } from './source.js'
export { readStepCache, STEP_CACHE_FILE } from './step-cache.js'
export type { StepCache } from './step-cache.js'
export { STEPS } from './steps.js'
export type { RunDecomposition, RunStep, Step, UnreadAgent } from './steps.js'
export { readTurnJournal, TURN_JOURNAL_FILE } from './turns.js'
export type { MalformedTurnLine, TurnSummary } from './turns.js'
export { tokensWithoutCacheReads, weighted } from './usage.js'
export type { AgentUsage, Usage, WorkflowRun } from './usage.js'

export function recordedSteps(cwd: string, runs: string[], source: CostSource | null): StepCache {
  return source != null && source.readable() ? recordRunSteps(cwd, runs, run => source.steps(run)) : readStepCache(cwd)
}

export interface CostReportOptions {
  bus: CostBus
  projectsDir?: string
  shiftRoot?: string
  busPath?: string
  env?: NodeJS.ProcessEnv
  version?: string
}

export function costReport(cwd: string, options: CostReportOptions): DaemonCostReport {
  const version = options.version ?? VERSION
  const runtime = resolveRuntime(cwd, options.env ?? process.env)
  const reading = readLedger(cwd, options.bus)
  const ledger = summarizeLedger(reading)
  const reported = hasLedgerFindings(ledger)
  const turns = readTurnJournal(cwd)
  const eddies = readEddies(cwd)
  const projectsDir = options.projectsDir ?? claudeProjectsDir()
  const cheap = readCheapClasses(options.shiftRoot ?? defaultShiftRoot(), projectsDir, options.busPath ?? defaultBusPath(), options.bus)
  const source = costSourceFor(runtime, projectsDir)
  if (source == null || !source.readable())
    return { status: 'unsupported', runtime, version, turns, eddies, cheap, ...(reported ? { ledger: withoutTokenTotals(ledger) } : {}) }
  const ledgerRuns = reading.entries.map(entry => entry.run).filter(run => run != null)
  const result = source.read(cwd, ledgerRuns)
  recordedSteps(cwd, ledgerRuns, source)
  const daemon = readDaemonObjects(cwd, projectsDir)
  const joinable = result.status === 'ok' || result.status === 'empty'
  return {
    runtime,
    version,
    turns,
    eddies,
    cheap,
    ...result,
    ...(daemon.length > 0 ? { daemon } : {}),
    ...(reported ? { ledger } : {}),
    ...(joinable && (reported || result.runs.length > 0) ? { reconciliation: reconcile(reading.entries, result.runs) } : {}),
  }
}

function ledgerLines(cwd: string): string[] | null {
  const file = path.join(cwd, LEDGER_FILE)
  if (!existsSync(file))
    return null
  return readFileSync(file, 'utf8').split('\n').filter(line => line.trim() !== '')
}

function runsOf(lines: string[]): string[] {
  return lines.map(parseLedgerLine).flatMap(entry => typeof entry === 'string' || entry.run === null ? [] : [entry.run])
}

export function costExpect(cwd: string, options: { effort?: string, lore: Lore, warnings: string[] }): ExpectResult {
  const lines = ledgerLines(cwd)
  const runSteps = options.effort === undefined ? undefined : stepsOfRepository(cwd, runsOf(lines ?? []), options.warnings, options.lore, recordingSource())
  return expectFor({ ledgers: [{ source: LEDGER_FILE, lines }], effort: options.effort, runSteps }, options.lore)
}
