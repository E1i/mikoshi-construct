import type { CardScope } from '../../../src/card/test-runner.js'
import type { ServeRecord } from '../../../src/presets/index.js'
import type { BusAfterFailure, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusLease } from '../../core/ports/bus-contract.js'
import type { VERIFICATION_WORDS } from '../../core/quality/verification.js'
import type { WitnessSubject, WitnessVerdict } from '../../policy/witness-denial.js'
import type { Programs, StartedProgram } from '../../ports/child-process.js'
import type { KilledLauncher, LauncherAsk } from '../../ports/tree-publish.js'
import type { BaseRun, ReplacementField, Witness } from '../../ports/witnesses.js'
import type { GitAsync, ShellResult } from '../../ports/worktree.js'
import type { QueuedWitness } from './witness-candidates.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import { CARD_ADMITTED, CARD_CLOSED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED, QUESTION_AGENT, WITNESS_PHASE, WITNESS_RECORDED } from '../../core/events/events.js'
import { GREEN, RED, UNCHECKED } from '../../policy/witness-denial.js'
import { processPrograms, unlessRefused } from '../../ports/child-process.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { killedByTheHost } from '../../ports/host-fault.js'
import { isFullSha } from '../../ports/identifier-shapes.js'
import { serveRecordAt } from '../../ports/serve-record.js'
import { witnessEnv } from '../../ports/session.js'
import { launcherWait, repairedLauncher } from '../../ports/tree-publish.js'
import { BASE_PHASE, cardScopeOfAdmitted, namedOutsideTheCard, redOnMainProposal, runOnTreeAsync, witnessesFindingNoTest } from '../../ports/witnesses.js'
import { gitIn, gitInAsync, SetupTurns, withWorktreeAsync } from '../../ports/worktree.js'

export const WITNESS_UNRUN = 'witness_unrun'
export const WITNESS_KIND = 'witness'
export const WITNESS_NO_SERVE = 'witness_no_serve'
const SHELL_BUFFER = 1 << 28
const LOCKFILE = 'pnpm-lock.yaml'
const INSTALL = 'pnpm install --frozen-lockfile'
const VERIFIED_BY_RUNNING_WITNESSES: typeof VERIFICATION_WORDS[number] = 'run'

export interface TimedShellResult extends ShellResult { timedOut: boolean, signal?: string | null }
export type TimedShell = (command: string, cwd: string, timeoutMs: number, started?: (pid: number) => void) => Promise<TimedShellResult>

const GROUP_KILL_GRACE_MS = 10_000
const GROUP_RUNNER = [
  `const { spawn } = require('node:child_process')`,
  `const { constants } = require('node:os')`,
  `const [budget, command] = process.argv.slice(1)`,
  `const child = spawn('bash', ['-c', command], { detached: true, stdio: 'inherit' })`,
  `const timer = setTimeout(() => {`,
  `  try { process.kill(-child.pid, 'SIGKILL') } catch {}`,
  `  process.kill(process.pid, 'SIGKILL')`,
  `}, Number(budget))`,
  `child.on('error', () => process.exit(127))`,
  `child.on('exit', (code, signal) => {`,
  `  clearTimeout(timer)`,
  `  process.exit(code ?? 128 + (constants.signals[signal] ?? 0))`,
  `})`,
].join('\n')

function signalQuietly(target: number, signal: NodeJS.Signals): void {
  try {
    process.kill(target, signal)
  }
  catch {}
}

export async function realTimedShell(command: string, cwd: string, timeoutMs: number, started?: (pid: number) => void, programs: Programs = processPrograms): Promise<TimedShellResult> {
  const limitMs = Math.max(1, Math.floor(timeoutMs))
  const startedAt = performance.now()
  const { pid, output, errors, exited, ended } = unlessRefused(programs.start(process.execPath, ['-e', GROUP_RUNNER, String(limitMs), command], { cwd, env: witnessEnv(), detached: true, output: 'piped', errors: 'piped' }))
  const said = { output: '', errors: '' }
  let overBuffer = false
  let running = true
  const kill = (): void => {
    if (running && pid !== null)
      signalQuietly(pid, 'SIGKILL')
  }
  const deadline = setTimeout(kill, timeoutMs + GROUP_KILL_GRACE_MS)
  for (const [name, stream] of [['output', output], ['errors', errors]] as const) {
    stream?.setEncoding('utf8')
    stream?.on('data', (chunk: string) => {
      said[name] += chunk
      overBuffer ||= said[name].length > SHELL_BUFFER
      if (overBuffer)
        kill()
    })
  }
  if (pid !== null)
    started?.(pid)
  await exited
  running = false
  const ranMs = performance.now() - startedAt
  const { exitCode, signal } = await ended
  clearTimeout(deadline)
  return { status: overBuffer ? null : exitCode, output: `${said.output}${said.errors}`, signal, timedOut: (signal === 'SIGKILL' && ranMs >= limitMs) || overBuffer }
}

export interface WitnessTrees {
  baseOf: (pr: number, head: string) => Promise<string>
  withTree: <T>(base: string, run: (tree: string) => Promise<T>) => Promise<T>
}

export type Lease = BusLease<QueuedWitness['queue']>

export interface WitnessChildIdentity {
  pid: number
  pgid: number
  lstart: string
}

export type IdentityReader = (pid: number) => WitnessChildIdentity | null

export interface WitnessInstance {
  instance: string
  generation: string
}

export interface WitnessChildStart extends WitnessInstance, WitnessChildIdentity {
  mode: 'child'
  kind: string
  taskKey: string
  tree: string
}

export interface WitnessChildEnd {
  instance: string
  pid: number
  taskKey: string
  exit: number | null
  signal: string | null
}

export interface WitnessCards {
  subjectOf: (cardId: number) => WitnessSubject | null
  eventsOf: (cardId: number, query?: Omit<BusEventsQuery, 'card'>) => BusEventRow[]
  latestEvent: (query: BusEventsQuery & { since?: number }) => BusEventRow | null
  pullRequestsOf: (cardId: number) => readonly { state: string | null }[]
  closedWaitIds: () => readonly string[]
}

export interface WitnessTasks {
  assertHeld: (lease: Lease) => void
  complete: (ts: string, lease: Lease, outcome: BusEventDraft[]) => void
  fail: (ts: string, lease: Lease, failure: BusFailure) => BusAfterFailure
  appendEvent: (event: BusEventDraft) => boolean
  openOwnerWait: (closedWaits: readonly string[], ts: string, actor: string, ask: LauncherAsk) => string
  recordChildStarted: (ts: string, actor: string, child: WitnessChildStart) => boolean
  recordChildEnded: (ts: string, actor: string, ended: WitnessChildEnd) => boolean
  isStaleLease: (error: unknown) => boolean
  baseOfKey: (key: string) => string | undefined
  instanceOf: (env: NodeJS.ProcessEnv) => WitnessInstance
  budgetMs: number
}

export interface WitnessBindings {
  cards: WitnessCards
  tasks: WitnessTasks
}

export interface WitnessParts extends WitnessBindings {
  env: NodeJS.ProcessEnv
  clock: () => Date
  trees: WitnessTrees
  shell: TimedShell
  log: (line: string) => void
  identity?: IdentityReader
  programs?: Programs
}

export const UNFIT = 'unfit'
export const WITNESS_UNFIT = 'witness_unfit'
export const ON_BASE = 'base'
export const ON_HEAD = 'head'

const WITNESS_ID = /^(W[1-9]\d*):/
const HEAD_STEP = 'P8 sketch'
const SIDE_OF_STEP: Readonly<Record<string, string>> = { [BASE_PHASE]: ON_BASE, [HEAD_STEP]: ON_HEAD }

export function witnessIdOf(witness: Witness, at: number): string {
  return WITNESS_ID.exec(witness.criterion)?.[1] ?? `W${at + 1}`
}

function witnessIdsByCommand(witnesses: readonly Witness[]): Map<string, string> {
  return new Map(witnesses.flatMap((witness, at) => [witness.command, ...witness.onBase === undefined ? [] : [witness.onBase.command]].map(command => [command, witnessIdOf(witness, at)] as const)))
}

export type NodeVerdict = WitnessVerdict | typeof UNFIT

type BaseJudgement
  = | { kind: 'green' }
    | { kind: 'red', detail: string }
    | { kind: 'unfit', why: string[], replacement: ReplacementField[] | null, files: string[] }

function latestAdmittedText(cards: WitnessCards, cardId: number): string | undefined {
  for (const admitted of cards.eventsOf(cardId, { types: [CARD_ADMITTED], newestFirst: true })) {
    if (typeof admitted.data?.text === 'string')
      return admitted.data.text
  }
  return undefined
}

function cardScopeOf(cards: WitnessCards, subject: WitnessSubject): CardScope | null {
  const text = latestAdmittedText(cards, subject.cardId)
  return text === undefined ? null : cardScopeOfAdmitted(subject.cardId, text, subject.creates)
}

function changedOnHead(tree: string, base: string, head: string): string[] {
  try {
    return gitIn(tree, ['diff', '--name-only', '--diff-filter=d', base, head]).split('\n').filter(file => file !== '')
  }
  catch (error) {
    throw new WitnessNotRun(`the diff of ${head} against the base ${base} could not be read, so no witness is judged unfit on a guess: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
  }
}

function unfitJudgement(why: string[], unfit: readonly Witness[], witnesses: readonly Witness[], changed: readonly string[]): BaseJudgement {
  return { kind: 'unfit', why, ...redOnMainProposal(unfit, witnesses, changed) }
}

export type WitnessOutcome
  = | { kind: 'recorded', taskKey: string, verdict: NodeVerdict, base: string, detail: string, replacement?: ReplacementField[] | null }
    | { kind: 'skipped', taskKey: string, why: string }
    | { kind: 'denied', taskKey: string, denial: { kind: 'technical', reason: string, detail: string }, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }

class WitnessRed extends Error {
  constructor(readonly step: string, readonly problem: string) {
    super(`${step}: ${problem}`)
  }
}

class WitnessNotRun extends Error {}

class WitnessTimedOut extends WitnessNotRun {
  constructor(command: string, budgetMs: number) {
    super(`a witness command ran past the budget of ${budgetMs} ms: ${command}`)
  }
}

class ServeAddressTaken extends WitnessNotRun {
  constructor(url: string) {
    super(`${url} already answers before the serve command starts, so a witness would read a server this node did not start`)
  }
}

class WitnessCouldNotCheck extends Error {}

class WitnessKilledByTheHost extends WitnessCouldNotCheck {
  constructor(command: string, result: TimedShellResult) {
    super(`the host killed the witness command twice (${result.signal ?? `exit ${result.status}`}), so it has no verdict: ${command}`)
  }
}

class NoServeDeclared extends Error {
  constructor(command: string, head: string) {
    super(`a browser witness on a URL needs the repository's server, and there is no serve in construct.json at ${head} or in .construct/attach.json: declare serve: { command, url, readyTimeoutMs } in construct.json, or attach with --serve and --serve-url; nothing ran: ${command}`)
  }
}

const BROWSER_COMMAND = /(?:^|[\s/])browser-(?:lab|witness)\.mjs\s/
const URL_IN_COMMAND = /https?:\/\/[^\s'"`]+/g
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
const SERVE_POLL_MS = 100
const SERVE_ATTEMPT_MS = 1_000
const SERVE_STOP_GRACE_MS = 2_000
const SERVE_STDERR_TAIL = 400

function needsServer(command: string, serve: ServeRecord | null): boolean {
  const urls = (command.match(URL_IN_COMMAND) ?? []).filter(url => URL.canParse(url)).map(url => new URL(url))
  return urls.some(url => LOOPBACK_HOSTS.has(url.hostname) || (serve !== null && url.origin === new URL(serve.url).origin))
}

async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(SERVE_ATTEMPT_MS), redirect: 'manual' })
    await response.body?.cancel()
    return true
  }
  catch {
    return false
  }
}

interface RunningServer {
  program: StartedProgram
  exited: () => boolean
  stderr: () => string
}

function startServer(command: string, cwd: string, programs: Programs): RunningServer {
  const program = unlessRefused(programs.start('bash', ['-c', command], { cwd, env: witnessEnv(), detached: true, errors: 'piped' }))
  let exited = false
  let stderr = ''
  program.errors?.on('data', (chunk) => {
    stderr = `${stderr}${String(chunk)}`.slice(-SERVE_STDERR_TAIL)
  })
  void (async () => {
    await program.exited
    exited = true
  })()
  return { program, exited: () => exited, stderr: () => stderr.trim() }
}

async function notAnswering(server: RunningServer, serve: ServeRecord, patienceMs: number, clock: () => Date): Promise<string | null> {
  const deadline = clock().getTime() + patienceMs
  while (clock().getTime() < deadline) {
    if (server.exited())
      return `the serve command "${serve.command}" exited before ${serve.url} answered: ${server.stderr() || 'no output'}`
    if (await answers(serve.url))
      return null
    await sleep(SERVE_POLL_MS)
  }
  return `${serve.url} did not answer within ${patienceMs} ms of the serve command "${serve.command}" starting`
}

function signalGroup({ pid }: StartedProgram, signal: NodeJS.Signals): void {
  if (pid !== null)
    signalQuietly(-pid, signal)
}

async function stopServer({ program }: RunningServer): Promise<void> {
  signalGroup(program, 'SIGTERM')
  await Promise.race([program.exited, sleep(SERVE_STOP_GRACE_MS)])
  signalGroup(program, 'SIGKILL')
  program.errors?.destroy()
}

export const EXCERPT_LINES = 20
export const EXCERPT_CHARS = 2000
const FAILURE_LINE = /^\s*(?:FAIL|[×✗✘])|\b\w*Error\b/

export function failureExcerpt(output: string): string {
  const lines = stripVTControlCharacters(output).split('\n').filter(line => FAILURE_LINE.test(line))
  return lines.slice(0, EXCERPT_LINES).map(line => line.trimEnd()).join('\n').slice(0, EXCERPT_CHARS)
}

function withFailureExcerpt(message: string, result: ShellResult | null): string {
  if (result === null || result.status === 0)
    return message
  const excerpt = failureExcerpt(result.output)
  return excerpt === '' ? message : `${message}\n${excerpt}`
}

export interface WitnessTreePorts {
  git: GitAsync
  baseShaOf: (pr: number) => string
}

const REAL_TREE_PORTS: WitnessTreePorts = {
  git: gitInAsync,
  baseShaOf: pr => stdoutOrThrow(execGh)(['api', `repos/{owner}/{repo}/pulls/${pr}`, '--jq', '.base.sha']).trim(),
}

export function gitWitnessTrees(repo: string, ports: WitnessTreePorts = REAL_TREE_PORTS): WitnessTrees {
  const turns = new SetupTurns()
  return {
    baseOf: async (pr) => {
      await turns.take(() => ports.git(repo, ['fetch', '-q', 'origin', 'main', `pull/${pr}/head`]))
      const base = ports.baseShaOf(pr)
      if (!isFullSha(base))
        throw new Error(`GitHub named no base sha for #${pr}`)
      return base
    },
    withTree: (base, run) => withWorktreeAsync(repo, base, run, turns, ports.git),
  }
}

const SESSION_STARTS = [CARD_STARTED, CARD_CONTINUED]
const SESSION_ENDS = [CARD_STOPPED, CARD_SESSION_ENDED]

function aLiveSession(cards: WitnessCards, cardId: number): boolean {
  const started = cards.latestEvent({ card: cardId, types: SESSION_STARTS })
  return started !== null && cards.latestEvent({ card: cardId, types: SESSION_ENDS, since: started.id }) === null
}

function anOpenPrOfItsOwn(cards: WitnessCards, cardId: number): boolean {
  return cards.pullRequestsOf(cardId).some(pr => pr.state === 'open')
}

const TURNS = [CARD_ADMITTED, ...SESSION_STARTS, ...SESSION_ENDS]

function everStarted(cards: WitnessCards, cardId: number): boolean {
  return cards.latestEvent({ card: cardId, types: SESSION_STARTS }) !== null
}

function anOpenTurn(cards: WitnessCards, cardId: number): boolean {
  const turn = cards.latestEvent({ card: cardId, types: TURNS })
  if (turn?.type === CARD_STOPPED)
    return true
  return turn?.type === CARD_ADMITTED && everStarted(cards, cardId)
}

function closableOnMain(cards: WitnessCards, cardId: number): boolean {
  return !aLiveSession(cards, cardId) && !anOpenPrOfItsOwn(cards, cardId) && !anOpenTurn(cards, cardId)
}

export class WitnessExecutor {
  private readonly serveTurns = new SetupTurns()

  constructor(private readonly parts: WitnessParts) {}

  private get cards(): WitnessCards {
    return this.parts.cards
  }

  private get tasks(): WitnessTasks {
    return this.parts.tasks
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  async run(lease: Lease): Promise<WitnessOutcome> {
    try {
      this.tasks.assertHeld(lease)
      const subject = this.cards.subjectOf(lease.cardId)
      if (subject !== null && lease.pr === null && lease.head !== null && isFullSha(lease.head))
        return await this.onMain(lease, subject, lease.head)
      if (subject === null || lease.pr === null || lease.head === null) {
        this.tasks.complete(this.ts(), lease, [])
        return { kind: 'skipped', taskKey: lease.taskKey, why: `card #${lease.cardId} declares no witness with a command, or the task names no pull request head` }
      }
      let base: string
      try {
        const current = await this.parts.trees.baseOf(lease.pr, lease.head)
        base = this.tasks.baseOfKey(lease.taskKey) ?? current
      }
      catch (error) {
        return this.unrun(lease, `the base of ${lease.head} could not be read: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
      }
      let judgement: BaseJudgement
      try {
        judgement = await this.judgedOnBase(lease, subject, base, lease.head)
      }
      catch (error) {
        return this.notJudged(lease, subject, base, error)
      }
      if (judgement.kind === 'unfit')
        return this.unfitOutcome(lease, subject, base, judgement)
      const verdict = judgement.kind === 'green' ? GREEN : RED
      const detail = judgement.kind === 'red' ? judgement.detail : `every card witness red on the base ${base} and green on ${lease.head}`
      this.tasks.complete(this.ts(), lease, [this.recorded(lease, subject, base, verdict, detail)])
      return { kind: 'recorded', taskKey: lease.taskKey, verdict, base, detail }
    }
    catch (error) {
      if (this.tasks.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private async onMain(lease: Lease, subject: WitnessSubject, main: string): Promise<WitnessOutcome> {
    let red: string | null
    try {
      red = await this.redOnMain(lease, subject, main)
    }
    catch (error) {
      return this.notJudged(lease, subject, main, error)
    }
    const verdict = red === null ? GREEN : RED
    const detail = red ?? `every card witness green on main at ${main}`
    const closing = red === null && closableOnMain(this.cards, lease.cardId) ? [this.closedOnMain(lease, main)] : []
    this.tasks.complete(this.ts(), lease, [this.recorded(lease, subject, main, verdict, detail), ...closing])
    return { kind: 'recorded', taskKey: lease.taskKey, verdict, base: main, detail }
  }

  private async redOnMain(lease: Lease, subject: WitnessSubject, main: string): Promise<string | null> {
    const last: { result: ShellResult | null } = { result: null }
    const shell = this.budgeted(this.parts.clock().getTime() + this.tasks.budgetMs, last, main, lease)
    return this.parts.trees.withTree(main, async (tree) => {
      if (existsSync(path.join(tree, LOCKFILE)) && (await shell(INSTALL, tree)).status !== 0)
        return withFailureExcerpt(`${INSTALL} failed on main at ${main}`, last.result)
      for (const [at, witness] of [...subject.acceptance, ...subject.invariants].entries()) {
        this.phaseStarted(lease, ON_HEAD, witnessIdOf(witness, at))
        if ((await shell(witness.command, tree)).status !== 0)
          return withFailureExcerpt(`on main: "${witness.criterion}" exits ${last.result?.status ?? 'without a status'} at ${main}`, last.result)
      }
      return null
    })
  }

  private closedOnMain(lease: Lease, main: string): BusEventDraft {
    const closedBefore = this.cards.latestEvent({ card: lease.cardId, types: [CARD_CLOSED] }) !== null
    return { ts: this.ts(), type: CARD_CLOSED, actor: lease.actor, cardId: lease.cardId, pr: null, head: main, dedupeKey: `${CARD_CLOSED}:${closedBefore ? lease.taskKey : lease.cardId}`, payload: { verification: VERIFIED_BY_RUNNING_WITNESSES, witnessedOnMain: main }, legacy: false }
  }

  private unrun(lease: Lease, detail: string): WitnessOutcome {
    const next = this.tasks.fail(this.ts(), lease, { reason: WITNESS_UNRUN, withdraw: false })
    return { kind: 'denied', taskKey: lease.taskKey, denial: { kind: 'technical', reason: WITNESS_UNRUN, detail }, next }
  }

  private refusedForNoServe(lease: Lease, detail: string): WitnessOutcome {
    const denied: BusEventDraft = { ts: this.ts(), type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'witness', reason: WITNESS_NO_SERVE, detail }, legacy: false }
    this.tasks.complete(this.ts(), lease, [denied])
    return { kind: 'skipped', taskKey: lease.taskKey, why: detail }
  }

  private couldNotCheck(lease: Lease, subject: WitnessSubject, base: string, detail: string): WitnessOutcome {
    this.tasks.complete(this.ts(), lease, [this.recorded(lease, subject, base, UNCHECKED, detail)])
    return { kind: 'recorded', taskKey: lease.taskKey, verdict: UNCHECKED, base, detail }
  }

  private notJudged(lease: Lease, subject: WitnessSubject, base: string, error: unknown): WitnessOutcome {
    if (error instanceof WitnessCouldNotCheck)
      return this.couldNotCheck(lease, subject, base, error.message)
    if (error instanceof NoServeDeclared)
      return this.refusedForNoServe(lease, error.message)
    if (error instanceof WitnessNotRun)
      return this.unrun(lease, error.message)
    throw error
  }

  private childStarted(lease: Lease, pid: number, tree: string): boolean {
    try {
      const identity = this.parts.identity?.(pid) ?? null
      return identity !== null && this.tasks.recordChildStarted(this.ts(), lease.actor, { mode: 'child', ...this.tasks.instanceOf(this.parts.env), ...identity, kind: WITNESS_KIND, taskKey: lease.taskKey, tree })
    }
    catch (error) {
      this.parts.log(`${lease.taskKey}: the start of witness child ${pid} was not recorded: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  private phaseStarted(lease: Lease, side: string, witness: string): void {
    try {
      this.tasks.appendEvent({ ts: this.ts(), type: WITNESS_PHASE, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${WITNESS_PHASE}:${lease.taskKey}:${lease.leaseGen}:${side}:${witness}`, payload: { phase: side, witness, task_key: lease.taskKey }, legacy: false })
    }
    catch (error) {
      this.parts.log(`${lease.taskKey}: the ${side} step of ${witness} was not recorded: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private childEnded(lease: Lease, pid: number, result: TimedShellResult): void {
    try {
      this.tasks.recordChildEnded(this.ts(), lease.actor, { instance: this.tasks.instanceOf(this.parts.env).instance, pid, taskKey: lease.taskKey, exit: result.status, signal: result.signal ?? null })
    }
    catch (error) {
      this.parts.log(`${lease.taskKey}: the end of witness child ${pid} was not recorded: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private launcherKilledAgain(lease: Lease, launcher: KilledLauncher, status: number | null): void {
    const ask = launcherWait(launcher, status, lease.cardId, 'passing')
    if (ask === null)
      return
    try {
      this.tasks.openOwnerWait(this.cards.closedWaitIds(), this.ts(), lease.actor, { ...ask, lift: ask.lift })
    }
    catch (error) {
      this.parts.log(`${lease.taskKey}: the owner wait for the launcher ${launcher.file} was not opened: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private budgeted(deadline: number, last: { result: ShellResult | null }, head: string, lease: Lease): (command: string, cwd: string) => Promise<ShellResult> {
    const leftOf = (command: string): number => {
      const left = deadline - this.parts.clock().getTime()
      if (left <= 0)
        throw new WitnessTimedOut(command, this.tasks.budgetMs)
      return left
    }
    const killed = (result: TimedShellResult): boolean => killedByTheHost(result.status, result.signal ?? null)
    const runOnce = async (command: string, cwd: string): Promise<TimedShellResult> => {
      let recorded: number | null = null
      const result = await this.parts.shell(command, cwd, leftOf(command), (pid) => {
        recorded = this.childStarted(lease, pid, cwd) ? pid : null
      })
      if (recorded !== null)
        this.childEnded(lease, recorded, result)
      if (result.timedOut)
        throw new WitnessTimedOut(command, this.tasks.budgetMs)
      return result
    }
    const run = async (command: string, cwd: string): Promise<ShellResult> => {
      const first = await runOnce(command, cwd)
      const launcher = repairedLauncher(command, cwd, first.status)
      const result = killed(first) ? await runOnce(command, cwd) : first
      if (launcher !== null)
        this.launcherKilledAgain(lease, launcher, result.status)
      if (killed(result))
        throw new WitnessKilledByTheHost(command, result)
      last.result = result
      return result
    }
    return async (command, cwd) => {
      if (!BROWSER_COMMAND.test(command))
        return run(command, cwd)
      const serve = serveRecordAt(cwd, head)
      if (!needsServer(command, serve))
        return run(command, cwd)
      if (serve === null)
        throw new NoServeDeclared(command, head)
      return this.serveTurns.take(() => this.servedRun(command, cwd, serve, leftOf, run))
    }
  }

  private async servedRun(command: string, cwd: string, serve: ServeRecord, leftOf: (command: string) => number, run: (command: string, cwd: string) => Promise<ShellResult>): Promise<ShellResult> {
    const patienceMs = Math.min(serve.readyTimeoutMs, leftOf(command))
    if (await answers(serve.url))
      throw new ServeAddressTaken(serve.url)
    const server = startServer(serve.command, cwd, this.parts.programs ?? processPrograms)
    try {
      const notReady = await notAnswering(server, serve, patienceMs, this.parts.clock)
      if (notReady === null)
        return await run(command, cwd)
      throw new WitnessCouldNotCheck(`${notReady}, so "${command}" did not run`)
    }
    finally {
      await stopServer(server)
    }
  }

  private async judgedOnBase(lease: Lease, subject: WitnessSubject, base: string, head: string): Promise<BaseJudgement> {
    const deadline = this.parts.clock().getTime() + this.tasks.budgetMs
    const last: { result: ShellResult | null } = { result: null }
    const scope = cardScopeOf(this.cards, subject)
    return this.parts.trees.withTree(base, async (tree) => {
      const changed = changedOnHead(tree, base, head)
      const witnesses = [...subject.acceptance, ...subject.invariants]
      const outside = witnesses.flatMap(witness => namedOutsideTheCard(tree, witness, scope, changed).map(file => ({ witness, file })))
      if (outside.length > 0)
        return unfitJudgement(outside.map(({ witness, file }) => `witness "${witness.criterion}" names ${file}, absent on the base ${base} and outside the card's touches, creates and diff: a file another card writes`), outside.map(({ witness }) => witness), witnesses, changed)
      const budgeted = this.budgeted(deadline, last, head, lease)
      const onBase: BaseRun[] = []
      const onHead: BaseRun[] = []
      const ids = witnessIdsByCommand(witnesses)
      let phase = ''
      const shell = async (command: string, cwd: string): Promise<ShellResult> => {
        const side = SIDE_OF_STEP[phase]
        const witness = ids.get(command)
        if (side !== undefined && witness !== undefined)
          this.phaseStarted(lease, side, witness)
        const result = await budgeted(command, cwd)
        if (phase === BASE_PHASE)
          onBase.push({ command, output: result.output })
        if (phase === HEAD_STEP)
          onHead.push({ command, output: result.output })
        return result
      }
      let red: string | null = null
      try {
        await runOnTreeAsync(
          { tree, base, shell, phase: (name) => {
            phase = name
          }, log: this.parts.log, refuse: (step, problem) => {
            if (problem !== null)
              throw new WitnessRed(step, problem)
          } },
          { acceptance: subject.acceptance, invariants: subject.invariants, harnessCommand: null, sketchSha: head, changed: [], witnessesDir: tree, creates: subject.creates },
        )
      }
      catch (error) {
        if (!(error instanceof WitnessRed))
          throw error
        red = withFailureExcerpt(error.message, last.result)
      }
      const empty = witnessesFindingNoTest(witnesses, onBase)
      if (empty.length > 0)
        return unfitJudgement(empty.map(witness => `witness "${witness.criterion}" ran no test on the base ${base}: a witness that finds zero tests cannot fail`), empty, witnesses, changed)
      const notYetOnHead = red === null ? witnessesFindingNoTest(witnesses, onHead) : []
      if (notYetOnHead.length > 0)
        throw new WitnessCouldNotCheck(notYetOnHead.map(witness => `witness "${witness.criterion}" selects no test on ${head}: the head does not carry the test the card creates yet, so it is not green`).join('; '))
      return red === null ? { kind: 'green' } : { kind: 'red', detail: red }
    })
  }

  private unfitOutcome(lease: Lease, subject: WitnessSubject, base: string, judgement: Extract<BaseJudgement, { kind: 'unfit' }>): WitnessOutcome {
    const head = lease.head!
    const proposal = judgement.replacement === null
      ? 'the card\'s diff holds no test file to propose; amend the witness to a test the card adds, red on main'
      : `replace it with ${judgement.replacement.map(field => `--witness ${field.id}=${JSON.stringify(field)}`).join(' ')}`
    const detail = `${judgement.why.join('; ')}; ${proposal}`
    const stopped: BusEventDraft = { ts: this.ts(), type: CARD_STOPPED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head, dedupeKey: `${CARD_STOPPED}:${WITNESS_UNFIT}:${lease.cardId}:${head}:${base}:${subject.cardBody}`, payload: { reason: QUESTION_AGENT, code: WITNESS_UNFIT, detail, paths: judgement.files }, legacy: false }
    this.tasks.complete(this.ts(), lease, [this.recorded(lease, subject, base, UNFIT, detail), stopped])
    return { kind: 'recorded', taskKey: lease.taskKey, verdict: UNFIT, base, detail, replacement: judgement.replacement }
  }

  private recorded(lease: Lease, subject: WitnessSubject, base: string, verdict: NodeVerdict, detail: string): BusEventDraft {
    return { ts: this.ts(), type: WITNESS_RECORDED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${WITNESS_RECORDED}:${lease.cardId}:${lease.head}:${base}:${subject.cardBody}`, payload: { head: lease.head, base, cardBody: subject.cardBody, verdict, detail }, legacy: false }
  }
}
