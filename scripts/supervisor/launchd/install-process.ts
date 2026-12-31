import type { ProgramEnd, Programs } from '../../ports/child-process.js'
import type { KeepAlive, KeepAliveJob, SystemCommand } from '../../ports/process/index.js'
import type { BgResult } from '../bg.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { pnpmCommand, START_BIN } from '../../core/command-registry/owner-commands.js'
import { agentLabel, BUS_DB_VARIABLE, busDirOf, GH_ACCOUNT_VARIABLE, isOwnerCheckout, LAUNCH_AGENTS, OWNER_AGENT, OWNER_AGENT_FILE, pinBus } from '../../core/layout/bus-path.js'
import { processPrograms } from '../../ports/child-process.js'
import { CLIENT_HOME_VARIABLES } from '../../ports/client/index.js'
import { GH_ACCOUNT_FLAG, GH_LOGIN, recordedAccount } from '../../ports/gh-account.js'
import { AGENT_SHELL, escapedXml, LAUNCHD, LINUX, MACOS, PLIST, plistString, systemNamed } from '../../ports/process/index.js'

export const AGENT_COMMAND_PREFIX = '[bus:agent] '
export const FACTORY_DIR_FLAG = 'factory-dir'
export const TOKEN_SOURCE_FLAG = 'token-source'
export const APPLY_FLAG = 'apply'
export const FACTORY_DIR_VARIABLE = 'CONSTRUCT_FACTORY_DIR'
export const TOKEN_SOURCE_VARIABLE = 'CONSTRUCT_BUS_TOKEN_SOURCE'

const PLACEHOLDER = /\{\{(\w+)\}\}/g
const DIFF_FOUND_CHANGES = 1
const DIFF_COULD_NOT_COMPARE = 2

export const START_PREFIX = '[factory:start] '
export const KEEP_ALIVE_PLATFORM = MACOS
export const AGENT_LOG = 'launchd.log'
export const RAISED_WITHIN_S = 20
export const HOLD_FLAG = '--hold'
export const MIKO_START = 'miko start'
export const STARTED_MARK = 'factory.started'
export const KEPT_COMMAND = [START_BIN, HOLD_FLAG]
export const KEEP_ALIVE_PROGRAM = ['/usr/bin/env', ...KEPT_COMMAND]
export const NO_ACCOUNT = 'none'

const PLIST_ACCOUNT = new RegExp(`(<key>${GH_ACCOUNT_VARIABLE}</key>\\s*<string>)([^<]*)(?=</string>)`)
const PLIST_ENVIRONMENT = /<key>EnvironmentVariables<\/key>\s*<dict>\n(?:(?!\t*<\/dict>).*\n)*/
const PLIST_ROOT = /<plist[^>]*>\s*<dict>\n/

export function failed(lines: string[]): BgResult {
  return { stdout: [], stderr: lines.map(line => `${START_PREFIX}${line}`), exitCode: 1 }
}

export interface LaunchctlRun {
  status: number
  stderr: string
}

export interface KeepAliveParts {
  platform: string
  home: string
  uid: number
  path: string
  busDb: string
  busDir: string
  launchctl: (args: string[]) => LaunchctlRun
  run?: (command: SystemCommand) => LaunchctlRun
  env: NodeJS.ProcessEnv
}

export interface KeepAliveAgent {
  label: string
  repository: string
  home: string
  clientHomes?: Readonly<Record<string, string>>
  path: string
  busDb: string
  log: string
  account: string | null
  startedMark: string
}

export function startKeepAliveParts(platform: string, uid: number, busDb: string, env: NodeJS.ProcessEnv): KeepAliveParts {
  const runner = platform === LINUX ? { run: (command: SystemCommand) => systemRun(command) } : {}
  return { platform, home: os.homedir(), uid, path: env.PATH ?? '', busDb, busDir: busDirOf(busDb), launchctl: systemLaunchctl, ...runner, env }
}

export function clientHomesIn(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(CLIENT_HOME_VARIABLES.flatMap((name) => {
    const folder = env[name]
    return folder !== undefined && path.isAbsolute(folder) ? [[name, folder]] : []
  }))
}

export function factoryBusOf(env: NodeJS.ProcessEnv, home: string, repository: string): string {
  return pinBus(env, home, repository, isOwnerCheckout(repository))
}

export function startedMarkOf(busDir: string): string {
  return path.join(busDir, STARTED_MARK)
}

export function accountInPlist(text: string): string | null {
  return LAUNCHD.valueIn(text, GH_ACCOUNT_VARIABLE)
}

function withVariableInPlist(text: string, name: string, value: string): string {
  const entry = `\t\t<key>${name}</key>\n\t\t${plistString(value)}\n`
  if (PLIST_ENVIRONMENT.test(text))
    return text.replace(PLIST_ENVIRONMENT, opened => `${opened}${entry}`)
  return text.replace(PLIST_ROOT, opened => `${opened}\t<key>EnvironmentVariables</key>\n\t<dict>\n${entry}\t</dict>\n`)
}

export function withAccountInPlist(text: string, account: string | null): string {
  if (account === null)
    return text
  if (PLIST_ACCOUNT.test(text))
    return text.replace(PLIST_ACCOUNT, (_found, key: string) => `${key}${escapedXml(account)}`)
  return withVariableInPlist(text, GH_ACCOUNT_VARIABLE, account)
}

export function keepAliveFileOf(repository: string, home: string, keepAlive: KeepAlive = LAUNCHD): string {
  return keepAlive.fileOf(isOwnerCheckout(repository) ? OWNER_AGENT : agentLabel(repository), home)
}

export function keepAliveJob(agent: KeepAliveAgent): KeepAliveJob {
  return {
    label: agent.label,
    program: KEPT_COMMAND,
    folder: agent.repository,
    home: agent.home,
    environment: {
      PATH: agent.path,
      [BUS_DB_VARIABLE]: agent.busDb,
      HOME: agent.home,
      ...agent.clientHomes,
      ...(agent.account === null ? {} : { [GH_ACCOUNT_VARIABLE]: agent.account }),
    },
    log: agent.log,
    startedMark: agent.startedMark,
    raisedWithinS: RAISED_WITHIN_S,
  }
}

export function keepAlivePlist(agent: KeepAliveAgent): string {
  return LAUNCHD.files(keepAliveJob(agent))[0]!.text
}

export function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

interface AgentReload {
  loaded: boolean
  line: string
}

function reloadAgent(label: string, plist: string, parts: Pick<KeepAliveParts, 'uid' | 'launchctl'>): AgentReload {
  const domain = `gui/${parts.uid}`
  const service = `${domain}/${label}`
  const enabled = parts.launchctl(['enable', service])
  const bootedOut = parts.launchctl(['bootout', service])
  const bootstrapped = parts.launchctl(['bootstrap', domain, plist])
  const enableRefusal = enabled.status === 0 ? [] : [`launchctl enable ${service} was refused (exit ${enabled.status}): ${enabled.stderr.trim()}`]
  if (bootstrapped.status !== 0)
    return { loaded: false, line: [`wrote ${plist}, but launchctl bootstrap ${domain} refused it (exit ${bootstrapped.status}): ${bootstrapped.stderr.trim()}`, ...enableRefusal].join('; ') }
  const steps = [
    ...(enabled.status === 0 ? ['enabled'] : []),
    ...(bootedOut.status === 0 ? ['booted out the loaded one'] : []),
    'bootstrapped',
  ]
  return { loaded: true, line: [`reloaded the agent ${label}: ${steps.join(', ')}`, ...enableRefusal].join('; ') }
}

function agentOf(repository: string, parts: KeepAliveParts): KeepAliveAgent {
  return { label: agentLabel(repository), repository, home: parts.home, clientHomes: clientHomesIn(parts.env), path: parts.path, busDb: parts.busDb, log: path.join(parts.busDir, AGENT_LOG), account: parts.env[GH_ACCOUNT_VARIABLE] ?? null, startedMark: startedMarkOf(parts.busDir) }
}

function installThrough(keepAlive: KeepAlive, repository: string, parts: KeepAliveParts): BgResult {
  const { run } = parts
  const survives = `the factory runs detached and survives closing the terminal, and after a restart of the machine run construct-factory in ${repository} again`
  if (run === undefined)
    return { stdout: [`${START_PREFIX}no keep-alive is installed on ${parts.platform}; ${survives}`], stderr: [], exitCode: 0 }
  const job = keepAliveJob(agentOf(repository, parts))
  const files = keepAlive.files(job)
  const [{ file }] = files as [typeof files[number]]
  if (files.every(each => readOrNull(each.file) === each.text) && run(keepAlive.loaded(job.label, parts.uid)).status === 0)
    return { stdout: [`${START_PREFIX}the keep-alive ${job.label} for ${repository} is already installed and loaded (${file})`], stderr: [], exitCode: 0 }
  mkdirSync(parts.busDir, { recursive: true })
  for (const each of files) {
    mkdirSync(path.dirname(each.file), { recursive: true })
    writeFileSync(each.file, each.text)
  }
  for (const command of keepAlive.load(job.label, job.home, parts.uid)) {
    const ran = run(command)
    if (ran.status !== 0)
      return { stdout: [], stderr: [`${START_PREFIX}wrote ${file}, but ${[command.program, ...command.args].join(' ')} was refused (exit ${ran.status}): ${ran.stderr.trim()}; no keep-alive is loaded, ${survives}`], exitCode: 0 }
  }
  return { stdout: [`${START_PREFIX}installed the keep-alive ${job.label} for ${repository} with ${keepAlive.keeper}: it starts nothing by itself; while ${job.startedMark}, which ${MIKO_START} writes, exists, the starter it runs stays up while the supervisor of the bus runs, and is run again once it exits (${file})`], stderr: [], exitCode: 0 }
}

export function installKeepAlive(repository: string, installed: string | null, parts: KeepAliveParts): BgResult {
  if (isOwnerCheckout(repository))
    return { stdout: [`${START_PREFIX}${repository} is the factory's own checkout; its keep-alive is the agent ${OWNER_AGENT} in ${OWNER_AGENT_FILE}, installed by its owner, so no keep-alive is installed`], stderr: [], exitCode: 0 }
  if (installed === null)
    return { stdout: [], stderr: [`${START_PREFIX}this command runs from source, not from an installed package; the keep-alive starts the built factory, so run construct-factory from the installed mikoshi-construct`], exitCode: 1 }
  const { keepAlive } = systemNamed(parts.platform)
  if (keepAlive !== LAUNCHD)
    return installThrough(keepAlive, repository, parts)
  const label = agentLabel(repository)
  const plist = keepAliveFileOf(repository, parts.home)
  const text = keepAlivePlist(agentOf(repository, parts))
  if (readOrNull(plist) === text && parts.launchctl(['print', `gui/${parts.uid}/${label}`]).status === 0)
    return { stdout: [`${START_PREFIX}the keep-alive ${label} for ${repository} is already installed and loaded (${plist})`], stderr: [], exitCode: 0 }
  mkdirSync(path.dirname(plist), { recursive: true })
  mkdirSync(parts.busDir, { recursive: true })
  writeFileSync(plist, text)
  const reload = reloadAgent(label, plist, parts)
  if (!reload.loaded)
    return failed([reload.line])
  return { stdout: [`${START_PREFIX}${reload.line}`, `${START_PREFIX}installed the keep-alive ${label} for ${repository}: it starts nothing by itself; while ${startedMarkOf(parts.busDir)}, which ${MIKO_START} writes, exists, the starter it runs stays up while the supervisor of the bus runs, and launchd reruns it within ${RAISED_WITHIN_S} s once it exits (${plist})`], stderr: [], exitCode: 0 }
}

export function recallAccount(repository: string, parts: KeepAliveParts): string {
  const { keepAlive } = systemNamed(parts.platform)
  const kept = keepAlive.valueIn(readOrNull(keepAliveFileOf(repository, parts.home, keepAlive)) ?? '', GH_ACCOUNT_VARIABLE)
  const chosenAtThisStart = keepAlive !== LAUNCHD && parts.env[GH_ACCOUNT_VARIABLE] !== undefined
  if (kept !== null && !chosenAtThisStart)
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
    return failed([`the flag changes the account in a launchd agent, which ${parts.platform} does not have; nothing was recorded. Start the factory with ${GH_ACCOUNT_VARIABLE}=${account} in its environment`])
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
  const reload = reloadAgent(label, plist, parts)
  return reload.loaded ? { stdout: [`${START_PREFIX}${reload.line}`, chosen], stderr: [], exitCode: 0 } : failed([reload.line])
}

export interface AgentValues {
  factoryDir: string
  tokenSource: string
}

export interface RenderedValues extends AgentValues {
  startedMark: string
}

export interface AgentCommand extends AgentValues {
  apply: boolean
}

export interface DiffRun extends LaunchctlRun {
  stdout: string
}

export interface AgentParts {
  template: string
  home: string
  uid: number
  clientFolders?: Readonly<Record<string, string>>
  startedMarkOf: (factoryDir: string) => string
  diff: (installed: string, rendered: string) => DiffRun
  launchctl: (args: string[]) => LaunchctlRun
}

function shellQuoted(value: string): string {
  return `'${value.replaceAll('\'', `'\\''`)}'`
}

export function renderAgent(template: string, values: RenderedValues): string {
  const rendered = new Map([
    ['shell', escapedXml(AGENT_SHELL)],
    ['factoryDir', escapedXml(shellQuoted(values.factoryDir))],
    ['tokenSource', escapedXml(values.tokenSource)],
    ['startedMark', escapedXml(values.startedMark)],
  ])
  return template.replaceAll(PLACEHOLDER, (placeholder: string, name: string) => {
    const value = rendered.get(name)
    if (value === undefined)
      throw new Error(`the template asks for ${placeholder}, which this command has no value for`)
    return value
  })
}

export function agentCommandOf(argv: string[], env: NodeJS.ProcessEnv): AgentCommand | null {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        [FACTORY_DIR_FLAG]: { type: 'string' },
        [TOKEN_SOURCE_FLAG]: { type: 'string' },
        [APPLY_FLAG]: { type: 'boolean', default: false },
      },
    })
    return {
      factoryDir: (values[FACTORY_DIR_FLAG] ?? env[FACTORY_DIR_VARIABLE] ?? '').trim(),
      tokenSource: (values[TOKEN_SOURCE_FLAG] ?? env[TOKEN_SOURCE_VARIABLE] ?? '').trim(),
      apply: values[APPLY_FLAG] === true,
    }
  }
  catch {
    return null
  }
}

function refusalsOf(command: AgentValues): string[] {
  return [
    ...(command.factoryDir === '' ? [`no factory directory: give --${FACTORY_DIR_FLAG} or ${FACTORY_DIR_VARIABLE}`] : []),
    ...(command.factoryDir !== '' && !path.isAbsolute(command.factoryDir) ? [`the factory directory ${command.factoryDir} is not absolute, and launchd does not start in this directory`] : []),
    ...(command.tokenSource === '' ? [`no token source: give --${TOKEN_SOURCE_FLAG} or ${TOKEN_SOURCE_VARIABLE}`] : []),
  ]
}

function refused(lines: string[]): BgResult {
  return { stdout: [], stderr: [...lines, 'nothing was written'].map(line => `${AGENT_COMMAND_PREFIX}${line}`), exitCode: 1 }
}

export function runAgentCommand(command: AgentCommand, parts: AgentParts): BgResult {
  const refusals = refusalsOf(command)
  if (refusals.length > 0)
    return refused(refusals)
  const installed = path.join(parts.home, LAUNCH_AGENTS, `${OWNER_AGENT}.plist`)
  const chosenAccount = existsSync(installed) ? accountInPlist(readFileSync(installed, 'utf8')) : null
  const template = renderAgent(parts.template, { ...command, startedMark: parts.startedMarkOf(command.factoryDir) })
  const withFolders = Object.entries(parts.clientFolders ?? {}).reduce((text, [name, folder]) => withVariableInPlist(text, name, folder), template)
  const rendered = withAccountInPlist(withFolders, chosenAccount)
  const diff = parts.diff(installed, rendered)
  if (diff.status > DIFF_FOUND_CHANGES)
    return refused([`diff could not compare ${installed} (exit ${diff.status}): ${diff.stderr.trim()}`])
  const domain = `gui/${parts.uid}`
  if (diff.status !== DIFF_FOUND_CHANGES && (!command.apply || parts.launchctl(['print', `${domain}/${OWNER_AGENT}`]).status === 0))
    return { stdout: [`${AGENT_COMMAND_PREFIX}${installed} already matches the template; nothing to do`], stderr: [], exitCode: 0 }
  const shown = diff.stdout === '' ? [] : [diff.stdout.trimEnd()]
  if (!command.apply)
    return { stdout: [...shown, `${AGENT_COMMAND_PREFIX}nothing was written; run again with --${APPLY_FLAG} to replace ${installed} and reload the agent`], stderr: [], exitCode: 0 }
  mkdirSync(path.dirname(installed), { recursive: true })
  writeFileSync(installed, rendered)
  const reload = reloadAgent(OWNER_AGENT, installed, parts)
  if (!reload.loaded)
    return { stdout: shown, stderr: [`${AGENT_COMMAND_PREFIX}${reload.line}; the agent is not loaded until launchctl bootstrap ${domain} ${installed} succeeds`], exitCode: 1 }
  return { stdout: [...shown, `${AGENT_COMMAND_PREFIX}${reload.line}`, `${AGENT_COMMAND_PREFIX}replaced ${installed} and reloaded ${OWNER_AGENT}; a bus node already running keeps the environment it started with until it next starts`], stderr: [], exitCode: 0 }
}

function brokenBy({ startError, runError }: ProgramEnd): string {
  return (startError ?? runError)?.message ?? ''
}

export function systemDiff(installed: string, rendered: string, programs: Programs = processPrograms): DiffRun {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'bus-agent-'))
  try {
    const candidate = path.join(scratch, `${OWNER_AGENT}.plist`)
    const nothingInstalled = path.join(scratch, 'nothing-installed')
    writeFileSync(candidate, rendered)
    writeFileSync(nothingInstalled, '')
    const run = programs.run('diff', ['-u', '--label', `${installed} (installed)`, '--label', `${installed} (rendered)`, existsSync(installed) ? installed : nothingInstalled, candidate])
    return { status: run.exitCode ?? DIFF_COULD_NOT_COMPARE, stdout: run.output, stderr: `${run.errors}${brokenBy(run)}` }
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function systemRun({ program, args }: SystemCommand, programs: Programs = processPrograms): LaunchctlRun {
  const run = programs.run(program, args)
  return { status: run.exitCode ?? 1, stderr: `${run.errors}${brokenBy(run)}` }
}

export function systemLaunchctl(args: string[], programs: Programs = processPrograms): LaunchctlRun {
  return systemRun({ program: 'launchctl', args }, programs)
}
