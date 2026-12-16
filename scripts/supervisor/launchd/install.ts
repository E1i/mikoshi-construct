import type { BgResult } from '../bg.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { agentLabel, BUS_DB_VARIABLE, busDirOf, GH_ACCOUNT_VARIABLE, isOwnerCheckout, LAUNCH_AGENTS, OWNER_AGENT, OWNER_AGENT_FILE, pinBus } from '../../core/bus-path.js'
import { pnpmCommand, START_BIN } from '../../core/owner-commands.js'
import { GH_ACCOUNT_FLAG, GH_LOGIN, recordedAccount } from '../../ports/gh.js'
import { printBg } from '../bg.js'

export const AGENT_COMMAND_PREFIX = '[bus:agent] '
export const FACTORY_DIR_FLAG = 'factory-dir'
export const TOKEN_SOURCE_FLAG = 'token-source'
export const APPLY_FLAG = 'apply'
export const FACTORY_DIR_VARIABLE = 'CONSTRUCT_FACTORY_DIR'
export const TOKEN_SOURCE_VARIABLE = 'CONSTRUCT_BUS_TOKEN_SOURCE'
export const USAGE = `usage: ${pnpmCommand('bus:agent')} [--${FACTORY_DIR_FLAG} <absolute path>] [--${TOKEN_SOURCE_FLAG} <command that prints the GitHub token>] [--${APPLY_FLAG}] — renders the bus agent from its template and prints a diff against the installed file; --${APPLY_FLAG} replaces the file and reloads the agent. A value not given as a flag is read from ${FACTORY_DIR_VARIABLE} or ${TOKEN_SOURCE_VARIABLE}`

const TEMPLATE = path.join(import.meta.dirname, 'dev.mikoshi.bus.plist')
const PLACEHOLDER = /\{\{(\w+)\}\}/g
const DIFF_FOUND_CHANGES = 1
const DIFF_COULD_NOT_COMPARE = 2

export const START_PREFIX = '[factory:start] '
export const KEEP_ALIVE_PLATFORM = 'darwin'
export const AGENT_LOG = 'launchd.log'
export const RAISED_WITHIN_S = 20
export const HOLD_FLAG = '--hold'
export const MIKO_START = 'miko start'
export const STARTED_MARK = 'factory.started'
export const KEEP_ALIVE_PROGRAM = ['/usr/bin/env', START_BIN, HOLD_FLAG]
export const NO_ACCOUNT = 'none'

const PLIST = '.plist'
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

export function keepAliveFileOf(repository: string, home: string): string {
  return path.join(home, LAUNCH_AGENTS, `${isOwnerCheckout(repository) ? OWNER_AGENT : agentLabel(repository)}${PLIST}`)
}

export function keepAlivePlist(agent: KeepAliveAgent): string {
  return withAccountInPlist([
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
  ].join('\n'), agent.account)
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
  const reload = reloadAgent(label, plist, parts)
  if (!reload.loaded)
    return failed([reload.line])
  return { stdout: [`${START_PREFIX}${reload.line}`, `${START_PREFIX}installed the keep-alive ${label} for ${repository}: it starts nothing by itself; while ${startedMarkOf(parts.busDir)}, which ${MIKO_START} writes, exists, the starter it runs stays up while the supervisor of the bus runs, and launchd reruns it within ${RAISED_WITHIN_S} s once it exits (${plist})`], stderr: [], exitCode: 0 }
}

export function recallAccount(repository: string, parts: KeepAliveParts): string {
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
  startedMarkOf: (factoryDir: string) => string
  diff: (installed: string, rendered: string) => DiffRun
  launchctl: (args: string[]) => LaunchctlRun
}

function shellQuoted(value: string): string {
  return `'${value.replaceAll('\'', `'\\''`)}'`
}

export function renderAgent(template: string, values: RenderedValues): string {
  const rendered = new Map([
    ['factoryDir', escaped(shellQuoted(values.factoryDir))],
    ['tokenSource', escaped(values.tokenSource)],
    ['startedMark', escaped(values.startedMark)],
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
  const rendered = withAccountInPlist(renderAgent(parts.template, { ...command, startedMark: parts.startedMarkOf(command.factoryDir) }), chosenAccount)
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

export function systemDiff(installed: string, rendered: string): DiffRun {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'bus-agent-'))
  try {
    const candidate = path.join(scratch, `${OWNER_AGENT}.plist`)
    const nothingInstalled = path.join(scratch, 'nothing-installed')
    writeFileSync(candidate, rendered)
    writeFileSync(nothingInstalled, '')
    const run = spawnSync('diff', ['-u', '--label', `${installed} (installed)`, '--label', `${installed} (rendered)`, existsSync(installed) ? installed : nothingInstalled, candidate], { encoding: 'utf8' })
    return { status: run.status ?? DIFF_COULD_NOT_COMPARE, stdout: run.stdout ?? '', stderr: `${run.stderr ?? ''}${run.error?.message ?? ''}` }
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export function systemLaunchctl(args: string[]): LaunchctlRun {
  const run = spawnSync('launchctl', args, { encoding: 'utf8' })
  return { status: run.status ?? 1, stderr: `${run.stderr ?? ''}${run.error?.message ?? ''}` }
}

function main(): void {
  const command = agentCommandOf(process.argv.slice(2), process.env)
  if (command === null) {
    console.error(USAGE)
    process.exitCode = 2
    return
  }
  printBg(runAgentCommand(command, {
    template: readFileSync(TEMPLATE, 'utf8'),
    home: os.homedir(),
    uid: process.getuid?.() ?? 0,
    startedMarkOf: factoryDir => startedMarkOf(busDirOf(factoryBusOf({ ...process.env }, os.homedir(), factoryDir))),
    diff: systemDiff,
    launchctl: systemLaunchctl,
  }))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
