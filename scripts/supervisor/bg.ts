import type { BuildRun } from '../core/layout/built-entry.js'
import type { Programs } from '../ports/child-process.js'
import type { ProcessTable } from '../ports/process-table.js'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { buildOf, CheckoutBuild } from '../core/layout/built-entry.js'
import { BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE } from '../core/layout/bus-path.js'
import { FACTORY_RUNTIME } from '../core/layout/factory-paths.js'
import { GENERATION_VARIABLE, INSTANCE_VARIABLE, UNHANDED } from '../ports/bus-process-flags.js'
import { processPrograms } from '../ports/child-process.js'
import { rowsOf } from '../ports/process-table.js'
import { thisSystem } from '../ports/process/index.js'
import { REVIEW_MODEL_VARIABLE } from '../ports/session.js'
import { killedAgainLine, repairedStep } from '../ports/tree-publish.js'
import { pidAlive } from '../quality/pid-alive.js'
import { AGENT_ENV_FLAG, agentEnvStamp, STAMP_ENV } from './stamp.js'

export const PREFIX = '[bus:bg] '
export const SHADOW_LOG = 'shadow.log'
export const START_LOCK = 'bus-bg.lock'
export const START_LOCK_LIMIT_MS = 10 * 60 * 1000
export const RUN_SCRIPT = 'bus:run'
const ROOT_ENTRY = /-root\.ts$/

export function formerEntryOf(entry: string): string {
  return entry.replace(ROOT_ENTRY, '.ts')
}

export const BUS_RUN_MARKERS = [FACTORY_RUNTIME.busRunEntry, formerEntryOf(FACTORY_RUNTIME.busRunEntry), `--silent ${RUN_SCRIPT}`] as const
export const BUILD_DIR = 'dist'
export const BUILT_MODULE = '.js'

const FACTORY_SCRIPT = /^node --import tsx (scripts\/[\w/-]+)\.ts(?:\s|$)/
const SOURCE_MARKER = /^(scripts\/[\w/-]+)\.ts(?=\s|$)/
export const BUS_FLAG = '--bus'
const BUS_ARGUMENT = ` ${BUS_FLAG} `

export interface BgResult {
  stdout: string[]
  stderr: string[]
  exitCode: number
  alreadyRunning?: RunningProcess
  startingAs?: number
}

export interface RunningProcess {
  pid: number
  args: string
  bus?: string
}

export type ProcessList = () => RunningProcess[]

export interface DetachedLaunch {
  prefix: string
  script: string
  args: string[]
  markers: readonly string[]
  instanceFile?: string
  startLock: string
  log: string
  preflight?: () => string[]
}

export const BUS_RUN_LAUNCH: DetachedLaunch = {
  prefix: PREFIX,
  script: RUN_SCRIPT,
  args: [],
  markers: BUS_RUN_MARKERS,
  startLock: START_LOCK,
  log: SHADOW_LOG,
}

const GIT_ENTRY = '.git'

function realOrResolved(dir: string): string {
  try {
    return realpathSync(dir)
  }
  catch {
    return path.resolve(dir)
  }
}

export function isRunningCheckout(root: string, cwd: string = process.cwd()): boolean {
  return existsSync(path.join(root, GIT_ENTRY)) && realOrResolved(root) === realOrResolved(cwd)
}

export function installedPackage(moduleUrl: string = import.meta.url, checkout: (root: string) => boolean = isRunningCheckout): string | null {
  if (!moduleUrl.endsWith(BUILT_MODULE))
    return null
  const root = fileURLToPath(new URL('../../../', moduleUrl))
  return checkout(root) ? null : root
}

export function builtEntryOf(root: string, script: string): string {
  const scripts = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}
  const source = FACTORY_SCRIPT.exec(scripts[script] ?? '')?.[1]
  if (source === undefined)
    throw new Error(`${PREFIX}the package.json of ${root} names no factory entry for ${script}`)
  return path.join(root, BUILD_DIR, `${source}${BUILT_MODULE}`)
}

export const AGENT_ENV = ['BUS_RERUN', REVIEW_MODEL_VARIABLE, GH_ACCOUNT_VARIABLE] as const

export function handedIdentity(env: NodeJS.ProcessEnv, instance: string = randomUUID()): NodeJS.ProcessEnv {
  const generation = env[GENERATION_VARIABLE]
  return { [INSTANCE_VARIABLE]: instance, [GENERATION_VARIABLE]: generation === undefined || generation === '' ? UNHANDED : generation }
}

export function runsBusEntryItself(argv: readonly string[]): boolean {
  return thisSystem.outliving([process.execPath]).every((word, at) => argv[at] === word)
}

export const SPAWNED_KIND = 'spawned'

export function spawnedActor(script: string, instance: string): string {
  const kind = script.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-+|-+$/g, '')
  return `worker:${kind === '' ? SPAWNED_KIND : kind}:${instance}`
}

export type SpawnRecord = (env: NodeJS.ProcessEnv, script: string, handed: NodeJS.ProcessEnv, pid: number) => boolean

export interface StartOptions {
  now: () => number
  argv?: readonly string[]
  checkout?: string
  record?: SpawnRecord
  programs?: Programs
}

export function launchArgv(launch: DetachedLaunch = BUS_RUN_LAUNCH, installed: string | null = installedPackage(), bus?: string, env: NodeJS.ProcessEnv = {}): string[] {
  const stamped = [...launch.args, ...agentEnvStamp(AGENT_ENV, env)]
  const args = bus === undefined ? stamped : [...stamped, BUS_FLAG, path.resolve(bus)]
  if (installed === null)
    return thisSystem.outliving(['pnpm', '--silent', launch.script, ...args])
  return thisSystem.outliving([process.execPath, builtEntryOf(installed, launch.script), ...args])
}

export function carriesMarker(args: string, markers: readonly string[]): boolean {
  const command = argsBeforeBus(args)
  return markers.some(marker => command.includes(marker) || command.includes(marker.replace(SOURCE_MARKER, `$1${BUILT_MODULE}`)))
}

function runningIn(table: ProcessTable): RunningProcess[] {
  return rowsOf(table.snapshot()).map(row => ({ pid: row.pid, args: row.command }))
}

export function argsBeforeBus(args: string): string {
  const at = args.lastIndexOf(BUS_ARGUMENT)
  return at === -1 ? args : args.slice(0, at)
}

export function flagsInArgs(args: string): string[] {
  return argsBeforeBus(args).split(/\s+/).filter(token => token !== '')
}

export function stampedOtherwise(candidate: RunningProcess, env: NodeJS.ProcessEnv): boolean {
  const flags = flagsInArgs(candidate.args)
  const accountCleared = env[GH_ACCOUNT_VARIABLE] === ''
  return agentEnvStamp(AGENT_ENV, env).some(stamp => !flags.includes(stamp))
    || (accountCleared && flags.some(flag => flag.startsWith(`${AGENT_ENV_FLAG}.${GH_ACCOUNT_VARIABLE}.`)))
}

export function busInArgs(args: string): string | undefined {
  const at = args.lastIndexOf(BUS_ARGUMENT)
  const bus = at === -1 ? '' : args.slice(at + BUS_ARGUMENT.length).trim()
  return bus === '' ? undefined : bus
}

export function withBuses<T extends RunningProcess>(processes: T[]): T[] {
  return processes.map((candidate) => {
    const bus = busInArgs(candidate.args)
    return bus === undefined ? candidate : { ...candidate, bus }
  })
}

export function psList(table: ProcessTable): ProcessList {
  return () => withBuses(runningIn(table))
}

export function thisBus(env: NodeJS.ProcessEnv): string | undefined {
  const bus = env[BUS_DB_VARIABLE]
  return bus === undefined || bus === '' ? undefined : bus
}

export function servesBus(candidate: RunningProcess, bus: string | undefined): boolean {
  return bus === undefined || candidate.bus === undefined || !path.isAbsolute(candidate.bus) || path.resolve(candidate.bus) === path.resolve(bus)
}

export function servingBus<T extends RunningProcess>(processes: () => T[], bus: string | undefined): () => T[] {
  return () => processes().filter(candidate => servesBus(candidate, bus))
}

export function provenOnBus(candidate: RunningProcess, bus: string | undefined): boolean {
  return bus === undefined || (candidate.bus !== undefined && path.isAbsolute(candidate.bus) && path.resolve(candidate.bus) === path.resolve(bus))
}

export function instancesOf(processes: RunningProcess[], markers: readonly string[], bus?: string): RunningProcess[] {
  return processes.filter(candidate => candidate.pid !== process.pid && servesBus(candidate, bus) && carriesMarker(candidate.args, markers))
}

export function runningInstance(processes: RunningProcess[], markers: readonly string[], bus?: string): RunningProcess | undefined {
  return instancesOf(processes, markers, bus)[0]
}

export function runningBus(processes: RunningProcess[], bus?: string): RunningProcess | undefined {
  return runningInstance(processes, BUS_RUN_MARKERS, bus)
}

interface StartLock { holder: number, mtimeMs: number }

function readStartLock(file: string): StartLock | null {
  try {
    const { mtimeMs } = statSync(file)
    const holder = Number(readFileSync(file, 'utf8').trim())
    return Number.isInteger(holder) && holder > 0 ? { holder, mtimeMs } : null
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return null
    throw error
  }
}

export { pidAlive as alive }

function holdsStart({ holder, mtimeMs }: StartLock, processes: RunningProcess[], nowMs: number): boolean {
  if (nowMs - mtimeMs > START_LOCK_LIMIT_MS)
    return false
  const ownArgs = processes.find(candidate => candidate.pid === process.pid)?.args
  if (ownArgs === undefined)
    return pidAlive(holder)
  return processes.some(candidate => candidate.pid === holder && candidate.args === ownArgs)
}

function startHolder(lock: string, processes: ProcessList, now: () => number): number | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' })
      return null
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
        throw error
      const found = readStartLock(lock)
      if (found !== null && holdsStart(found, processes(), now()))
        return found.holder
      rmSync(lock, { force: true })
    }
  }
  return readStartLock(lock)?.holder ?? 0
}

export function startDetached(launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList, options: StartOptions): BgResult {
  const { prefix, script } = launch
  const { programs = processPrograms } = options
  const lock = path.join(busDir, launch.startLock)
  const log = path.join(busDir, launch.log)
  mkdirSync(busDir, { recursive: true })
  const holder = startHolder(lock, processes, options.now)
  if (holder !== null)
    return { stdout: [], stderr: [`${prefix}another start (pid ${holder}) is starting ${script} (${lock}); nothing started`], exitCode: 1, ...holder > 0 ? { startingAs: holder } : {} }
  try {
    const running = runningInstance(processes(), launch.markers, thisBus(env))
    if (running !== undefined)
      return { stdout: [], stderr: [`${prefix}${script} is already running as pid ${running.pid} (${running.args}); nothing started`], exitCode: 1, alreadyRunning: running }
    const problems = launch.preflight?.() ?? []
    if (problems.length > 0)
      return { stdout: [], stderr: [`${prefix}refused to start ${script}:`, ...problems.map(problem => `  ${problem}`)], exitCode: 1 }
    const handed = handedIdentity(env)
    const argv = options.argv ?? launchArgv(launch, installedPackage() ?? buildOf(options.checkout ?? process.cwd(), handed[GENERATION_VARIABLE]), thisBus(env), env)
    const [command, ...args] = argv
    const fd = openSync(log, 'a')
    try {
      const child = programs.start(command!, args, { detached: true, output: fd, errors: fd, env: { ...env, [STAMP_ENV]: '1', ...handed } })
      if (child.pid === null)
        return { stdout: [], stderr: [`${prefix}${command} did not start`], exitCode: 1 }
      if (!runsBusEntryItself(argv))
        options.record?.(env, script, handed, child.pid)
      if (launch.instanceFile !== undefined)
        writeFileSync(path.join(busDir, launch.instanceFile), `${child.pid}\n`)
      return { stdout: [String(child.pid), `${prefix}${args.join(' ')} · log ${log}`], stderr: [], exitCode: 0 }
    }
    finally {
      closeSync(fd)
    }
  }
  finally {
    rmSync(lock, { force: true })
  }
}

export type Starter = (launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList) => BgResult

export function detachedStart(options: StartOptions): Starter {
  return (launch, busDir, env, processes) => startDetached(launch, busDir, env, processes, options)
}

export const BUILD_SCRIPT = 'build'
export const BUILD_TIMEOUT_MS = 5 * 60_000

export function pnpmBuild(root: string, programs: Programs = processPrograms): ReturnType<BuildRun> {
  const { end: run, killedAgain } = repairedStep(`pnpm ${BUILD_SCRIPT}`, root, () => {
    const { exitCode: status, ...ran } = programs.run('pnpm', ['--silent', BUILD_SCRIPT], { cwd: root, timeoutMs: BUILD_TIMEOUT_MS })
    return { status, ...ran }
  })
  return { ok: run.status === 0, output: `${run.output}${run.errors}${(run.startError ?? run.runError)?.message ?? ''}${killedAgainLine(killedAgain)}` }
}

export function checkoutBuildOf(checkout: string = process.cwd(), installed: string | null = installedPackage(), run: BuildRun = pnpmBuild): CheckoutBuild | null {
  return installed === null ? new CheckoutBuild(checkout, run, PREFIX) : null
}

export function builtStart(start: Starter, build: CheckoutBuild | null): Starter {
  if (build === null)
    return start
  return (launch, busDir, env, processes) => {
    const generation = env[GENERATION_VARIABLE]
    const built = build.ensure(generation === UNHANDED ? undefined : generation)
    const started = start(launch, busDir, env, processes)
    return { ...started, stdout: [...built, ...started.stdout] }
  }
}

export function launchName(launch: DetachedLaunch): string {
  return [launch.script, ...launch.args].join(' ')
}

export function runBusBg(busDir: string, launches: DetachedLaunch[], env: NodeJS.ProcessEnv, processes: ProcessList, start: Starter): BgResult {
  const result: BgResult = { stdout: [], stderr: [], exitCode: 0 }
  const bus = thisBus(env)
  let up = 0
  for (const launch of launches) {
    const started = start(launch, busDir, env, processes)
    if (started.alreadyRunning !== undefined) {
      const proven = provenOnBus(started.alreadyRunning, bus)
      up += proven ? 1 : 0
      result.stdout.push(proven
        ? `${PREFIX}${launchName(launch)} is already running as pid ${started.alreadyRunning.pid}; left alone`
        : `${PREFIX}${launchName(launch)} is running as pid ${started.alreadyRunning.pid}, whose bus could not be read as ${bus}; left alone and not counted as running for it`)
      continue
    }
    if (started.startingAs !== undefined) {
      up += 1
      result.stdout.push(`${PREFIX}${launchName(launch)} is being started by another start, pid ${started.startingAs}; left to it`)
      continue
    }
    up += started.exitCode === 0 ? 1 : 0
    result.stdout.push(...started.stdout)
    result.stderr.push(...started.stderr)
    result.exitCode = Math.max(result.exitCode, started.exitCode)
  }
  if (launches.length > 0 && up === 0 && result.exitCode === 0) {
    result.stderr.push(`${PREFIX}started nothing for ${bus ?? busDir} and found nothing of it running; its factory is not up`)
    result.exitCode = 1
  }
  return result
}

export function printBg(result: BgResult): void {
  for (const line of result.stdout)
    console.log(line)
  for (const line of result.stderr)
    console.error(line)
  process.exitCode = result.exitCode
}
