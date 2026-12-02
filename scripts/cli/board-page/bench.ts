import type { DatabaseSync } from 'node:sqlite'
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { SNAPSHOT_FILE } from '../../core/bus-path.js'
import { appendEvent, BUSY_TIMEOUT_MS, openBus } from '../../core/db.js'
import { events } from '../../core/events-query.js'
import { ANSWER_STEP } from '../../core/events.js'
import { openDatabase } from '../../core/sqlite.js'
import { boardProjection, DISK_FILES } from '../board-page.js'
import { MainUpToDate } from '../board-warnings.js'

export const BENCH_PREFIX = '[board:bench] '
export const BENCH_PLANS = ['full', 'cards'] as const
export type BenchPlan = typeof BENCH_PLANS[number]
export const DEFAULT_RUNS = 20
export const ALLOWED_GROWTH = 0.1
export const BENCH_BUS_FILE = path.join(os.homedir(), '.construct', SNAPSHOT_FILE)
const BENCH_ACTOR = 'worker:bench:board'
const BENCH_STEP = 'bench'
const BENCH_TICK_MS = 5_000
const COPY_NAME = 'bus.db'
const HANDOFF_NAME = 'handoff.md'
const COPY_MODE = 0o600
const NO_CARD = 0
const P50 = 0.5
const P95 = 0.95
const RUNS_FLAG = '--runs'
const BUS_FLAG = '--bus'
const OUT_FLAG = '--out'
const AGAINST_FLAG = '--against'
const MEASURED_FLAG = '--measured'

export interface PlanTimes { p50: number, p95: number, runs: number }
export type BenchRun = Record<BenchPlan, PlanTimes>

export interface BenchOptions {
  bus: string
  runs: number
  out: string | null
  against: string | null
  measured: string | null
}

function offlineGithub(): never {
  throw new Error('the bench reads no GitHub')
}

export function percentile(samples: readonly number[], rank: number): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(rank * sorted.length) - 1)] ?? 0
}

export function planTimes(samples: readonly number[]): PlanTimes {
  return { p50: percentile(samples, P50), p95: percentile(samples, P95), runs: samples.length }
}

export function regressions(now: BenchRun, earlier: BenchRun): string[] {
  return BENCH_PLANS.filter(plan => now[plan].p95 > earlier[plan].p95 * (1 + ALLOWED_GROWTH))
    .map(plan => `${plan} p95 ${now[plan].p95.toFixed(1)} ms is over ${earlier[plan].p95.toFixed(1)} ms by more than ${ALLOWED_GROWTH * 100}%`)
}

export function benchLines(run: BenchRun): string[] {
  return BENCH_PLANS.map(plan => `${BENCH_PREFIX}${plan} p50 ${run[plan].p50.toFixed(1)} ms · p95 ${run[plan].p95.toFixed(1)} ms · ${run[plan].runs} runs`)
}

function flagValue(args: readonly string[], flag: string): string | null {
  const at = args.indexOf(flag)
  return at === -1 ? null : args[at + 1] ?? null
}

export function benchOptionsOf(args: readonly string[]): BenchOptions {
  const runs = Number(flagValue(args, RUNS_FLAG) ?? DEFAULT_RUNS)
  if (!Number.isInteger(runs) || runs < 1)
    throw new Error(`${RUNS_FLAG} takes a whole number of runs above 0`)
  return { bus: flagValue(args, BUS_FLAG) ?? BENCH_BUS_FILE, runs, out: flagValue(args, OUT_FLAG), against: flagValue(args, AGAINST_FLAG), measured: flagValue(args, MEASURED_FLAG) }
}

export function readBenchRun(file: string): BenchRun {
  const run = JSON.parse(readFileSync(file, 'utf8')) as Partial<BenchRun>
  for (const plan of BENCH_PLANS) {
    if (typeof run[plan]?.p95 !== 'number')
      throw new Error(`${file} holds no p95 for the ${plan} plan`)
  }
  return run as BenchRun
}

function newestCard(db: DatabaseSync): number {
  return events(db, { withCard: true, newestFirst: true, limit: 1 })[0]?.card_id ?? NO_CARD
}

class BenchCopy {
  readonly dir: string
  readonly bus: string
  private readonly writer: DatabaseSync
  readonly reader: DatabaseSync
  private builds = 0
  private touches = 0

  constructor(source: string) {
    this.dir = mkdtempSync(path.join(os.tmpdir(), 'board-bench-'))
    this.bus = path.join(this.dir, COPY_NAME)
    copyFileSync(source, this.bus)
    chmodSync(this.bus, COPY_MODE)
    this.writer = openBus(this.bus)
    this.reader = openDatabase(this.bus, { readOnly: true, timeout: BUSY_TIMEOUT_MS })
  }

  projection(): (now: Date) => number {
    const main = new MainUpToDate(offlineGithub, Date.now)
    const projection = boardProjection(this.reader, this.bus, BENCH_TICK_MS, DISK_FILES, path.join(this.dir, HANDOFF_NAME), main, () => {
      this.builds += 1
    })
    return (now) => {
      const before = this.builds
      const started = performance.now()
      projection.project(now)
      const took = performance.now() - started
      if (this.builds === before)
        throw new Error(`the board build failed on the copy ${this.bus}`)
      return took
    }
  }

  touchCard(card: number, at: Date): void {
    this.touches += 1
    appendEvent(this.writer, { ts: at.toISOString(), type: ANSWER_STEP, actor: BENCH_ACTOR, cardId: card, pr: null, head: null, dedupeKey: `${BENCH_ACTOR}:${ANSWER_STEP}:${this.touches}`, payload: { step: BENCH_STEP, seconds: 0 }, legacy: false })
  }

  card(): number {
    return newestCard(this.reader)
  }

  close(): void {
    this.reader.close()
    this.writer.close()
    rmSync(this.dir, { recursive: true, force: true })
  }
}

function fullTimes(copy: BenchCopy, runs: number): number[] {
  return Array.from({ length: runs }, () => copy.projection()(new Date()))
}

function cardsTimes(copy: BenchCopy, runs: number): number[] {
  const build = copy.projection()
  const start = Date.now()
  build(new Date(start))
  const card = copy.card()
  return Array.from({ length: runs }, (_, run) => {
    const now = new Date(start + run + 1)
    copy.touchCard(card, now)
    return build(now)
  })
}

export function measureBoard(source: string, runs: number): BenchRun {
  const copy = new BenchCopy(source)
  try {
    return { full: planTimes(fullTimes(copy, runs)), cards: planTimes(cardsTimes(copy, runs)) }
  }
  finally {
    copy.close()
  }
}

export function runBench(options: BenchOptions, write: (line: string) => void = line => process.stdout.write(`${line}\n`)): number {
  const run = options.measured === null ? measureBoard(options.bus, options.runs) : readBenchRun(options.measured)
  benchLines(run).forEach(write)
  if (options.out !== null)
    writeFileSync(options.out, `${JSON.stringify(run, null, 2)}\n`)
  if (options.against === null)
    return 0
  const over = regressions(run, readBenchRun(options.against))
  over.forEach(line => write(`${BENCH_PREFIX}${line}`))
  return over.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  try {
    process.exitCode = runBench(benchOptionsOf(process.argv.slice(2)))
  }
  catch (error) {
    console.error(`${BENCH_PREFIX}${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
  }
}
