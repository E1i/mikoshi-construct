import type { Backoff, HostFault } from './host-fault.js'
import { Buffer } from 'node:buffer'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { commandLine, REBUILD_COMMANDS } from '../core/layout/generated-files.js'
import { accountToken, chosenAccount, GH_ACCOUNT_FLAG, ranUnderAccount, recordedAccount } from './gh-account.js'
import { backoffDelay, HOST_BACKOFF, HOST_FAILURES, hostFaultInText, hostFaultOf, HostFaultPersists } from './host-fault.js'

export const TECHNOLOGY_WORDS = ['exec', 'git', 'porcelain'] as const

export interface WorktreeEntry {
  path: string
  branch: string | undefined
}

export interface GitReader {
  dirty: (worktree: string) => number | undefined
  worktrees: (repoRoot: string) => WorktreeEntry[] | undefined
}

export interface GitOptions {
  maxBuffer?: number
  timeoutMs?: number
  input?: string
  env?: NodeJS.ProcessEnv
  errorsShown?: boolean
}

export interface GitRunner {
  read: (tree: string, args: readonly string[], options?: GitOptions) => string
  readOrNull: (tree: string, args: readonly string[], options?: GitOptions) => string | null
  readBytes: (tree: string, args: readonly string[], maxBuffer: number, options?: GitOptions) => Buffer
  readLater: (tree: string, args: readonly string[], options?: GitOptions) => Promise<string>
  succeeds: (tree: string, args: readonly string[], options?: GitOptions) => boolean
}

export type GitAnswer = string | Buffer | Error

export interface GitCall {
  tree: string
  args: string[]
}

const execFileAsync = promisify(execFile)

export const GIT_TIMEOUT_MS = 60_000
export const GIT_NETWORK_TIMEOUT_MS = 300_000
const NETWORK: ReadonlySet<string> = new Set(['fetch', 'push', 'pull', 'clone', 'ls-remote'])
const KILL_SIGNAL: NodeJS.Signals = 'SIGKILL'

function wordsOf(args: readonly string[]): string[] {
  const at = args[0] === '-C' ? 2 : 0
  return args.slice(at).filter((arg, index, rest) => !arg.startsWith('-') && rest[index - 1] !== '-c')
}

function commandOf(args: readonly string[]): string | undefined {
  return wordsOf(args)[0]
}

function gitTimeoutOf(args: readonly string[], options: GitOptions = {}): number {
  return options.timeoutMs ?? (NETWORK.has(commandOf(args) ?? '') ? GIT_NETWORK_TIMEOUT_MS : GIT_TIMEOUT_MS)
}

interface ChosenAccount {
  account: string
  token: string
}

interface GitInvocation {
  args: string[]
  options: GitOptions
  timeoutMs: number
  chosen: ChosenAccount | null
}

const CHOSEN_ACCOUNT_SETTINGS = [
  'credential.helper=',
  'credential.helper=!gh auth git-credential',
  'url.https://github.com/.insteadOf=git@github.com:',
  'url.https://github.com/.insteadOf=ssh://git@github.com/',
].flatMap(setting => ['-c', setting])

const SSH_URL = /^(?:(?:git\+)?ssh(?:\+git)?:\/\/|[^/:]+:(?!\/\/))/i

function invocationOf(tree: string, args: readonly string[], options: GitOptions = {}): GitInvocation {
  const timeoutMs = gitTimeoutOf(args, options)
  const account = NETWORK.has(commandOf(args) ?? '') ? recordedAccount(process.env) : null
  if (account === null)
    return { args: ['-C', tree, ...args], options, timeoutMs, chosen: null }
  const held = accountToken(account)
  if (held.kind === 'failed')
    throw new Error(held.reason)
  const invocation: GitInvocation = {
    args: ['-C', tree, ...CHOSEN_ACCOUNT_SETTINGS, ...args],
    options: { ...options, env: { ...(options.env ?? process.env), GH_TOKEN: held.token } },
    timeoutMs,
    chosen: { account, token: held.token },
  }
  if (commandOf(args) === 'push')
    refuseSshPush(tree, wordsOf(args)[1] ?? 'origin', invocation, account)
  return invocation
}

function refuseSshPush(tree: string, remote: string, { options, chosen }: GitInvocation, account: string): void {
  const asked: GitInvocation = {
    args: ['-C', tree, ...CHOSEN_ACCOUNT_SETTINGS, 'remote', 'get-url', '--push', '--all', remote],
    options: { env: options.env },
    timeoutMs: GIT_TIMEOUT_MS,
    chosen,
  }
  const overSsh = execute(asked).split('\n').find(url => SSH_URL.test(url))
  if (overSsh !== undefined)
    throw new Error(`git push ${remote} was not run: its push URL on this machine is ${overSsh}, and SSH pushes under a key, not under ${chosenAccount(account)} that ${GH_ACCOUNT_FLAG} names; make the push URL https://, git config --show-origin --get-regexp '^(url|remote)\\.' shows what sets it`)
}

export class GitFailedUnderAccount extends Error {
  readonly stderr: string
  readonly ranUnder: string

  constructor(failure: unknown, chosen: ChosenAccount) {
    const withoutToken = (text: string): string => text.replaceAll(chosen.token, '***')
    const ranUnder = ranUnderAccount(chosenAccount(chosen.account))
    const [command, ...said] = withoutToken(failure instanceof Error ? failure.message : String(failure)).split('\n')
    super([`${command}; ${ranUnder}`, ...said].join('\n'))
    this.stderr = withoutToken(stderrOf(failure))
    this.ranUnder = ranUnder
  }
}

export class GitTimedOut extends Error {
  readonly stderr: string

  constructor(readonly command: string, readonly timeoutMs: number, cause: unknown) {
    super(`git ${command} did not answer within ${timeoutMs / 1000}s and was killed${cause instanceof GitFailedUnderAccount ? `; ${cause.ranUnder}` : ''}`, { cause })
    this.stderr = stderrOf(cause)
  }
}

function timedOut(error: unknown): boolean {
  const failure = error as { code?: unknown, killed?: unknown, signal?: unknown } | null
  return failure?.code === 'ETIMEDOUT' || (failure?.killed === true && failure.signal === KILL_SIGNAL)
}

function failureOf({ args, timeoutMs, chosen }: GitInvocation, error: unknown): unknown {
  const failure = chosen === null ? error : new GitFailedUnderAccount(error, chosen)
  return timedOut(error) ? new GitTimedOut(args.join(' '), timeoutMs, failure) : failure
}

function bounded<T>(invocation: GitInvocation, call: () => T): T {
  try {
    return call()
  }
  catch (error) {
    throw failureOf(invocation, error)
  }
}

function settings({ options, timeoutMs }: GitInvocation) {
  return {
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', options.errorsShown === true ? 'inherit' : 'pipe'] as ('ignore' | 'pipe' | 'inherit')[],
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.maxBuffer === undefined ? {} : { maxBuffer: options.maxBuffer }),
    timeout: timeoutMs,
    killSignal: KILL_SIGNAL,
    ...(options.env === undefined ? {} : { env: options.env }),
  }
}

function execute(invocation: GitInvocation): string {
  return bounded(invocation, () => execFileSync('git', invocation.args, { ...settings(invocation), encoding: 'utf8' }))
}

function run(tree: string, args: readonly string[], options?: GitOptions): string {
  return execute(invocationOf(tree, args, options))
}

export const processGit: GitRunner = {
  read(tree, args, options) {
    return run(tree, args, options)
  },
  readOrNull(tree, args, options) {
    try {
      return run(tree, args, options)
    }
    catch {
      return null
    }
  },
  readBytes(tree, args, maxBuffer, options) {
    const invocation = invocationOf(tree, args, options)
    return bounded(invocation, () => execFileSync('git', invocation.args, { ...settings(invocation), maxBuffer }))
  },
  async readLater(tree, args, options) {
    const invocation = invocationOf(tree, args, options)
    const { env, maxBuffer } = invocation.options
    try {
      const { stdout } = await execFileAsync('git', invocation.args, {
        encoding: 'utf8',
        timeout: invocation.timeoutMs,
        killSignal: KILL_SIGNAL,
        ...(maxBuffer === undefined ? {} : { maxBuffer }),
        ...(env === undefined ? {} : { env }),
      })
      return stdout
    }
    catch (error) {
      throw failureOf(invocation, error)
    }
  },
  succeeds(tree, args, options) {
    try {
      run(tree, args, options)
      return true
    }
    catch {
      return false
    }
  },
}

export class BaseMissing extends Error {
  constructor(readonly base: string) {
    super(`the base ${base} is not in this clone: a shallow checkout without it cannot be diffed against it — fetch the base, or check out with a fetch depth that reaches it`)
  }
}

export type GitRead = (args: readonly string[]) => string

export function baseRead(read: GitRead, base: string, args: readonly string[]): string {
  try {
    return read(args)
  }
  catch (error) {
    throw error instanceof GitTimedOut ? error : new BaseMissing(base)
  }
}

export function requireBase(read: GitRead, base: string): string {
  return baseRead(read, base, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).trim()
}

export class InMemoryGit implements GitRunner {
  readonly calls: GitCall[] = []

  constructor(private readonly answer: (call: GitCall) => GitAnswer) {}

  read(tree: string, args: readonly string[]): string {
    const answered = this.answered(tree, args)
    return typeof answered === 'string' ? answered : answered.toString('utf8')
  }

  readOrNull(tree: string, args: readonly string[]): string | null {
    try {
      return this.read(tree, args)
    }
    catch {
      return null
    }
  }

  readBytes(tree: string, args: readonly string[]): Buffer {
    const answered = this.answered(tree, args)
    return typeof answered === 'string' ? Buffer.from(answered, 'utf8') : answered
  }

  async readLater(tree: string, args: readonly string[]): Promise<string> {
    return this.read(tree, args)
  }

  succeeds(tree: string, args: readonly string[]): boolean {
    try {
      this.answered(tree, args)
      return true
    }
    catch {
      return false
    }
  }

  private answered(tree: string, args: readonly string[]): string | Buffer {
    const call = { tree, args: [...args] }
    this.calls.push(call)
    const answer = this.answer(call)
    if (answer instanceof Error)
      throw answer
    return answer
  }
}

export function readThroughPort(tree: string, args: readonly string[]): string {
  return processGit.read(tree, args)
}

export type { Backoff }

export const SYNC_COMMANDS = ['fetch', 'commit', 'push'] as const

export const REF_LOCK_RACE = 'cannot lock ref'

export const GIT_BACKOFF: Backoff = { attempts: 4, firstMs: 250, sleep: HOST_BACKOFF.sleep }

export type GitCommand = (cwd: string, args: string[]) => string

export type GitOutcome = { kind: 'race', detail: string } | { kind: 'host', fault: HostFault } | { kind: 'refused', refusal: string }

const SYNC: ReadonlySet<string> = new Set(SYNC_COMMANDS)
const DENIAL = /^.*\b(?:fatal|error|remote):.*(?:operation not permitted|permission denied|read-only file system|denied to|\[remote rejected\]).*$/im

function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown } | null)?.stderr
  return typeof stderr === 'string' || stderr instanceof Uint8Array ? String(stderr).trim() : ''
}

function failureText(error: unknown): string {
  return `${error instanceof Error ? error.message : String(error)}\n${stderrOf(error)}`
}

function firstSaid(text: string): string {
  return text.split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
}

export function gitOutcomeOf(error: unknown): GitOutcome {
  const text = failureText(error)
  if (text.includes(REF_LOCK_RACE))
    return { kind: 'race', detail: firstSaid(text.slice(text.indexOf(REF_LOCK_RACE))) }
  const fault = hostFaultOf(error)
  if (fault !== null)
    return { kind: 'host', fault }
  return { kind: 'refused', refusal: firstSaid(stderrOf(error)) || firstSaid(text) }
}

export function gitRefusalIn(text: string | null): string | null {
  if (text === null || text.includes(REF_LOCK_RACE) || hostFaultInText(text) !== null)
    return null
  return DENIAL.exec(text)?.[0].trim() ?? null
}

export class GitRaceLost extends Error {
  readonly stderr: string

  constructor(readonly detail: string, attempts: number, cause: unknown) {
    super(`git lost a ref-lock race ${attempts} times: ${detail}`, { cause })
    this.stderr = stderrOf(cause)
  }
}

function settled(error: unknown, outcome: GitOutcome, attempts: number): unknown {
  if (outcome.kind === 'race')
    return new GitRaceLost(outcome.detail, attempts, error)
  if (outcome.kind === 'host')
    return new HostFaultPersists(outcome.fault, attempts)
  return error
}

interface PortedGitCommand extends GitCommand {
  readonly unported?: GitCommand
}

function unported(run: PortedGitCommand): GitCommand {
  return run.unported ?? run
}

export function syncThroughPort(run: GitCommand, cwd: string, args: string[], backoff: Backoff = GIT_BACKOFF): string {
  const raw = unported(run)
  for (let attempt = 0; ; attempt += 1) {
    try {
      return raw(cwd, args)
    }
    catch (error) {
      const outcome = gitOutcomeOf(error)
      if (outcome.kind === 'host')
        HOST_FAILURES.record(outcome.fault)
      if (outcome.kind === 'refused' || attempt + 1 >= backoff.attempts)
        throw settled(error, outcome, attempt + 1)
      backoff.sleep(backoffDelay(backoff, attempt))
    }
  }
}

export function throughGitPort(run: GitCommand, backoff: Backoff = GIT_BACKOFF): GitCommand {
  const raw = unported(run)
  const ported: GitCommand = (cwd, args) => SYNC.has(args[0] ?? '') ? syncThroughPort(raw, cwd, args, backoff) : raw(cwd, args)
  return Object.assign(ported, { unported: raw })
}

export const retriedGit: GitCommand = throughGitPort((cwd, args) => processGit.read(cwd, args))

export function loadedCodeSha(): string | null {
  return processGit.readOrNull(import.meta.dirname, ['rev-parse', 'HEAD'])?.trim() ?? null
}

export function parseWorktrees(porcelain: string): WorktreeEntry[] {
  return porcelain.split('\n\n').filter(block => block.trim() !== '').map((block) => {
    const lines = block.split('\n')
    const branch = lines.find(line => line.startsWith('branch '))?.slice('branch '.length).replace(/^refs\/heads\//, '')
    return { path: lines.find(line => line.startsWith('worktree '))!.slice('worktree '.length), branch }
  })
}

export const gitReader: GitReader = {
  dirty(worktree) {
    try {
      return run(worktree, ['status', '--porcelain']).split('\n').filter(line => line !== '').length
    }
    catch {
      return undefined
    }
  },
  worktrees(repoRoot) {
    try {
      return parseWorktrees(run(repoRoot, ['worktree', 'list', '--porcelain']))
    }
    catch {
      return undefined
    }
  },
}

export type TreeRun = (cwd: string, args: readonly string[]) => { status: number | null, stderr: string }

export type TreeRerun = { kind: 'ran', outputs: ReadonlyMap<string, string | null> } | { kind: 'failed', why: string }

export interface TreeReading {
  current: (file: string) => string | null
  base: (file: string) => string | null
  rerun: (command: readonly string[], outputs: readonly string[]) => TreeRerun
}

function registeredRebuild(args: readonly string[]): readonly string[] | undefined {
  return REBUILD_COMMANDS.find(command => command.length === args.length && command.every((word, index) => word === args[index]))
}

export function pnpmRerun(cwd: string, args: readonly string[]): { status: number | null, stderr: string } {
  const rebuild = registeredRebuild(args)
  if (rebuild === undefined)
    return { status: null, stderr: `refused: ${commandLine(args)} is not a registered derived-file rebuild` }
  const run = spawnSync('pnpm', [...rebuild], { cwd, encoding: 'utf8' })
  return { status: run.status, stderr: run.error?.message ?? run.stderr }
}

function textIn(worktree: string, file: string): string | null {
  try {
    return readFileSync(path.join(worktree, file), 'utf8')
  }
  catch {
    return null
  }
}

function putBack(worktree: string, held: ReadonlyMap<string, string | null>): void {
  for (const [file, text] of held) {
    if (text === null)
      rmSync(path.join(worktree, file), { force: true })
    else
      writeFileSync(path.join(worktree, file), text)
  }
}

export function treeReading(read: (cwd: string, args: string[]) => string, worktree: string, base: string, run: TreeRun): TreeReading {
  return {
    current: file => textIn(worktree, file),
    base: (file) => {
      try {
        return read(worktree, ['show', `${base}:${file}`])
      }
      catch {
        return null
      }
    },
    rerun: (command, outputs) => {
      const held = new Map(outputs.map(file => [file, textIn(worktree, file)]))
      try {
        const result = run(worktree, command)
        if (result.status !== 0)
          return { kind: 'failed', why: `exited ${result.status ?? 'without a status'}: ${result.stderr.trim()}` }
        return { kind: 'ran', outputs: new Map(outputs.map(file => [file, textIn(worktree, file)])) }
      }
      finally {
        putBack(worktree, held)
      }
    },
  }
}
