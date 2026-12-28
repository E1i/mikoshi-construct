import { spawnSync } from 'node:child_process'
import { START_BIN } from '../core/command-registry/owner-commands.js'
import { GH_ACCOUNT_VARIABLE } from '../core/layout/bus-path.js'

export const TECHNOLOGY_WORDS = ['errno', 'exec', 'gh', 'spawn', 'stderr', 'stdout'] as const

export interface GhSpawned {
  status: number | null
  stdout: string
  stderr: string
  error?: NodeJS.ErrnoException
}

export interface GhSpawnOptions {
  cwd?: string
  input?: string
  env?: NodeJS.ProcessEnv
  timeoutMs: number
}

export type GhSpawn = (command: string, args: string[], options: GhSpawnOptions) => GhSpawned

export const GH_TIMEOUT_SECONDS = 20
const GH_OUTPUT_BOUND_BYTES = 256 * 1024 * 1024

export function spawnGh(command: string, args: string[], options: GhSpawnOptions): GhSpawned {
  const run = spawnSync(command, args, { cwd: options.cwd, input: options.input, env: options.env, encoding: 'utf8', stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout: options.timeoutMs, killSignal: 'SIGKILL', maxBuffer: GH_OUTPUT_BOUND_BYTES })
  return { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '', error: run.error }
}

export const GH_ACCOUNT_FLAG = '--gh-account'
export const GH_LOGIN = /^[a-z\d][\w-]*$/i

export function recordedAccount(env: NodeJS.ProcessEnv): string | null {
  const account = env[GH_ACCOUNT_VARIABLE]
  return account === undefined || account === '' ? null : account
}

export function chosenAccount(account: string): string {
  return `the chosen gh account ${account}`
}

export function ranUnderAccount(account: string): string {
  return `the call ran under ${account}; ${START_BIN} ${GH_ACCOUNT_FLAG} <login> chooses the account the factory writes under`
}

export type GhAccountToken = { kind: 'token', token: string } | { kind: 'failed', reason: string, stderr: string }

export function accountToken(account: string, options: { command?: string, spawn?: GhSpawn, timeoutMs?: number } = {}): GhAccountToken {
  const run = (options.spawn ?? spawnGh)(options.command ?? 'gh', ['auth', 'token', '--user', account], { timeoutMs: options.timeoutMs ?? GH_TIMEOUT_SECONDS * 1000 })
  const token = run.stdout.trim()
  if (run.error === undefined && run.status === 0 && token !== '')
    return { kind: 'token', token }
  if (run.error !== undefined)
    return { kind: 'failed', reason: `gh could not be asked for the token of ${account}: ${run.error.message}`, stderr: run.stderr }
  return { kind: 'failed', reason: `gh holds no token of ${account}; gh auth login as ${account}`, stderr: run.stderr }
}
