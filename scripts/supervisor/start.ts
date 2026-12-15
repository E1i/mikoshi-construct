import type { WindowShard } from '../policy/shards.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import type { BgResult, ProcessList, RunningProcess } from './bg.js'
import type { SupervisorBus } from './composition.js'
import type { BusWorker, FactoryMode } from './workers.js'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { KEPT_BOARD_VARIABLE } from '../../src/commands/board/opener.js'
import { agentLabel, BUS_DB_VARIABLE, busDirOf, GH_ACCOUNT_VARIABLE, isOwnerCheckout, LAUNCH_AGENTS, OWNER_AGENT, OWNER_AGENT_FILE, pinBus } from '../core/bus-path.js'
import { SHARD_ISSUED, SHARD_REVOKED } from '../core/events.js'
import { ghostProtocolWord, MODE_FLAG, pnpmCommand, SAY_COMMAND, sayCommand, START_BIN } from '../core/owner-commands.js'
import { consumeOwnerWord, ownerChannelOfBus, USED_WORD } from '../owner/channel.js'
import { inForceInText, OWNER_SOURCE } from '../policy/decisions/decisions.js'
import { decisionsAdderOpeningTheBus, projectionText } from '../policy/decisions/projection.js'
import { allowLiveText, namesQueueLive } from '../policy/live-decision.js'
import { activeWindowShards, DECISIONS_SCOPE, WINDOW_SHARD_HOURS, windowShardEnded } from '../policy/shards.js'
import { GH_ACCOUNT_FLAG, GH_LOGIN, recordedAccount } from '../ports/gh.js'
import { installedPackage, instancesOf, printBg, provenOnBus, psList } from './bg.js'
import { DECISION_EVENT_READS, SUPERVISOR_BUS } from './composition.js'
import { startBus, SUPERVISOR_LAUNCH } from './supervisor.js'
import { DEFAULT_MODE, FACTORY_MODES, isBusWorker, isFactoryMode, MODE_LIVE, MODE_WORKERS, startingMode, switchDetection, switchMode } from './workers.js'

export { agentLabel, LAUNCH_AGENTS } from '../core/bus-path.js'
export { ghostProtocolWord, sayCommand, START_BIN } from '../core/owner-commands.js'

export const START_PREFIX = '[factory:start] '
export const KEEP_ALIVE_PLATFORM = 'darwin'
export const AGENT_LOG = 'launchd.log'
export const RAISED_WITHIN_S = 20
export const HOLD_FLAG = '--hold'
export const MIKO_FLAG = '--miko'
export const MIKO_START = 'miko start'
export const SANDBOX_SIGNAL = 'SANDBOX_RUNTIME'
export const STARTED_MARK = 'factory.started'
export const HOLD_CHECK_MS = RAISED_WITHIN_S * 1000
export const BOOT_READ_SLACK_MS = 5_000
export const KEEP_ALIVE_PROGRAM = ['/usr/bin/env', START_BIN, HOLD_FLAG]
export const NO_ACCOUNT = 'none'
export const HOURS_FLAG = '--hours'
export const LIVE_SWITCH = '--live'
export const SHADOW_SWITCH = '--shadow'
export const MODE_SHARD_SCOPE = DECISIONS_SCOPE
export const SHARD_DECIDES_LIVE: readonly BusWorker[] = ['merge', 'update']
export const USAGE = `usage: ${MIKO_START} — the one way the factory starts: Miko runs ${START_BIN} ${MIKO_FLAG}, which marks the factory started, starts it for the git repository in the current directory and installs its keep-alive; ${START_BIN} ${HOLD_FLAG} — what the keep-alive runs: once ${MIKO_START} has marked the factory started in this boot of the machine, it restarts the factory and stays up while the supervisor of its bus runs, exiting once it is gone; ${START_BIN} ${MODE_FLAG} ${FACTORY_MODES[0]} | ${MODE_FLAG} ${FACTORY_MODES[1]} [${HOURS_FLAG} <n>] | ${LIVE_SWITCH} <worker> | ${SHADOW_SWITCH} <worker> — switches its mode or a worker's queue and writes bus/workers.json; ${START_BIN} ${GH_ACCOUNT_FLAG} <login> | ${GH_ACCOUNT_FLAG} ${NO_ACCOUNT} — records in the keep-alive the gh account the factory writes to GitHub under, or clears it, so the active one is used`

const HOUR_MS = 3_600_000
const DECISION_TERM_LENGTH = 19
const MODE_SHARD_ACTOR = 'owner'
const MODE_ACTOR = 'policy'
const PLIST = '.plist'
const PLIST_ACCOUNT = new RegExp(`(<key>${GH_ACCOUNT_VARIABLE}</key>\\s*<string>)([^<]*)(?=</string>)`)
const PLIST_ENVIRONMENT = /<key>EnvironmentVariables<\/key>\s*<dict>\n/
const PLIST_ROOT = /<plist[^>]*>\s*<dict>\n/

export interface LaunchctlRun {
  status: number
  stderr: string
}

export interface KeepAliveParts {
  platform: NodeJS.Platform
  home: string
  uid: number
  path: string
  busDb: string
  busDir: string
  launchctl: (args: string[]) => LaunchctlRun
  env: NodeJS.ProcessEnv
}

export interface KeepAliveAgent {
  label: string
  repository: string
  path: string
  busDb: string
  log: string
  account: string | null
  startedMark: string
}

export function factoryBusOf(env: NodeJS.ProcessEnv, home: string, repository: string): string {
  return pinBus(env, home, repository, isOwnerCheckout(repository))
}

function escaped(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&apos;')
}

function plistString(value: string): string {
  return `<string>${escaped(value)}</string>`
}

export function startedMarkOf(busDir: string): string {
  return path.join(busDir, STARTED_MARK)
}

export function accountInPlist(text: string): string | null {
  return PLIST_ACCOUNT.exec(text)?.[2] ?? null
}

export function withAccountInPlist(text: string, account: string | null): string {
  if (account === null)
    return text
  if (PLIST_ACCOUNT.test(text))
    return text.replace(PLIST_ACCOUNT, (_found, key: string) => `${key}${escaped(account)}`)
  const entry = `\t\t<key>${GH_ACCOUNT_VARIABLE}</key>\n\t\t${plistString(account)}\n`
  if (PLIST_ENVIRONMENT.test(text))
    return text.replace(PLIST_ENVIRONMENT, opened => `${opened}${entry}`)
  return text.replace(PLIST_ROOT, opened => `${opened}\t<key>EnvironmentVariables</key>\n\t<dict>\n${entry}\t</dict>\n`)
}

function keepAliveFileOf(repository: string, home: string): string {
  return path.join(home, LAUNCH_AGENTS, `${isOwnerCheckout(repository) ? OWNER_AGENT : agentLabel(repository)}${PLIST}`)
}

export function keepAlivePlist(agent: KeepAliveAgent): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>Label</key>',
    `\t${plistString(agent.label)}`,
    '\t<key>ProgramArguments</key>',
    '\t<array>',
    ...KEEP_ALIVE_PROGRAM.map(argument => `\t\t${plistString(argument)}`),
    '\t</array>',
    '\t<key>WorkingDirectory</key>',
    `\t${plistString(agent.repository)}`,
    '\t<key>EnvironmentVariables</key>',
    '\t<dict>',
    '\t\t<key>PATH</key>',
    `\t\t${plistString(agent.path)}`,
    `\t\t<key>${BUS_DB_VARIABLE}</key>`,
    `\t\t${plistString(agent.busDb)}`,
    ...(agent.account === null ? [] : [`\t\t<key>${GH_ACCOUNT_VARIABLE}</key>`, `\t\t${plistString(agent.account)}`]),
    '\t</dict>',
    '\t<key>StandardOutPath</key>',
    `\t${plistString(agent.log)}`,
    '\t<key>StandardErrorPath</key>',
    `\t${plistString(agent.log)}`,
    '\t<key>KeepAlive</key>',
    '\t<dict>',
    '\t\t<key>PathState</key>',
    '\t\t<dict>',
    `\t\t\t<key>${escaped(agent.startedMark)}</key>`,
    '\t\t\t<true/>',
    '\t\t</dict>',
    '\t</dict>',
    '\t<key>ThrottleInterval</key>',
    `\t<integer>${RAISED_WITHIN_S}</integer>`,
    '\t<key>AbandonProcessGroup</key>',
    '\t<true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

function reloadAgent(label: string, plist: string, parts: KeepAliveParts): BgResult | null {
  const domain = `gui/${parts.uid}`
  parts.launchctl(['bootout', `${domain}/${label}`])
  const loaded = parts.launchctl(['bootstrap', domain, plist])
  return loaded.status === 0 ? null : failed([`wrote ${plist}, but launchctl bootstrap ${domain} refused it (exit ${loaded.status}): ${loaded.stderr.trim()}`])
}

export function installKeepAlive(repository: string, installed: string | null, parts: KeepAliveParts): BgResult {
  if (isOwnerCheckout(repository))
    return { stdout: [`${START_PREFIX}${repository} is the factory's own checkout; its keep-alive is the agent ${OWNER_AGENT} in ${OWNER_AGENT_FILE}, installed by its owner, so no keep-alive is installed`], stderr: [], exitCode: 0 }
  if (installed === null)
    return { stdout: [], stderr: [`${START_PREFIX}this command runs from source, not from an installed package; the keep-alive starts the built factory, so run construct-factory from the installed mikoshi-construct`], exitCode: 1 }
  if (parts.platform !== KEEP_ALIVE_PLATFORM)
    return { stdout: [`${START_PREFIX}the keep-alive is a launchd agent, which only macOS has, so none is installed on ${parts.platform}; the factory runs detached and survives closing the terminal, and after a restart of the machine run construct-factory in ${repository} again`], stderr: [], exitCode: 0 }
  const label = agentLabel(repository)
  const plist = keepAliveFileOf(repository, parts.home)
  const text = keepAlivePlist({ label, repository, path: parts.path, busDb: parts.busDb, log: path.join(parts.busDir, AGENT_LOG), account: parts.env[GH_ACCOUNT_VARIABLE] ?? null, startedMark: startedMarkOf(parts.busDir) })
  if (readOrNull(plist) === text && parts.launchctl(['print', `gui/${parts.uid}/${label}`]).status === 0)
    return { stdout: [`${START_PREFIX}the keep-alive ${label} for ${repository} is already installed and loaded (${plist})`], stderr: [], exitCode: 0 }
  mkdirSync(path.dirname(plist), { recursive: true })
  mkdirSync(parts.busDir, { recursive: true })
  writeFileSync(plist, text)
  const refused = reloadAgent(label, plist, parts)
  if (refused !== null)
    return refused
  return { stdout: [`${START_PREFIX}installed the keep-alive ${label} for ${repository}: it starts nothing by itself; while ${startedMarkOf(parts.busDir)}, which ${MIKO_START} writes, exists, the starter it runs stays up while the supervisor of the bus runs, and launchd reruns it within ${RAISED_WITHIN_S} s once it exits (${plist})`], stderr: [], exitCode: 0 }
}

function recallAccount(repository: string, parts: KeepAliveParts): string {
  const kept = accountInPlist(readOrNull(keepAliveFileOf(repository, parts.home)) ?? '')
  if (kept !== null)
    parts.env[GH_ACCOUNT_VARIABLE] = kept
  const account = recordedAccount(parts.env)
  return account === null
    ? `${START_PREFIX}the factory writes to GitHub under the active gh account; ${START_BIN} ${GH_ACCOUNT_FLAG} <login> chooses another one`
    : `${START_PREFIX}the factory writes to GitHub under the chosen gh account ${account}, whichever is active; ${START_BIN} ${GH_ACCOUNT_FLAG} ${NO_ACCOUNT} clears the choice`
}

export function accountChoiceOf(argv: readonly string[]): string | null {
  const [flag, login, ...rest] = argv
  return flag === GH_ACCOUNT_FLAG && login !== undefined && GH_LOGIN.test(login) && rest.length === 0 ? login : null
}

export function chooseAccount(repository: string, installed: string | null, login: string, parts: KeepAliveParts): BgResult {
  const account = login === NO_ACCOUNT ? '' : login
  if (parts.platform !== KEEP_ALIVE_PLATFORM)
    return failed([`the account is recorded in the keep-alive, a launchd agent, which ${parts.platform} does not have; nothing was recorded. Start the factory with ${GH_ACCOUNT_VARIABLE}=${account} in its environment`])
  const plist = keepAliveFileOf(repository, parts.home)
  const label = path.basename(plist, PLIST)
  const chosen = `${START_PREFIX}${account === '' ? 'the choice of a gh account is cleared: the factory writes to GitHub under the active one' : `the factory writes to GitHub under the gh account ${account}, whichever is active`} (${plist}); a factory already running restarts on it`
  const text = readOrNull(plist)
  if (text === null && isOwnerCheckout(repository))
    return failed([`no keep-alive is installed at ${plist} to record the account in; nothing was recorded. Install it with ${pnpmCommand('bus:agent')} --apply, then run this again`])
  if (text === null) {
    parts.env[GH_ACCOUNT_VARIABLE] = account
    const kept = installKeepAlive(repository, installed, parts)
    return kept.exitCode === 0 ? { ...kept, stdout: [...kept.stdout, chosen] } : kept
  }
  const changed = withAccountInPlist(text, account)
  if (accountInPlist(changed) !== account)
    return failed([`${plist} is not a property list this command can read, so the account was not recorded`])
  if (changed === text && parts.launchctl(['print', `gui/${parts.uid}/${label}`]).status === 0)
    return { stdout: [chosen], stderr: [], exitCode: 0 }
  writeFileSync(plist, changed)
  return reloadAgent(label, plist, parts) ?? { stdout: [chosen], stderr: [], exitCode: 0 }
}

export type BootTime = () => Date | null

export function bootTime(): Date | null {
  try {
    return new Date(Date.now() - os.uptime() * 1000)
  }
  catch {
    return null
  }
}

export async function startThroughMiko(busDir: string, now: Date, start: () => Promise<BgResult>): Promise<BgResult> {
  mkdirSync(busDir, { recursive: true })
  writeFileSync(startedMarkOf(busDir), `${now.toISOString()}\n`)
  const started = await start()
  return { ...started, stdout: [`${START_PREFIX}${MIKO_START} marked the factory started (${startedMarkOf(busDir)}); its keep-alive restarts it until the machine restarts, after which ${MIKO_START} starts it again`, ...started.stdout] }
}

function markWrittenMs(text: string): number {
  return Date.parse(text.split('\n')[0]!.trim())
}

export function markOfThisBoot(text: string, booted: Date): boolean {
  const written = markWrittenMs(text)
  return !Number.isNaN(written) && written >= booted.getTime() - BOOT_READ_SLACK_MS
}

export function restartRefusal(busDir: string, booted: BootTime = bootTime): BgResult | null {
  const mark = startedMarkOf(busDir)
  const text = readOrNull(mark)
  if (text === null)
    return { stdout: [`${START_PREFIX}the factory of ${busDir} was not started through ${MIKO_START}, so the keep-alive starts nothing; ${MIKO_START} starts it`], stderr: [], exitCode: 0 }
  const boot = booted()
  if (boot === null || markOfThisBoot(text, boot))
    return null
  rmSync(mark, { force: true })
  return { stdout: [`${START_PREFIX}the start mark ${mark} (${text.split('\n')[0]!.trim() || 'no time'}) was written before this boot of the machine (${boot.toISOString()}), so the keep-alive starts nothing and the mark is cleared; ${MIKO_START} starts the factory`], stderr: [], exitCode: 0 }
}

export function leftToKeepAlive(repository: string, home: string, env: NodeJS.ProcessEnv): BgResult | null {
  const plist = keepAliveFileOf(repository, home)
  const inherited = `${START_PREFIX}${MIKO_START} runs inside a sandbox, and every process it starts inherits it: a supervisor started here could not read the process table and would write no snapshot, so nothing starts here`
  if ((env[SANDBOX_SIGNAL] ?? '') === '')
    return null
  return existsSync(plist)
    ? { stdout: [`${inherited}; the start is left to the keep-alive ${plist}, which launchd runs outside the sandbox within ${RAISED_WITHIN_S} s of the start mark`], stderr: [], exitCode: 0 }
    : { stdout: [], stderr: [`${inherited}; no keep-alive is installed at ${plist} to start the factory outside the sandbox, so run ${START_BIN} ${MIKO_FLAG} in ${repository} once from a terminal`], exitCode: 1 }
}

export async function runStart(repository: string, installed: string | null, parts: KeepAliveParts, start: () => Promise<BgResult> = () => startBus(parts.busDir)): Promise<BgResult> {
  const account = recallAccount(repository, parts)
  const mode = startingMode(parts.busDir)
  const fresh = mode === null ? [] : [`${START_PREFIX}a fresh factory starts in mode ${mode}: ${MODE_WORKERS[mode].join(', ')} switched on, merge off, a human merges; ${START_BIN} ${MODE_FLAG} ${FACTORY_MODES[1]} switches to ${FACTORY_MODES[1]} on the owner's word`]
  const started = await start()
  const kept = installKeepAlive(repository, installed, parts)
  return { stdout: [account, ...fresh, ...started.stdout, ...kept.stdout], stderr: [...started.stderr, ...kept.stderr], exitCode: Math.max(started.exitCode, kept.exitCode) }
}

export interface HoldParts {
  busDb: string
  processes: ProcessList
  wait: (ms: number) => Promise<void>
  say: (line: string) => void
}

export function heldSupervisors(processes: RunningProcess[], busDb: string): RunningProcess[] {
  return instancesOf(processes, SUPERVISOR_LAUNCH.markers, busDb).filter(candidate => provenOnBus(candidate, busDb))
}

export async function holdWhileSupervised(parts: HoldParts): Promise<BgResult> {
  let checks = 0
  for (;;) {
    const [supervisor] = heldSupervisors(parts.processes(), parts.busDb)
    if (supervisor === undefined) {
      const after = checks === 0 ? 'right after the start' : `after ${checks} checks ${HOLD_CHECK_MS / 1000} s apart`
      return { stdout: [], stderr: [`${START_PREFIX}no supervisor of ${parts.busDb} is running ${after}; the starter exits so its keep-alive starts the factory again`], exitCode: 1 }
    }
    if (checks === 0)
      parts.say(`${START_PREFIX}holding while the supervisor of ${parts.busDb} runs as pid ${supervisor.pid}; checked every ${HOLD_CHECK_MS / 1000} s`)
    checks += 1
    await parts.wait(HOLD_CHECK_MS)
  }
}

export const BOARD_SERVER_PROGRAM = ['/usr/bin/env', 'construct', 'board'] as const
export const BOARD_SERVER_RAISED_MS = RAISED_WITHIN_S * 1000
export const BOARD_SERVER_RECHECK_MS = 60_000

export interface KeptProcess {
  once: (event: 'exit', listener: (code: number | null) => void) => unknown
  kill: () => unknown
}

export interface KeptDaemon {
  start: () => void
  stop: () => void
}

export const NO_DAEMON: KeptDaemon = { start: () => {}, stop: () => {} }

export class BoardServerKeeper implements KeptDaemon {
  private stopped = false
  private running: KeptProcess | null = null

  constructor(private readonly spawnServer: () => KeptProcess, private readonly wait: (ms: number) => Promise<void>, private readonly say: (line: string) => void) {}

  start(): void {
    this.stopped = false
    this.raise()
  }

  stop(): void {
    this.stopped = true
    this.running?.kill()
    this.running = null
  }

  private raise(): void {
    if (this.stopped)
      return
    const running = this.spawnServer()
    this.running = running
    running.once('exit', code => void (async () => {
      try {
        await this.again(running, code)
      }
      catch (error) {
        this.say(`${START_PREFIX}the live board server was not restarted: ${messageOf(error)}`)
      }
    })())
  }

  private async again(ended: KeptProcess, code: number | null): Promise<void> {
    if (this.stopped || this.running !== ended)
      return
    this.running = null
    if (code === 0) {
      this.say(`${START_PREFIX}the live board server exited with code 0: a live board already answers at /alive; it is started again in ${BOARD_SERVER_RECHECK_MS / 1000} s, and exits 0 again while that board answers`)
      await this.wait(BOARD_SERVER_RECHECK_MS)
      this.raise()
      return
    }
    this.say(`${START_PREFIX}the live board server exited (${code === null ? 'by a signal' : `code ${code}`}); it is started again in ${RAISED_WITHIN_S} s`)
    await this.wait(BOARD_SERVER_RAISED_MS)
    this.raise()
  }
}

export const BOARD_SERVER_STDIO = 'ignore'

export interface ServerChild {
  once: (event: 'exit' | 'error', listener: (code: number | null) => void) => unknown
  kill: () => unknown
}

export type ServerSpawner = (program: string, args: string[], options: { cwd: string, env: NodeJS.ProcessEnv, stdio: typeof BOARD_SERVER_STDIO }) => ServerChild

export function spawnBoardServer(repository: string, env: NodeJS.ProcessEnv, spawnChild: ServerSpawner = spawn): KeptProcess {
  const [program, ...args] = BOARD_SERVER_PROGRAM
  const child = spawnChild(program, args, { cwd: repository, env: { ...env, [KEPT_BOARD_VARIABLE]: '1' }, stdio: BOARD_SERVER_STDIO })
  return {
    once: (_event, listener) => {
      child.once('exit', listener)
      child.once('error', () => listener(null))
    },
    kill: () => child.kill(),
  }
}

export async function startAndHold(start: () => Promise<BgResult>, hold: HoldParts, print: (result: BgResult) => void = printBg, daemon: KeptDaemon = NO_DAEMON): Promise<void> {
  const started = await start()
  print(started)
  if (started.exitCode !== 0)
    return
  daemon.start()
  try {
    print(await holdWhileSupervised(hold))
  }
  finally {
    daemon.stop()
  }
}

export async function raiseByKeepAlive(busDir: string, start: () => Promise<BgResult>, hold: HoldParts, booted: BootTime = bootTime, print: (result: BgResult) => void = printBg, daemon: KeptDaemon = NO_DAEMON): Promise<void> {
  const refusal = restartRefusal(busDir, booted)
  if (refusal !== null) {
    print(refusal)
    return
  }
  await startAndHold(start, hold, print, daemon)
}

export type StartCommand
  = | { kind: 'start', hold: boolean }
    | { kind: 'mode', mode: FactoryMode, hours: number }
    | { kind: 'queue', worker: BusWorker, live: boolean }

export interface ModeParts {
  busDir: string
  channel: string
  now: () => Date
  uuid: () => string
  record: (event: BusEvent) => void
  activeWindows: (now: Date) => WindowShard[]
  addDecision: (args: string[]) => { code: number, lines: string[] }
  decisionsText: () => string
}

function positiveHours(value: string | undefined): number | null {
  const hours = Number(value)
  return value !== undefined && Number.isInteger(hours) && hours > 0 ? hours : null
}

export function startCommandOf(argv: readonly string[]): StartCommand | null {
  if (argv.length === 1 && argv[0] === MIKO_FLAG)
    return { kind: 'start', hold: false }
  if (argv.length === 1 && argv[0] === HOLD_FLAG)
    return { kind: 'start', hold: true }
  const [flag, value, ...rest] = argv
  if ((flag === LIVE_SWITCH || flag === SHADOW_SWITCH) && value !== undefined && isBusWorker(value) && rest.length === 0)
    return { kind: 'queue', worker: value, live: flag === LIVE_SWITCH }
  if (flag !== MODE_FLAG || value === undefined || !isFactoryMode(value))
    return null
  if (rest.length === 0)
    return { kind: 'mode', mode: value, hours: WINDOW_SHARD_HOURS }
  const hours = rest[0] === HOURS_FLAG && rest.length === 2 && value !== DEFAULT_MODE ? positiveHours(rest[1]) : null
  return hours === null ? null : { kind: 'mode', mode: value, hours }
}

function switchedTo(mode: FactoryMode, on: readonly BusWorker[]): string {
  return `${START_PREFIX}mode ${mode}: switched on ${on.join(', ')}; the supervisor starts what is switched on and stops what is switched off on its next tick`
}

function refusedWithoutWord(words: string, then: string, why: string): BgResult {
  return { stdout: [], stderr: [`${START_PREFIX}${why}, and no unused owner word "${words}" is in ${SAY_COMMAND}'s channel; nothing was switched. The owner runs: ${sayCommand(words)} && ${then}`], exitCode: 1 }
}

function fateOf(release: () => boolean, file: string): string {
  return release() ? 'left unused' : `stays used though nothing was switched; the owner renames ${file}${USED_WORD} back to ${path.basename(file)}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failed(lines: string[]): BgResult {
  return { stdout: [], stderr: lines.map(line => `${START_PREFIX}${line}`), exitCode: 1 }
}

function windowMode(parts: ModeParts): BgResult {
  let on: BusWorker[]
  try {
    on = switchMode(parts.busDir, DEFAULT_MODE, null, MODE_LIVE[DEFAULT_MODE])
  }
  catch (error) {
    return failed([`${DEFAULT_MODE} was not switched, so no shard was revoked: ${messageOf(error)}`])
  }
  const now = parts.now()
  const stdout = [switchedTo(DEFAULT_MODE, on)]
  const stderr: string[] = []
  for (const shard of parts.activeWindows(now)) {
    try {
      parts.record(windowShardEnded(SHARD_REVOKED, MODE_ACTOR, shard.id, now))
      stdout.push(`${START_PREFIX}shard ${shard.id} revoked: in ${DEFAULT_MODE} a human merges`)
    }
    catch (error) {
      stderr.push(`${START_PREFIX}merge is off, but shard ${shard.id} was not revoked (${messageOf(error)}); it ends at its term`)
      continue
    }
    const ended = endLiveDecisionsOf(parts, shard, now)
    const lines = ended.lines.map(line => `${START_PREFIX}${line}`)
    if (ended.code === 0)
      stdout.push(...lines)
    else
      stderr.push(...lines)
  }
  return { stdout, stderr, exitCode: stderr.length === 0 ? 0 : 1 }
}

function ghostProtocol(parts: ModeParts, hours: number): BgResult {
  const words = ghostProtocolWord(hours)
  const word = consumeOwnerWord(parts.channel, words, parts.now())
  if (word === null)
    return refusedWithoutWord(words, `${START_BIN} ${MODE_FLAG} ${FACTORY_MODES[1]}${hours === WINDOW_SHARD_HOURS ? '' : ` ${HOURS_FLAG} ${hours}`}`, `${FACTORY_MODES[1]} merges under the owner's shard for ${hours} h`)
  const id = parts.uuid()
  const now = parts.now()
  const until = new Date(now.getTime() + hours * HOUR_MS).toISOString()
  try {
    parts.record({ ts: now.toISOString(), type: SHARD_ISSUED, actor: MODE_SHARD_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:${id}`, payload: { id, by: word.file, run: null, window: true, scope: MODE_SHARD_SCOPE, until }, legacy: false })
  }
  catch (error) {
    return failed([`the shard was not recorded in the bus (${messageOf(error)}); owner word ${word.file} ${fateOf(word.release, word.file)}`])
  }
  let on: BusWorker[]
  try {
    on = switchMode(parts.busDir, FACTORY_MODES[1], until, MODE_LIVE[FACTORY_MODES[1]])
  }
  catch (error) {
    const revoked = (() => {
      try {
        parts.record(windowShardEnded(SHARD_REVOKED, MODE_ACTOR, id, now))
        return `shard ${id} revoked`
      }
      catch (revokeError) {
        return `shard ${id} was not revoked (${messageOf(revokeError)}) and ends at its term`
      }
    })()
    return failed([`${FACTORY_MODES[1]} was not switched: ${messageOf(error)}; ${revoked}; owner word ${word.file} ${fateOf(word.release, word.file)}`])
  }
  const decided = SHARD_DECIDES_LIVE.map(worker => liveDecisionUnderShard(parts, worker, until))
  const stderr = decided.flatMap(result => result.code === 0 ? [] : result.lines.map(line => `${START_PREFIX}${line}`))
  return { stdout: [`${START_PREFIX}shard ${id} issued by the owner word ${word.file}, scope ${MODE_SHARD_SCOPE}, until ${until}`, switchedTo(FACTORY_MODES[1], on), ...decided.flatMap(result => result.code === 0 ? result.lines : []), `${START_PREFIX}at ${until} the supervisor returns the factory to ${DEFAULT_MODE} on its next tick; ${START_BIN} ${MODE_FLAG} ${DEFAULT_MODE} returns sooner and revokes the shard`], stderr, exitCode: stderr.length === 0 ? 0 : 1 }
}

function decisionTerm(until: string): string {
  return `${until.slice(0, DECISION_TERM_LENGTH)}Z`
}

function liveDecisionsOfShard(parts: ModeParts, shard: WindowShard, now: Date): number[] {
  const term = decisionTerm(shard.until)
  return inForceInText(parts.decisionsText(), now)
    .filter(decision => decision.term.until === term && SHARD_DECIDES_LIVE.some(worker => namesQueueLive(decision.body, worker)))
    .map(decision => decision.number)
}

function endLiveDecisionsOf(parts: ModeParts, shard: WindowShard, now: Date): { code: number, lines: string[] } {
  try {
    const live = liveDecisionsOfShard(parts, shard, now)
    if (live.length === 0)
      return { code: 0, lines: [] }
    return parts.addDecision([...live.flatMap(number => ['--supersedes', `D-${number}`]), `${OWNER_SOURCE} ${SHARD_DECIDES_LIVE.map(allowLiveText).join(' and ')} end with the revocation of shard ${shard.id}`])
  }
  catch (error) {
    return { code: 1, lines: [`the live decisions of shard ${shard.id} were not ended: ${messageOf(error)}; they lapse at ${shard.until}`] }
  }
}

function liveDecisionUnderShard(parts: ModeParts, worker: BusWorker, until: string): { code: number, lines: string[] } {
  try {
    return parts.addDecision(['--until', decisionTerm(until), `${OWNER_SOURCE} ${allowLiveText(worker)}`])
  }
  catch (error) {
    return { code: 1, lines: [`${allowLiveText(worker)} was not written: ${messageOf(error)}`] }
  }
}

function detecting(now: BusWorker[]): BgResult {
  return { stdout: [`${START_PREFIX}detecting live: ${now.join(', ') || 'none'}; every other worker detects in shadow, and a worker already running changes mode when it is switched off and on`], stderr: [], exitCode: 0 }
}

function queueSwitch(parts: ModeParts, worker: BusWorker, live: boolean): BgResult {
  if (!live) {
    try {
      return detecting(switchDetection(parts.busDir, worker, false))
    }
    catch (error) {
      return failed([`${worker} was not switched to shadow: ${messageOf(error)}`])
    }
  }
  const words = allowLiveText(worker)
  const word = consumeOwnerWord(parts.channel, words, parts.now())
  if (word === null)
    return refusedWithoutWord(words, `${START_BIN} ${LIVE_SWITCH} ${worker}`, `the ${worker} queue goes live only on the owner's word`)
  try {
    return detecting(switchDetection(parts.busDir, worker, true))
  }
  catch (error) {
    return failed([`${worker} was not switched live: ${messageOf(error)}; owner word ${word.file} ${fateOf(word.release, word.file)}`])
  }
}

export function runMode(command: Exclude<StartCommand, { kind: 'start' }>, parts: ModeParts): BgResult {
  if (command.kind === 'queue')
    return queueSwitch(parts, command.worker, command.live)
  return command.mode === DEFAULT_MODE ? windowMode(parts) : ghostProtocol(parts, command.hours)
}

function systemLaunchctl(args: string[]): LaunchctlRun {
  const run = spawnSync('launchctl', args, { encoding: 'utf8' })
  return { status: run.status ?? 1, stderr: `${run.stderr ?? ''}${run.error?.message ?? ''}` }
}

function withBus<T>(busDb: string, read: (db: ReturnType<SupervisorBus['openBus']>) => T): T {
  const db = SUPERVISOR_BUS.openBus(busDb)
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

export function busDecisionsText(busDb: string): ModeParts['decisionsText'] {
  return () => projectionText(busDb)
}

export function busDecisionsAdder(busDb: string, now: () => Date): ModeParts['addDecision'] {
  return decisionsAdderOpeningTheBus(busDb, now, DECISION_EVENT_READS)
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const login = accountChoiceOf(argv)
  const command = login === null ? startCommandOf(argv) : null
  if (login === null && command === null) {
    console.error(USAGE)
    process.exitCode = 2
    return
  }
  const busDb = factoryBusOf(process.env, os.homedir(), process.cwd())
  const keepAlive: KeepAliveParts = {
    platform: process.platform,
    home: os.homedir(),
    uid: process.getuid?.() ?? 0,
    path: process.env.PATH ?? '',
    busDb,
    busDir: busDirOf(busDb),
    launchctl: systemLaunchctl,
    env: process.env,
  }
  if (command === null) {
    printBg(chooseAccount(realpathSync(process.cwd()), installedPackage(), login!, keepAlive))
    return
  }
  if (command.kind !== 'start') {
    printBg(runMode(command, {
      busDir: busDirOf(busDb),
      channel: ownerChannelOfBus(os.homedir(), busDb),
      now: () => new Date(),
      uuid: randomUUID,
      record: event => withBus(busDb, db => SUPERVISOR_BUS.appendEvent(db, event)),
      activeWindows: now => withBus(busDb, db => activeWindowShards(db, now)),
      addDecision: busDecisionsAdder(busDb, () => new Date()),
      decisionsText: busDecisionsText(busDb),
    }))
    return
  }
  const start = async (): Promise<BgResult> => runStart(realpathSync(process.cwd()), installedPackage(), keepAlive)
  const busDir = busDirOf(busDb)
  if (!command.hold) {
    printBg(await startThroughMiko(busDir, new Date(), async () => leftToKeepAlive(realpathSync(process.cwd()), os.homedir(), process.env) ?? start()))
    return
  }
  const wait = async (ms: number): Promise<void> => {
    await sleep(ms)
  }
  const say = (line: string): void => console.log(line)
  const repository = realpathSync(process.cwd())
  await raiseByKeepAlive(busDir, start, { busDb, processes: psList(), wait, say }, bootTime, printBg, new BoardServerKeeper(() => spawnBoardServer(repository, process.env), wait, say))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main()
