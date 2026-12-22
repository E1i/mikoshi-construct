import type { ClientAdapter, Invocation, Role, SessionPolicy, SessionReading, SessionSpec } from './client/contract.js'
import type { GhAccountToken } from './gh-account.js'
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, openSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { BUS_DB_VARIABLE } from '../core/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../core/session-marks.js'
import { CLIENT_ENV_PREFIXES, compactWindowOverlay } from './client/claude/adapter.js'
import { accountToken, recordedAccount } from './gh-account.js'
import { HOST_FAILURES, HostFaultPersists } from './host-fault.js'
import { machineDirOf, storedReviewModel } from './machine-limit-file.js'

export { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE, windowModeOf } from '../core/session-marks.js'
export type { WindowMode } from '../core/session-marks.js'
export { WIDE_VITEST_RULE } from './wide-vitest-guard.js'

const PROXY_ENV_KEYS = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy']

export const PREPARE_ENV_KEYS = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'PNPM_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', ...PROXY_ENV_KEYS]

export const TECHNOLOGY_WORDS = ['argv', 'spawn', 'stderr', 'stdout'] as const

export function clientInvocation(adapter: ClientAdapter, spec: SessionSpec): Invocation {
  const invocation = adapter.invocation(spec)
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation
}

const HEADLESS_POLICY: SessionPolicy = { profile: 'client-default', gateCommands: [], writePaths: [], mcpOff: true }

const ANY_HEADLESS_SESSION: SessionSpec = { kind: 'start', role: 'ghost', session: '', cwd: '', prompt: '', addDirs: [], pick: { model: null }, policy: HEADLESS_POLICY }

export function headlessInvocation(adapter: ClientAdapter, parts: Partial<SessionSpec> = {}): Invocation {
  return clientInvocation(adapter, { ...ANY_HEADLESS_SESSION, ...parts })
}

export function clientCommand(adapter: ClientAdapter): string {
  return headlessInvocation(adapter).command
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
const PREFIX_JOINER = /_$/

function marksTheSession(name: string): boolean {
  return WINDOW_LOOP_MARKS.includes(name) || CLIENT_ENV_PREFIXES.some(prefix => name.startsWith(prefix.replace(PREFIX_JOINER, '')))
}

export function witnessNodeEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const unmarked = Object.entries(withoutCard(witnessEnv(base))).filter(([name]) => !marksTheSession(name))
  return { ...Object.fromEntries(unmarked), CI: 'true' }
}

export interface BoundedRun { status: number | null, output: string, timedOut: boolean }

const RUN_BUFFER = 1 << 28
const GROUP_PIPE = 3
const COMMAND_STDERR = 4
const NAMES_ITS_GROUP = `exec ${COMMAND_STDERR}>&2 2>/dev/null; set -m; bash -c "$1" 2>&${COMMAND_STDERR} ${GROUP_PIPE}>&- ${COMMAND_STDERR}>&- & echo "$!" >&${GROUP_PIPE}; exec ${GROUP_PIPE}>&-; wait "$!"`

export type StopGroup = (group: number, name: NodeJS.Signals) => void

export function boundedShell(command: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, stopGroup: StopGroup): BoundedRun {
  const result = spawnSync('bash', ['-c', NAMES_ITS_GROUP, 'bash', command], { cwd, env, encoding: 'utf8', maxBuffer: RUN_BUFFER, timeout: Math.max(1, Math.floor(timeoutMs)), stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
  const group = Number(result.output?.[GROUP_PIPE] ?? 0)
  if (result.error !== undefined && group > 0)
    stopGroup(group, 'SIGKILL')
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`, timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' }
}

const SESSION_ENV_NAMES: ReadonlySet<string> = new Set([...PREPARE_ENV_KEYS, 'USER', 'LOGNAME', 'SHELL', 'TERM', 'GH_TOKEN', 'NODE_EXTRA_CA_CERTS'])
const OWN_ENV_PREFIXES = ['CONSTRUCT_', 'LC_']

function isSessionVariable(name: string): boolean {
  return SESSION_ENV_NAMES.has(name) || [...OWN_ENV_PREFIXES, ...CLIENT_ENV_PREFIXES].some(prefix => name.startsWith(prefix))
}

function listedVariables(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(base).filter(([name]) => isSessionVariable(name)))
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

export function cardSessionOverlay(root: string, base: NodeJS.ProcessEnv, size: string | null): NodeJS.ProcessEnv {
  return { ...(size === null ? {} : { [CARD_SIZE_VARIABLE]: size }), ...compactWindowOverlay(root, base, size) }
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
  const env: NodeJS.ProcessEnv = { ...witnessEnv(listedVariables(base)), ...headlessInvocation(adapter).env }
  if (card === undefined)
    return env
  const { [BUS_DB_VARIABLE]: _ownersBus, [CARD_SIZE_VARIABLE]: _inheritedSize, ...cardEnv } = env
  return { ...cardEnv, [CARD_VARIABLE]: String(card), ...cardOverlay }
}

export interface SpawnSessionParams {
  cwd: string
  sessionId: string
  prompt: string
  stdoutPath: string
  stderrPath: string
  env?: NodeJS.ProcessEnv
  addDirs?: string[]
  model?: string
  role?: Extract<Role, 'review' | 'ghost'>
  started?: (pid: number) => void
}

export function spawnSession(adapter: ClientAdapter, params: SpawnSessionParams): Promise<number> {
  const invocation = headlessInvocation(adapter, { role: params.role ?? ANY_HEADLESS_SESSION.role, session: params.sessionId, cwd: params.cwd, prompt: params.prompt, addDirs: params.addDirs ?? [], pick: { model: params.model ?? null } })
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

export function reviewSessionSpawner(adapter: ClientAdapter): SessionSpawner {
  return params => spawnSession(adapter, { ...params, role: 'review' })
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

  readonly spawnReview: SessionSpawner = async params => this.spawn({ ...params, role: 'review' })
}
