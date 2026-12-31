import type { ClientAdapter, Effort, Invocation, Role, SessionPolicy, SessionReading, SessionSpec } from './client/contract.js'
import type { FencePolicy } from './fence/policy.js'
import type { GhAccountToken } from './gh-account.js'
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, openSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { BUS_DB_VARIABLE } from '../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../core/layout/session-marks.js'
import { FENCE_ENDED_A_SILENT_CLIENT, FENCE_STARTS_THE_CLIENT } from './client/contract.js'
import { isVariableOfAnyClient } from './client/index.js'
import { unresolvedCommandWord } from './command-on-path.js'
import { fenceInvocation, realPlace } from './fence/fence-run.js'
import { holds } from './fence/profile.js'
import { accountToken, recordedAccount } from './gh-account.js'
import { processGit } from './git.js'
import { HOST_FAILURES, HostFaultPersists } from './host-fault.js'
import { wordsLiftingTheOwnSandbox } from './isolation.js'
import { machineDirOf, storedReviewModel } from './machine-limit-file.js'
import { thisSystem } from './process/index.js'

export { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE, windowModeOf } from '../core/layout/session-marks.js'
export type { WindowMode } from '../core/layout/session-marks.js'
export { WIDE_VITEST_RULE } from './wide-vitest-guard.js'

const PROXY_ENV_KEYS = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy']

export const PREPARE_ENV_KEYS = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'PNPM_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', ...PROXY_ENV_KEYS]

export const TECHNOLOGY_WORDS = ['argv', 'spawn', 'stderr', 'stdout'] as const

export const FENCED_SESSION_LIMIT_MS = 24 * 60 * 60 * 1000

export const FENCE_STOP_SIGNAL = 'SIGTERM'

export interface SessionFence {
  policyOf: (tree: string, files: readonly string[]) => FencePolicy
  writes?: readonly string[]
  limitMs?: number
  silentMs?: number
  output?: string
  opensOutput?: true
  proxyLog?: string
  env?: NodeJS.ProcessEnv
}

export interface ClientStart {
  fence?: SessionFence
  binary?: string
}

function programFile(command: string, searchPath: string): string {
  if (path.isAbsolute(command))
    return command
  const folder = searchPath.split(path.delimiter).find(each => path.isAbsolute(each) && unresolvedCommandWord(command, each) === null)
  if (folder === undefined || command.includes('/'))
    throw new Error(`the client command ${command} is not found on PATH, so the fence cannot start it`)
  return path.join(folder, command)
}

function gitSetting(tree: string, name: string): string {
  try {
    return processGit.read(tree, ['config', name]).trim()
  }
  catch {
    throw new Error(`git names no ${name} for ${tree}, and the fence hides the git settings of the user from the client`)
  }
}

function toolsInHome(tools: readonly string[]): string[] {
  const home = realPlace(os.homedir())
  return tools.filter(tool => holds(home, realPlace(tool)))
}

function inTheFence({ cwd: tree, addDirs, policy }: SessionSpec, invocation: Invocation, { policyOf, writes = [], limitMs = FENCED_SESSION_LIMIT_MS, silentMs, output, opensOutput, proxyLog, env = process.env }: SessionFence): Invocation {
  if (invocation.fenceNeeds === undefined)
    throw new Error(`the command ${invocation.command} names neither its home nor its hosts, so the fence cannot hold it`)
  const { home, hosts, silentMs: mayBeSilentMs } = invocation.fenceNeeds
  const files = [...policy.writePaths, ...writes]
  const ofTheTree = policyOf(tree, files)
  const program = programFile(invocation.command, env.PATH ?? '')
  const { command, args } = fenceInvocation({
    policy: {
      ...ofTheTree,
      treeWritable: policy.writesTree,
      writes: policy.writesTree ? ofTheTree.writes : files,
      reads: [...new Set([...ofTheTree.reads, ...addDirs, ...(env.PNPM_HOME ? [env.PNPM_HOME] : [])])],
      hosts: [...new Set([...ofTheTree.hosts, ...hosts])],
    },
    clientHome: home,
    tools: toolsInHome([program, process.execPath]),
    identity: { name: gitSetting(tree, 'user.name'), email: gitSetting(tree, 'user.email') },
    limitMs,
    ...(mayBeSilentMs === undefined ? {} : { watch: { silentMs: silentMs ?? mayBeSilentMs, output: output ?? null, ...(opensOutput === undefined ? {} : { opensOutput }), startLine: FENCE_STARTS_THE_CLIENT, silentLine: FENCE_ENDED_A_SILENT_CLIENT } }),
    ...(proxyLog === undefined ? {} : { proxyLog }),
    command: program,
    args: invocation.args,
  })
  return { command, args, env: invocation.env, stdin: invocation.stdin }
}

function askedInvocation(adapter: ClientAdapter, spec: SessionSpec): Invocation {
  const invocation = adapter.invocation(spec)
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation
}

export function clientInvocation(adapter: ClientAdapter, spec: SessionSpec, { fence, binary }: ClientStart = {}): Invocation {
  if (spec.server !== undefined && (spec.policy.form !== 'turn' || adapter.windowTurns === undefined))
    throw new Error(`the client ${adapter.id} takes the server ${spec.server.name} only in a window turn, and this start is none`)
  const asked = askedInvocation(adapter, spec)
  const invocation = binary === undefined ? asked : { ...asked, command: binary }
  if (adapter.confinement(spec.policy) === 'fence') {
    if (fence === undefined)
      throw new Error(`the client ${adapter.id} has no write confinement of its own for the role ${spec.role}, and this start wraps it in no fence`)
    return inTheFence(spec, invocation, fence)
  }
  const lifting = wordsLiftingTheOwnSandbox(invocation.args.filter(word => word !== spec.prompt))
  if (lifting.length > 0)
    throw new Error(`the client ${adapter.id} confines itself for the role ${spec.role}, and its command carries ${lifting.join(' ')}, which switches that off`)
  return invocation
}

const NOTHING_ASKED: SessionPolicy = { form: 'headless', profile: 'client-default', writesTree: false, gateCommands: [], writePaths: [], mcpOff: false, narrowedTools: false, userInstructions: true, resumable: false, secondClientProbe: false }

const NO_SESSION: SessionSpec = { kind: 'start', role: 'review', session: '', cwd: '', prompt: '', addDirs: [], pick: { model: null }, policy: NOTHING_ASKED }

function withNoSession(adapter: ClientAdapter): Invocation {
  return askedInvocation(adapter, NO_SESSION)
}

export function streamReading(adapter: ClientAdapter, stdoutPath: string): SessionReading {
  return adapter.reading({ session: '', cwd: '', stdoutPath, stderrPath: null, exitCode: null })
}

export const REVIEW_MODEL_VARIABLE = 'CONSTRUCT_REVIEW_MODEL'

export type StoredReviewModel = () => string | null

export function limitFileReviewModel(env: NodeJS.ProcessEnv = process.env): StoredReviewModel {
  return () => storedReviewModel(machineDirOf(env))
}

export function reviewModelOf(env: NodeJS.ProcessEnv = process.env, stored: StoredReviewModel = limitFileReviewModel(env)): string | undefined {
  const model = env[REVIEW_MODEL_VARIABLE]?.trim()
  return model === undefined || model === '' ? stored() ?? undefined : model
}

export const CARD_SIZE_VARIABLE = 'CONSTRUCT_CARD_SIZE'

export function witnessEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { FORCE_COLOR: _forced, CLICOLOR_FORCE: _clicolorForced, ...rest } = base
  return { ...rest, NO_COLOR: '1' }
}

export function withoutCard(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { [CARD_VARIABLE]: _card, [CARD_SIZE_VARIABLE]: _size, [WINDOW_VARIABLE]: _window, ...rest } = base
  return rest
}

const WINDOW_LOOP_MARKS: readonly string[] = [LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE]

function marksTheSession(name: string): boolean {
  return WINDOW_LOOP_MARKS.includes(name) || isVariableOfAnyClient(name)
}

export function witnessNodeEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const unmarked = Object.entries(withoutCard(witnessEnv(base))).filter(([name]) => !marksTheSession(name))
  return { ...Object.fromEntries(unmarked), CI: 'true' }
}

export interface BoundedRun { status: number | null, output: string, timedOut: boolean }

const RUN_BUFFER = 1 << 28
const GROUP_PIPE = 3
const COMMAND_STDERR = 4
const NAMES_ITS_GROUP = `exec ${COMMAND_STDERR}>&2 2>/dev/null; set -m; "$0" -c "$1" 2>&${COMMAND_STDERR} ${GROUP_PIPE}>&- ${COMMAND_STDERR}>&- & echo "$!" >&${GROUP_PIPE}; exec ${GROUP_PIPE}>&-; wait "$!"`

export type StopGroup = (group: number, name: 'SIGKILL') => void

export function boundedShell(command: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, stopGroup: StopGroup): BoundedRun {
  const result = spawnSync(thisSystem.commandShell, ['-c', NAMES_ITS_GROUP, thisSystem.commandShell, command], { cwd, env, encoding: 'utf8', maxBuffer: RUN_BUFFER, timeout: Math.max(1, Math.floor(timeoutMs)), stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
  const group = Number(result.output?.[GROUP_PIPE] ?? 0)
  if (result.error !== undefined && group > 0)
    stopGroup(group, 'SIGKILL')
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`, timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' }
}

const SESSION_ENV_NAMES: ReadonlySet<string> = new Set([...PREPARE_ENV_KEYS, 'USER', 'LOGNAME', 'SHELL', 'TERM', 'GH_TOKEN', 'NODE_EXTRA_CA_CERTS'])
const OWN_ENV_PREFIXES = ['CONSTRUCT_', 'LC_']

function listedVariables({ envPrefixes }: ClientAdapter, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const prefixes = [...OWN_ENV_PREFIXES, ...envPrefixes]
  return Object.fromEntries(Object.entries(base).filter(([name]) => SESSION_ENV_NAMES.has(name) || prefixes.some(prefix => name.startsWith(prefix))))
}

const BODY_CARD_PREFIX = 'card: '
const SIZE_OF_CARD_LINE = /^#\d+ \S+ \[[^/\]]+\/[^/\]]+\/([^/\]]+)\//

export function cardSizeIn(cardBody: string | null): string | null {
  if (cardBody === null)
    return null
  const first = cardBody.split('\n')[0]!.trim()
  const line = first.startsWith(BODY_CARD_PREFIX) ? first.slice(BODY_CARD_PREFIX.length) : first
  return SIZE_OF_CARD_LINE.exec(line)?.[1] ?? null
}

export function cardSessionOverlay(client: Pick<ClientAdapter, 'compactionOverlay'>, root: string, base: NodeJS.ProcessEnv, size: string | null): NodeJS.ProcessEnv {
  return { ...(size === null ? {} : { [CARD_SIZE_VARIABLE]: size }), ...client.compactionOverlay(root, base, size) }
}

export type AccountTokenOf = (account: string) => GhAccountToken

export function withAccountToken(session: NodeJS.ProcessEnv, launching: NodeJS.ProcessEnv = process.env, tokenOf: AccountTokenOf = accountToken): NodeJS.ProcessEnv {
  const account = recordedAccount(launching)
  if (account === null)
    return session
  const token = tokenOf(account)
  if (token.kind === 'failed')
    throw new Error(token.reason)
  return { ...session, GH_TOKEN: token.token }
}

export function sessionEnv(adapter: ClientAdapter, base: NodeJS.ProcessEnv = process.env, card?: number, cardOverlay: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...witnessEnv(listedVariables(adapter, base)), ...withNoSession(adapter).env }
  if (card === undefined)
    return env
  const { [BUS_DB_VARIABLE]: _ownersBus, [CARD_SIZE_VARIABLE]: _inheritedSize, ...cardEnv } = env
  return { ...cardEnv, [CARD_VARIABLE]: String(card), ...cardOverlay }
}

export interface SpawnSessionParams {
  role: Extract<Role, 'review' | 'ghost'>
  policy: SessionPolicy
  cwd: string
  sessionId: string
  prompt: string
  stdoutPath: string
  stderrPath: string
  env?: NodeJS.ProcessEnv
  addDirs?: string[]
  model?: string
  effort?: Effort
  fence?: SessionFence
  started?: (pid: number) => void
}

export function spawnSession(adapter: ClientAdapter, params: SpawnSessionParams): Promise<number> {
  const invocation = clientInvocation(adapter, { kind: 'start', role: params.role, session: params.sessionId, cwd: params.cwd, prompt: params.prompt, addDirs: params.addDirs ?? [], pick: { model: params.model ?? null, effort: params.effort ?? null }, policy: params.policy }, { fence: params.fence })
  const env = { ...withAccountToken(sessionEnv(adapter, params.env), params.env), ...invocation.env }
  const outFd = openSync(params.stdoutPath, 'w')
  const errFd = openSync(params.stderrPath, 'w')
  let closed = false
  const closeOnce = (): void => {
    if (!closed) {
      closed = true
      closeSync(outFd)
      closeSync(errFd)
    }
  }

  return new Promise((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: params.cwd,
      env,
      stdio: ['ignore', outFd, errFd],
    })
    if (child.pid !== undefined)
      params.started?.(child.pid)

    child.on('error', (error) => {
      closeOnce()
      const fault = HOST_FAILURES.notice(error)
      reject(fault === null ? error : Object.assign(new HostFaultPersists(fault, 1), { message: error.message, code: (error as NodeJS.ErrnoException).code, cause: error }))
    })

    child.on('close', (code) => {
      closeOnce()
      resolve(code ?? 1)
    })
  })
}

export type SessionSpawner = (params: SpawnSessionParams) => Promise<number>

export function sessionSpawner(adapter: ClientAdapter): SessionSpawner {
  return params => spawnSession(adapter, params)
}

export interface SessionRun {
  code: number
  stdout?: string
  stderr?: string
}

export type SessionAnswer = SessionRun | Error

export class InMemorySessions {
  readonly started: SpawnSessionParams[] = []

  constructor(private readonly answer: (params: SpawnSessionParams) => SessionAnswer) {}

  readonly spawn: SessionSpawner = async (params) => {
    this.started.push(params)
    const answered = this.answer(params)
    if (answered instanceof Error)
      throw answered
    writeFileSync(params.stdoutPath, answered.stdout ?? '')
    writeFileSync(params.stderrPath, answered.stderr ?? '')
    return answered.code
  }
}
