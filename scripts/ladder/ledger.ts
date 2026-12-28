import type { TokenCount } from '../../src/commands/cost/ledger.js'
import type { EitherJournal } from '../core/card/card-reads.js'
import type { LedgerStage } from './watch-ledger.js'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { LEDGER_FILE, parseLedgerLine } from '../../src/commands/cost/ledger.js'
import { wiredBusOf } from '../../src/commands/run-record.js'
import { LADDER_RUN } from '../core/events/events.js'
import { readLedgerStage } from './watch-ledger.js'

export const MALFORMED_LEDGER_LINE = 'malformed ledger line'
export const NO_LADDER_RUN = 'no ladder run'

const LEDGER_ROW_SCHEMA = 'contract/contours/ledger-row.schema.json'
const RUN_MISSING = 'missing or invalid: run'
const EITHER_JOURNAL: EitherJournal = 'either'

export interface RunRow {
  id: number
  payload: string
}

export interface LadderRuns {
  readonly lastEventId: (busPath: string) => number
  readonly lastRun: (busPath: string, card: number, after: number) => RunRow | null
}

interface ClosableBus {
  close: () => void
}

export interface LadderRunQuery {
  types: string[]
  card: number
  since: number
  legacy: EitherJournal
}

export interface LadderRunParts<Db extends ClosableBus> {
  readonly openReadOnly: (busPath: string) => Db
  readonly lastEventId: (db: Db) => number
  readonly latest: (db: Db, query: LadderRunQuery) => RunRow | null
}

export type RunSource
  = | { kind: 'bus', busPath: string, card: number, runsPath: string, runs: LadderRuns }
    | { kind: 'file', runsPath: string }

export interface RunMark {
  event: number
  line: number
}

export interface LadderOutcome {
  status: string
  run: string | null
  iterations: number | null
  actual: { tokens: TokenCount, minutes: number } | null
  argsSha256?: string
}

function ledgerLines(runsPath: string): string[] {
  if (!existsSync(runsPath))
    return []
  return readFileSync(runsPath, 'utf8').split('\n').filter(line => line !== '')
}

export function ladderRunsOf<Db extends ClosableBus>(parts: LadderRunParts<Db>): LadderRuns {
  const withReadOnlyBus = <T>(busPath: string, read: (db: Db) => T): T => {
    const db = parts.openReadOnly(busPath)
    try {
      return read(db)
    }
    finally {
      db.close()
    }
  }
  return {
    lastEventId: busPath => withReadOnlyBus(busPath, parts.lastEventId),
    lastRun: (busPath, card, after) => withReadOnlyBus(busPath, (db) => {
      const run = parts.latest(db, { types: [LADDER_RUN], card, since: after, legacy: EITHER_JOURNAL })
      return run === null ? null : { id: run.id, payload: run.payload }
    }),
  }
}

export function ledgerPathOf(root: string): string {
  return path.join(root, LEDGER_FILE)
}

export function runSourceOf(worktree: string, card: number, runs: LadderRuns, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): RunSource {
  const busPath = wiredBusOf({ dir: worktree, env, home })
  const runsPath = ledgerPathOf(worktree)
  return busPath === null ? { kind: 'file', runsPath } : { kind: 'bus', busPath, card, runsPath, runs }
}

export function ladderRunMark(source: RunSource): RunMark {
  const line = ledgerLines(source.runsPath).length
  if (source.kind === 'file')
    return { event: 0, line }
  return { event: source.runs.lastEventId(source.busPath), line }
}

function lastLineOf(runsPath: string, after: number): RunRow | null {
  const lines = ledgerLines(runsPath)
  return lines.length > after ? { id: lines.length, payload: lines[lines.length - 1]! } : null
}

function lastEventOf(source: Extract<RunSource, { kind: 'bus' }>, after: number): RunRow | null {
  return source.runs.lastRun(source.busPath, source.card, after)
}

function lastRunOf(source: RunSource, after: RunMark): RunRow | null {
  return (source.kind === 'bus' ? lastEventOf(source, after.event) : null) ?? lastLineOf(source.runsPath, after.line)
}

export function readLadderOutcome(source: RunSource, after: RunMark): LadderOutcome {
  const row = lastRunOf(source, after)
  if (row === null)
    return { status: NO_LADDER_RUN, run: null, iterations: null, actual: null }

  const last = parseLedgerLine(row.payload)
  if (typeof last === 'string')
    return { status: `${MALFORMED_LEDGER_LINE}: ${last}`, run: null, iterations: null, actual: null }
  return {
    status: last.status,
    run: last.run,
    iterations: last.attempts.length,
    actual: { tokens: last.tokens, minutes: last.seconds / 60 },
    ...(last.argsSha256 === undefined ? {} : { argsSha256: last.argsSha256 }),
  }
}

export function readLadderStage(source: RunSource): LedgerStage | null {
  const row = source.kind === 'bus' ? lastEventOf(source, 0) : null
  if (source.kind === 'file' || row === null)
    return readLedgerStage(source.runsPath)
  const entry = parseLedgerLine(row.payload)
  if (typeof entry !== 'string' && entry.run !== null)
    return { kind: 'entry', status: entry.status, run: entry.run }
  const fault = typeof entry === 'string' ? entry : RUN_MISSING
  throw new Error(`${LADDER_RUN} event ${row.id} in ${source.busPath} is not a ledger row by ${LEDGER_ROW_SCHEMA} (${fault}): ${row.payload.slice(0, 120)}`)
}

function ledgerKey(line: string): string {
  const entry = parseLedgerLine(line)
  return typeof entry !== 'string' && entry.run !== null ? `run ${entry.run}` : `line ${line}`
}

function stepCacheKey(line: string): string {
  try {
    const run = (JSON.parse(line) as { run?: unknown }).run
    return typeof run === 'string' ? `run ${run}` : `line ${line}`
  }
  catch {
    return `line ${line}`
  }
}

function carryLines(fromPath: string, intoPath: string, keyOf: (line: string) => string): number {
  const present = new Set(ledgerLines(intoPath).map(keyOf))
  const missing: string[] = []
  for (const line of ledgerLines(fromPath)) {
    const key = keyOf(line)
    if (present.has(key))
      continue
    present.add(key)
    missing.push(line)
  }
  if (missing.length === 0)
    return 0
  const existing = existsSync(intoPath) ? readFileSync(intoPath, 'utf8') : ''
  const separator = existing === '' || existing.endsWith('\n') ? '' : '\n'
  mkdirSync(path.dirname(intoPath), { recursive: true })
  appendFileSync(intoPath, `${separator}${missing.map(line => `${line}\n`).join('')}`)
  return missing.length
}

export function carryLedgerLines(fromPath: string, intoPath: string): number {
  return carryLines(fromPath, intoPath, ledgerKey)
}

export function carryStepCacheLines(fromPath: string, intoPath: string): number {
  return carryLines(fromPath, intoPath, stepCacheKey)
}
