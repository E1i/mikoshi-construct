import type { LoadReading, MachineLoad } from '../core/machine-sessions.js'
import type { Programs } from '../ports/child-process.js'
import type { ProcessSnapshot } from '../ports/process-table.js'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { machineSessions, MEASURED_LOAD } from '../core/machine-sessions.js'
import { SAME_START_MS, sameStart } from '../core/process-listing.js'
import { processPrograms } from '../ports/child-process.js'
import { CLIENT_SANDBOX_DIRECTORY } from '../ports/client/claude/adapter.js'
import { lstartOf, OsProcessTable } from '../ports/process-table.js'
import { killedAgainLine, launchLine, repairedRun } from '../ports/tree-publish.js'
import { pidAlive } from './pid-alive.js'

export const LOCK_DIR_VARIABLE = 'CONSTRUCT_QUALITY_LOCK_DIR'
export const HELD_VARIABLE = 'CONSTRUCT_QUALITY_LOCK_HELD'
export const LOG_FILE = 'lock.log'
export const WORKER_LIMIT_VARIABLE = 'VITEST_MAX_WORKERS'
const RUNS_A_REVIEW_LEAVES_ROOM_FOR = 1
const HELD = 'held'
const HOLDER_FILE = 'holder.json'
const POLL_MS = 1000
export const OVERLOAD_WAIT_MS = 5 * 60_000
const PREFIX = '[quality-lock] '
const SESSIONS_DIR = 'sessions'
const SESSION_FILE_SUFFIX = '.json'
const SESSION_NAME_LENGTH = 16
const OWN_START = new Date(Date.now() - process.uptime() * 1000).toISOString()

export interface Holder { pid: number, cwd: string, at: string }

interface SessionRecord { tree: string, pid: number, workers?: number, started?: string }

interface StoredRun { file: string, run: SessionRecord }

export type ProcessStarts = ReadonlyMap<number, string | null>

export interface BudgetDeps {
  dir: string
  reads?: readonly string[]
  tree: string
  pid: number
  cores: number
  busy?: number
  sessionLimit: number
  dedicated?: boolean
  workers?: number
  started?: string
  startsNow?: () => ProcessStarts | null
  isAlive: (pid: number) => boolean
}

export type LockEvent
  = | { event: 'wait', pid: number, cwd: string, at: string, holder: Holder }
    | { event: 'stale', pid: number, cwd: string, at: string, holder: Holder }
    | { event: 'start', pid: number, cwd: string, at: string }
    | { event: 'end', pid: number, cwd: string, at: string, exitCode: number }
    | { event: 'overload', pid: number, cwd: string, at: string, load: LoadReading }

export interface LockDeps {
  dir: string
  pid: number
  cwd: string
  now: () => Date
  isAlive: (pid: number) => boolean
  sleep: (ms: number) => Promise<void>
  say: (line: string) => void
  run: () => Promise<number>
  overload?: () => LoadReading | null
}

function log(dir: string, entry: LockEvent): void {
  appendFileSync(path.join(dir, LOG_FILE), `${JSON.stringify(entry)}\n`)
}

function readHolder(dir: string): Holder | undefined {
  try {
    return JSON.parse(readFileSync(path.join(dir, HELD, HOLDER_FILE), 'utf8')) as Holder
  }
  catch {
    return undefined
  }
}

function tryTake(dir: string, holder: Holder): boolean {
  const staged = mkdtempSync(path.join(dir, `${HELD}-${holder.pid}-`))
  writeFileSync(path.join(staged, HOLDER_FILE), JSON.stringify(holder))
  try {
    renameSync(staged, path.join(dir, HELD))
    return true
  }
  catch {
    rmSync(staged, { recursive: true, force: true })
    return false
  }
}

function releaseStale(dir: string, holder: Holder): void {
  const parked = path.join(dir, `${HELD}-stale-${holder.pid}`)
  try {
    renameSync(path.join(dir, HELD), parked)
    rmSync(parked, { recursive: true, force: true })
  }
  catch {}
}

async function waitOutOverload(deps: LockDeps, me: { pid: number, cwd: string }, at: () => string): Promise<void> {
  const since = deps.now().getTime()
  let told = false
  for (let load = deps.overload?.() ?? null; load !== null; load = deps.overload?.() ?? null) {
    if (deps.now().getTime() - since >= OVERLOAD_WAIT_MS) {
      deps.say(`${PREFIX}the machine is still overloaded after ${OVERLOAD_WAIT_MS / 60_000} minutes; the run starts with the workers the load leaves`)
      return
    }
    if (!told) {
      told = true
      log(deps.dir, { event: 'overload', ...me, at: at(), load })
      deps.say(`${PREFIX}machine overloaded: load ${load.busy.toFixed(1)} on ${load.cores} cores; the run waits in the queue until the load falls`)
    }
    await deps.sleep(POLL_MS)
  }
}

export async function withQualityLock(deps: LockDeps): Promise<number> {
  mkdirSync(deps.dir, { recursive: true })
  const at = (): string => deps.now().toISOString()
  const me = { pid: deps.pid, cwd: deps.cwd }
  let waitingOn: number | undefined
  while (!tryTake(deps.dir, { ...me, at: at() })) {
    const holder = readHolder(deps.dir)
    if (holder === undefined) {
      await deps.sleep(POLL_MS)
      continue
    }
    if (!deps.isAlive(holder.pid)) {
      log(deps.dir, { event: 'stale', ...me, at: at(), holder })
      releaseStale(deps.dir, holder)
      continue
    }
    if (waitingOn !== holder.pid) {
      waitingOn = holder.pid
      log(deps.dir, { event: 'wait', ...me, at: at(), holder })
      deps.say(`${PREFIX}waiting for pid ${holder.pid} in ${holder.cwd}, holding since ${holder.at}`)
    }
    await deps.sleep(POLL_MS)
  }
  await waitOutOverload(deps, me, at)
  log(deps.dir, { event: 'start', ...me, at: at() })
  let exitCode = 1
  try {
    exitCode = await deps.run()
  }
  finally {
    log(deps.dir, { event: 'end', ...me, at: at(), exitCode })
    rmSync(path.join(deps.dir, HELD), { recursive: true, force: true })
  }
  return exitCode
}

export { pidAlive as isAlive }

function canWrite(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true })
    rmSync(mkdtempSync(path.join(dir, 'probe-')), { recursive: true, force: true })
    return true
  }
  catch {
    return false
  }
}

function documentedDir(home: string): string {
  return path.join(home, '.construct', 'quality')
}

const SANDBOX_QUEUE = path.join(CLIENT_SANDBOX_DIRECTORY, 'construct-quality')

export function queueDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const documented = documentedDir(home)
  return env[LOCK_DIR_VARIABLE] ?? (canWrite(documented) ? documented : SANDBOX_QUEUE)
}

export function budgetDirs(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string[] {
  const named = env[LOCK_DIR_VARIABLE]
  return named === undefined ? [documentedDir(home), SANDBOX_QUEUE] : [named]
}

export function workerBudget(cores: number, sessions: number): number {
  return Math.max(1, Math.floor((cores - 1) / Math.max(1, sessions)))
}

function workersPerSession(deps: BudgetDeps): number {
  return Math.max(1, Math.floor(deps.cores / deps.sessionLimit))
}

function sessionFile(sessions: string, tree: string, pid: number): string {
  return path.join(sessions, `${createHash('sha256').update(tree).digest('hex').slice(0, SESSION_NAME_LENGTH)}-${pid}${SESSION_FILE_SUFFIX}`)
}

function readSession(file: string): SessionRecord | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as SessionRecord
  }
  catch {
    return null
  }
}

function namesIn(sessions: string): string[] {
  try {
    return readdirSync(sessions).filter(entry => entry.endsWith(SESSION_FILE_SUFFIX))
  }
  catch {
    return []
  }
}

function removeIfAble(file: string): void {
  try {
    rmSync(file, { force: true })
  }
  catch {}
}

function storedRuns(dirs: readonly string[]): StoredRun[] {
  return dirs.flatMap(dir => namesIn(path.join(dir, SESSIONS_DIR)).flatMap((name) => {
    const file = path.join(dir, SESSIONS_DIR, name)
    const run = readSession(file)
    return run === null ? [] : [{ file, run }]
  }))
}

export function startsIn(snapshot: ProcessSnapshot): ProcessStarts | null {
  return snapshot.readable ? new Map(snapshot.rows.map(row => [row.pid, lstartOf(row)])) : null
}

export function writtenBeforeStart(file: string, start: string): boolean {
  try {
    return statSync(file).mtimeMs + SAME_START_MS <= Date.parse(start)
  }
  catch {
    return false
  }
}

function numberIsReused({ file, run }: StoredRun, starts: ProcessStarts | null): boolean {
  const start = starts?.get(run.pid) ?? null
  if (start === null)
    return false
  return run.started === undefined ? writtenBeforeStart(file, start) : !sameStart(run.started, start)
}

function startsOrNone(deps: BudgetDeps): ProcessStarts | null {
  try {
    return deps.startsNow?.() ?? null
  }
  catch {
    return null
  }
}

function liveRuns(deps: BudgetDeps): SessionRecord[] {
  const stored = storedRuns(deps.reads ?? [deps.dir]).map(entry => ({ ...entry, numberAlive: deps.isAlive(entry.run.pid) }))
  const isOwn = (run: SessionRecord): boolean => run.pid === deps.pid && run.started === deps.started
  const starts = stored.some(({ run, numberAlive }) => numberAlive && !isOwn(run)) ? startsOrNone(deps) : null
  return stored.flatMap((entry) => {
    if (entry.numberAlive && (isOwn(entry.run) || !numberIsReused(entry, starts)))
      return [entry.run]
    removeIfAble(entry.file)
    return []
  })
}

export function grantedWorkers(reads: readonly string[], recorded: ProcessStarts): number {
  return storedRuns(reads)
    .filter(entry => recorded.has(entry.run.pid) && !numberIsReused(entry, recorded))
    .reduce((sum, { run }) => sum + (run.workers ?? 0), 0)
}

function largestGrantByTree(runs: readonly SessionRecord[], fair: number): Map<string, number> {
  const grants = new Map<string, number>()
  for (const run of runs)
    grants.set(run.tree, Math.max(grants.get(run.tree) ?? 0, run.workers ?? fair))
  return grants
}

function writeRun(deps: BudgetDeps, workers?: number): void {
  const sessions = path.join(deps.dir, SESSIONS_DIR)
  mkdirSync(sessions, { recursive: true })
  const file = sessionFile(sessions, deps.tree, deps.pid)
  const staged = `${file}.tmp`
  const record: SessionRecord = { tree: deps.tree, pid: deps.pid, ...(workers === undefined ? {} : { workers }), ...(deps.started === undefined ? {} : { started: deps.started }) }
  writeFileSync(staged, JSON.stringify(record))
  renameSync(staged, file)
}

export function registerRun(deps: BudgetDeps): void {
  writeRun(deps)
}

function grantTheMachineFixes(deps: BudgetDeps): number | undefined {
  if (deps.dedicated === true)
    return workerBudget(deps.cores, 1)
  return deps.workers
}

export function runGrant(deps: BudgetDeps, runsToLeaveRoomFor = 0): number {
  const runs = liveRuns(deps)
  const fixed = grantTheMachineFixes(deps)
  if (fixed !== undefined)
    return fixed
  const trees = new Set(runs.map(run => run.tree))
  trees.add(deps.tree)
  const fair = workerBudget(deps.cores, trees.size + runsToLeaveRoomFor)
  const grants = largestGrantByTree(runs.filter(run => run.tree !== deps.tree), fair)
  const taken = [...grants.values()].reduce((sum, workers) => sum + workers, 0)
  const occupied = Math.max(taken, Math.ceil(deps.busy ?? 0))
  return Math.max(1, Math.min(fair, deps.cores - 1 - occupied, workersPerSession(deps)))
}

export function joinSession(deps: BudgetDeps, runsToLeaveRoomFor = 0): number {
  try {
    registerRun(deps)
    const workers = runGrant(deps, runsToLeaveRoomFor)
    writeRun(deps, workers)
    return workers
  }
  catch {
    return grantTheMachineFixes(deps) ?? Math.min(workerBudget(deps.cores, 1), workersPerSession(deps))
  }
}

export function leaveSession(deps: BudgetDeps): void {
  removeIfAble(sessionFile(path.join(deps.dir, SESSIONS_DIR), deps.tree, deps.pid))
}

function machineRun(tree: string, load: MachineLoad): BudgetDeps {
  const { busy, cores } = load.read()
  const machine = machineSessions(pidAlive)
  const workers = machine.workers()
  const startsNow = (): ProcessStarts | null => startsIn(new OsProcessTable().snapshot())
  return { dir: queueDir(), reads: budgetDirs(), tree, pid: process.pid, cores, busy, sessionLimit: machine.limit(), dedicated: !machine.keepsSessions(), ...(workers === null ? {} : { workers }), started: OWN_START, startsNow, isAlive: pidAlive }
}

export function joinReviewTree(tree: string, load: MachineLoad = MEASURED_LOAD): number {
  return joinSession(machineRun(tree, load), RUNS_A_REVIEW_LEAVES_ROOM_FOR)
}

export function leaveReviewTree(tree: string, load: MachineLoad = MEASURED_LOAD): void {
  leaveSession(machineRun(tree, load))
}

export function sessionWorkers(tree: string, load: MachineLoad = MEASURED_LOAD): number {
  return joinSession(machineRun(tree, load))
}

export function heavyStep(run: () => Promise<number>, dir: string = queueDir()): Promise<number> {
  if (process.env[HELD_VARIABLE] !== undefined)
    return run()
  return withQualityLock({
    dir,
    pid: process.pid,
    cwd: process.cwd(),
    now: () => new Date(),
    isAlive: pidAlive,
    sleep,
    say: line => process.stderr.write(`${line}\n`),
    run,
    overload: () => machineSessions(pidAlive).overload(),
  })
}

export async function runCommand(argv: string[], programs: Programs = processPrograms): Promise<number> {
  const { end, killedAgain } = await repairedRun(launchLine(argv), process.cwd(), async () => {
    const { exitCode, signal, startError } = await programs.start(argv[0]!, argv.slice(1), { input: 'terminal', output: 'terminal', errors: 'terminal', env: { ...process.env, [HELD_VARIABLE]: '1' } }).ended
    if (startError === null)
      return { status: exitCode, signal }
    process.stderr.write(`${PREFIX}${startError.message}\n`)
    return { status: 1, signal: null }
  })
  if (killedAgain !== null)
    process.stderr.write(`${PREFIX}${killedAgainLine(killedAgain).trim()}\n`)
  return end.status ?? (end.signal === null ? 1 : 128 + os.constants.signals[end.signal as NodeJS.Signals])
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  process.exitCode = await heavyStep(() => runCommand(argv))
}
