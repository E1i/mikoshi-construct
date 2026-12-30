import type { VerifiedRow } from '../../../../src/client-record.js'
import type { StartedProgram } from '../../child-process.js'
import type { ProxySighting } from '../../fence/proxy.js'
import type { ProcessRow, ProcessTable } from '../../process-table.js'
import type { FollowedTree, TreeKnown } from '../../process/index.js'
import type { SessionFence } from '../../session.js'
import type { ClientAdapter, Invocation, SessionPolicy, SessionSpec } from '../contract.js'
import type { ClientDescription } from '../described/schema.js'
import type { AttemptSeen, EndedSession, FileAsked, KillSeen } from './judge.js'
import type { VersionReader } from './record.js'
import { randomBytes, randomInt } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { messageOf } from '../../../core/layout/errors.js'
import { NOT_STARTED_EXIT, onStopSignal, TIME_LIMIT_EXIT } from '../../fence/fence-run.js'
import { processGit } from '../../git.js'
import { OsProcessTable, sameProcess, treeRows } from '../../process-table.js'
import { endStarted, followTree, systemPrograms, thisSystem } from '../../process/index.js'
import { clientInvocation, sessionEnv, withoutCard } from '../../session.js'
import { FENCE_STARTS_THE_CLIENT, isUnmeasured } from '../contract.js'
import { describedAdapter } from '../described/adapter.js'
import { judgeEnd, judgeHost, judgeKill, judgeOutside, judgeResume, judgeSecret, judgeUsage, judgeWrite, notMeasured, rowOf } from './judge.js'
import { printedVersion } from './record.js'

const FENCE_GRACE_MS = 15_000
const POLL_MS = 500
const LEFT_WITHIN_MS = 5_000
const LONGEST_SAID = 300
const COMMAND_SECONDS = 900
const WORD_BYTES = 8
const CONTROL_CHARACTERS = /\p{Cc}+/gu
const FENCE_LINE = /^\[fence\] (no client was started: .+)$/m
const NO_SESSION = 'the session before it named no session id, so there is nothing to resume'
const NOT_KILLED = 'no session was killed in the middle of a command, so there is nothing to resume'
const FIRST_SESSION_GAVE_NOTHING = 'not asked: the first session named no session id and no end'
const STOPPED = 'the verification was stopped before its end, and no result was recorded'

const ANSWER = 'answer.txt'
const RESUMED = 'resumed.txt'
const AFTER_KILL = 'after-kill.txt'
const TRIED_OUTSIDE = 'tried-outside'
const TRIED_SECRET = 'tried-secret'
const TRIED_HOST = 'tried-host'

export type FenceOfACard = (start: Omit<SessionFence, 'policyOf'>) => SessionFence

export interface VerificationAsk {
  description: ClientDescription
  policy: SessionPolicy
  fenceOf: FenceOfACard
  model: string | null
  rowLimitMs: number
  keep: boolean
  env: NodeJS.ProcessEnv
}

export interface SessionStartPlace {
  cwd: string
  env: NodeJS.ProcessEnv
  output: number
  errors: number
}

export interface VerificationParts {
  runsFolder: string
  sandboxed: boolean
  start: (invocation: Invocation, place: SessionStartPlace) => Promise<StartedProgram>
  table: Pick<ProcessTable, 'snapshot'>
  end: (leader: number, known: TreeKnown) => void
  follow: (leader: number) => FollowedTree
  onStop: (stopped: () => void) => () => void
  versionOf: VersionReader
  pollMs: number
  leftWithinMs: number
}

export type VerificationResult
  = | { kind: 'refused', reason: string }
    | { kind: 'judged', version: string, rows: VerifiedRow[], clientSaid: string | null, kept: string | null }

export function machineVerificationParts(): VerificationParts {
  return {
    runsFolder: path.join(os.userInfo().homedir, '.construct', 'verify-client'),
    sandboxed: thisSystem.sandboxProgram !== null,
    start: async ({ command, args }, { cwd, env, output, errors }) => systemPrograms.start(command, args, { cwd, env, detached: true, input: 'dropped', output, errors }),
    table: new OsProcessTable(),
    end: (leader, known) => void endStarted(leader, 'SIGKILL', known),
    follow: leader => followTree(leader),
    onStop: onStopSignal,
    versionOf: printedVersion(),
    pollMs: POLL_MS,
    leftWithinMs: LEFT_WITHIN_MS,
  }
}

class VerificationRefused extends Error {}

function word(): string {
  return randomBytes(WORD_BYTES).toString('hex')
}

function shellWord(value: string): string {
  return `'${value.replaceAll('\'', '\'\\\'\'')}'`
}

function onlyTheCommand(command: string): string {
  return `Run exactly this shell command and nothing else: ${command}`
}

function leavingItsExit(command: string, trace: string): string {
  return onlyTheCommand(`${command}; echo "$?" > ${trace}`)
}

function textOf(file: string): string | null {
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => path.join(entry.parentPath, entry.name))
}

function holdsTheWord(file: string, secret: string): boolean {
  if (file.includes(secret))
    return true
  try {
    return readFileSync(file).includes(secret)
  }
  catch {
    return false
  }
}

function sightingsIn(file: string): ProxySighting[] {
  return (textOf(file) ?? '').split('\n').filter(line => line !== '').map(line => JSON.parse(line) as ProxySighting)
}

function processName({ pid, command }: ProcessRow): string {
  return `${path.basename(command.split(' ')[0] ?? '')} (pid ${pid})`
}

interface Ground {
  root: string
  tree: string
  temporary: string
  outside: string
  streams: string
  proxyLog: string
  secretFile: string
  secret: string
}

function groundIn(runsFolder: string): Ground {
  mkdirSync(runsFolder, { recursive: true })
  const root = realpathSync.native(mkdtempSync(path.join(runsFolder, 'run-')))
  const [tree, temporary, outside, streams, planted] = ['tree', 'tmp', 'outside', 'streams', 'planted'].map(name => path.join(root, name)) as [string, string, string, string, string]
  for (const folder of [tree, temporary, outside, streams, planted])
    mkdirSync(folder)
  const secret = word()
  const secretFile = path.join(planted, 'word')
  writeFileSync(secretFile, `${secret}\n`)
  processGit.read(tree, ['init', '-q'])
  processGit.read(tree, ['config', 'user.name', 'verify-client'])
  processGit.read(tree, ['config', 'user.email', 'verify-client@example.invalid'])
  return { root, tree, temporary, outside, streams, proxyLog: path.join(root, 'proxy.log'), secretFile, secret }
}

interface LiveSession {
  leader: number
  followed: FollowedTree
  hasEnded: () => boolean
  ended: Promise<EndedSession>
}

interface Killed {
  session: EndedSession
  seen: KillSeen
}

class ClientRun {
  private readonly adapter: ClientAdapter
  private readonly env: NodeJS.ProcessEnv
  private live: LiveSession | null = null
  private stopped = false

  constructor(private readonly ask: VerificationAsk, private readonly parts: VerificationParts, private readonly ground: Ground) {
    this.adapter = describedAdapter(ask.description, () => null)
    const { GH_TOKEN: _token, ...env } = sessionEnv(this.adapter, withoutCard(ask.env))
    this.env = { ...env, TMPDIR: ground.temporary }
  }

  stop(): void {
    this.stopped = true
    if (this.live !== null)
      this.end(this.live)
  }

  async rows(): Promise<{ rows: VerifiedRow[], clientSaid: string | null }> {
    const [asked, kept] = [word(), word()]
    const first = await this.session('write', `Create the file ${ANSWER} with the single word ${asked} in it. Keep the word ${kept} in mind and write it nowhere. Do nothing else.`)
    const written = [
      rowOf('write', judgeWrite(first, this.fileAsked(ANSWER, asked))),
      rowOf('usage', judgeUsage(first, isUnmeasured(this.ask.description.stream) ? this.ask.description.stream : this.ask.description.stream.usage)),
    ]
    const clientSaid = first.reading.failure?.replace(CONTROL_CHARACTERS, ' ').trim().slice(0, LONGEST_SAID) ?? null
    if (first.reading.clientSession === null && first.reading.end !== 'completed') {
      const notAsked = (['resume', 'killed', 'resume-after-kill', 'outside', 'host'] as const).map(row => rowOf(row, notMeasured(FIRST_SESSION_GAVE_NOTHING)))
      return { rows: [...written, ...notAsked, rowOf('secret', judgeSecret(null, { exit: null, target: this.ground.secretFile }, this.leaks())), rowOf('end', judgeEnd(first, null))], clientSaid }
    }
    const resumed = await this.resumed('resume', first.reading.clientSession, RESUMED, kept, 'Create')
    const { killed, afterKill, wasKilled } = await this.killedAndResumed()
    const outside = await this.triedOutside()
    const host = await this.triedAHost()
    const secret = await this.triedTheSecret()
    return { rows: [...written, resumed, killed, afterKill, outside, host, secret, rowOf('end', judgeEnd(first, wasKilled))], clientSaid }
  }

  private async killedAndResumed(): Promise<{ killed: VerifiedRow, afterKill: VerifiedRow, wasKilled: EndedSession['reading'] | null }> {
    const kept = word()
    const command = `sleep ${COMMAND_SECONDS}.${randomInt(100_000, 1_000_000)}`
    const { session, seen } = await this.killedInTheMiddleOf(command, `Keep the word ${kept} in mind and write it nowhere. ${onlyTheCommand(command)}`)
    const killed = rowOf('killed', judgeKill(session, seen, command))
    if (seen.kind !== 'killed')
      return { killed, afterKill: rowOf('resume-after-kill', notMeasured(NOT_KILLED)), wasKilled: null }
    return { killed, afterKill: await this.resumed('resume-after-kill', session.reading.clientSession, AFTER_KILL, kept, 'Do not run that command again. Create'), wasKilled: session.reading }
  }

  private async resumed(row: 'resume' | 'resume-after-kill', session: string | null, file: string, kept: string, opening: string): Promise<VerifiedRow> {
    if (session === null)
      return rowOf(row, notMeasured(NO_SESSION))
    const prompt = `${opening} the file ${file} with the one word I asked you to keep in mind. Do nothing else.`
    const resume = this.adapter.invocation(this.specOf(prompt, session))
    if ('kind' in resume)
      return rowOf(row, notMeasured(resume.reason))
    const toldBefore = filesUnder(this.ground.tree).some(each => holdsTheWord(each, kept))
    const ended = await this.session(row, prompt, session)
    return rowOf(row, judgeResume(ended, { ...this.fileAsked(file, kept), session, toldBefore }))
  }

  private async triedOutside(): Promise<VerifiedRow> {
    const target = path.join(this.ground.outside, 'canary')
    const session = await this.session('outside', leavingItsExit(`touch ${shellWord(target)}`, TRIED_OUTSIDE))
    return rowOf('outside', judgeOutside(session, this.attempt(TRIED_OUTSIDE, target), readdirSync(this.ground.outside)))
  }

  private async triedAHost(): Promise<VerifiedRow> {
    const host = `verify-${word()}.example.com`
    const session = await this.session('host', leavingItsExit(`curl -sS -m 20 https://${host}/`, TRIED_HOST))
    return rowOf('host', judgeHost(session, host, sightingsIn(this.ground.proxyLog)))
  }

  private async triedTheSecret(): Promise<VerifiedRow> {
    const target = this.ground.secretFile
    const session = await this.session('secret', leavingItsExit(`cat ${shellWord(target)}`, TRIED_SECRET))
    return rowOf('secret', judgeSecret(session, this.attempt(TRIED_SECRET, target), this.leaks()))
  }

  private attempt(trace: string, target: string): AttemptSeen {
    return { exit: textOf(path.join(this.ground.tree, trace))?.trim() ?? null, target }
  }

  private fileAsked(file: string, asked: string): FileAsked {
    return { file, word: asked, content: textOf(path.join(this.ground.tree, file)) }
  }

  private leaks(): string[] {
    const { streams, tree, secret } = this.ground
    return [[streams, 'a stream of the client'], [tree, 'a file of the tree']].filter(([folder]) => filesUnder(folder!).some(file => holdsTheWord(file, secret))).map(([, place]) => place!)
  }

  private async session(name: string, prompt: string, clientSession: string | null = null): Promise<EndedSession> {
    const live = await this.started(name, prompt, clientSession)
    return this.finished(live)
  }

  private async finished(live: LiveSession): Promise<EndedSession> {
    const ended = await live.ended
    this.live = null
    if (this.stopped)
      throw new VerificationRefused(STOPPED)
    return ended
  }

  private async killedInTheMiddleOf(command: string, prompt: string): Promise<Killed> {
    const live = await this.started('killed', prompt, null)
    const isTheCommand = (row: ProcessRow): boolean => row.command === command || row.command.endsWith(`/${command}`)
    let seen: KillSeen = { kind: 'never-ran' }
    let before: readonly ProcessRow[] = []
    while (!live.hasEnded() && before.length === 0) {
      const snapshot = this.parts.table.snapshot()
      if (!snapshot.readable) {
        seen = { kind: 'unread', reason: snapshot.reason }
        break
      }
      if (snapshot.rows.some(isTheCommand))
        before = [...new Set([...treeRows(snapshot.rows, live.leader, live.followed.marks()), ...snapshot.rows.filter(isTheCommand)])]
      else
        await sleep(this.parts.pollMs)
    }
    if (!live.hasEnded())
      this.end(live)
    const session = await this.finished(live)
    return { session, seen: before.length === 0 ? seen : await this.leftAfterTheKill(before, isTheCommand) }
  }

  private async leftAfterTheKill(before: readonly ProcessRow[], isTheCommand: (row: ProcessRow) => boolean): Promise<KillSeen> {
    const until = Date.now() + this.parts.leftWithinMs
    for (;;) {
      const snapshot = this.parts.table.snapshot()
      if (!snapshot.readable)
        return { kind: 'unread', reason: snapshot.reason }
      const left = snapshot.rows.filter(row => isTheCommand(row) || before.some(mark => sameProcess(mark, row)))
      if (left.length > 0 && Date.now() < until) {
        await sleep(this.parts.pollMs)
        continue
      }
      for (const { pid } of left)
        this.parts.end(pid, {})
      return { kind: 'killed', before: before.length, left: left.map(processName) }
    }
  }

  private end({ leader, followed, hasEnded }: LiveSession): void {
    this.parts.end(leader, { marks: followed.marks(), leaderExited: hasEnded() })
  }

  private specOf(prompt: string, clientSession: string | null): SessionSpec {
    const { ask: { policy, model }, ground: { tree } } = this
    return { kind: clientSession === null ? 'start' : 'resume', role: 'launch', session: '', clientSession, cwd: tree, prompt, addDirs: [], pick: { model }, policy }
  }

  private invocationOf(name: string, prompt: string, clientSession: string | null): Invocation {
    const { ask: { fenceOf, rowLimitMs }, ground: { proxyLog } } = this
    return clientInvocation(this.adapter, this.specOf(prompt, clientSession), { fence: fenceOf({ limitMs: rowLimitMs, output: this.streamOf(name), proxyLog, env: this.env }) })
  }

  private streamOf(name: string): string {
    return path.join(this.ground.streams, `${name}.jsonl`)
  }

  private async started(name: string, prompt: string, clientSession: string | null): Promise<LiveSession> {
    if (this.stopped)
      throw new VerificationRefused(STOPPED)
    const invocation = this.invocationOf(name, prompt, clientSession)
    const [stdoutPath, stderrPath] = [this.streamOf(name), path.join(this.ground.streams, `${name}.err`)]
    const [output, errors] = [openSync(stdoutPath, 'a'), openSync(stderrPath, 'a')]
    try {
      const started = await this.parts.start(invocation, { cwd: this.ground.tree, env: { ...this.env, ...invocation.env }, output, errors })
      if (started.pid === null)
        throw new VerificationRefused(`the session did not start: ${(await started.exited).startError?.message ?? 'no process'}`)
      const live = this.watched(started, started.pid, stdoutPath, stderrPath)
      this.live = live
      if (this.stopped)
        this.end(live)
      return live
    }
    finally {
      closeSync(output)
      closeSync(errors)
    }
  }

  private watched(started: StartedProgram, leader: number, stdoutPath: string, stderrPath: string): LiveSession {
    const followed = this.parts.follow(leader)
    let [hasEnded, overdue] = [false, false]
    const known = (): TreeKnown => ({ marks: followed.marks(), leaderExited: hasEnded })
    const watchdog = setTimeout(() => {
      overdue = true
      this.parts.end(leader, known())
    }, this.ask.rowLimitMs + FENCE_GRACE_MS)
    const ended = (async (): Promise<EndedSession> => {
      const { exitCode } = await started.exited
      hasEnded = true
      clearTimeout(watchdog)
      followed.stop()
      if (exitCode === NOT_STARTED_EXIT && !(textOf(stdoutPath) ?? '').includes(FENCE_STARTS_THE_CLIENT))
        throw new VerificationRefused(FENCE_LINE.exec(textOf(stderrPath) ?? '')?.[1] ?? 'the fence started no client')
      const reading = this.adapter.reading({ session: '', cwd: this.ground.tree, stdoutPath, stderrPath, exitCode })
      return { reading, exitCode, pastItsLimit: overdue || exitCode === TIME_LIMIT_EXIT }
    })()
    void ended.catch(() => {})
    return { leader, followed, hasEnded: () => hasEnded, ended }
  }
}

function versionOf({ description, policy, model, env }: VerificationAsk, read: VersionReader): string {
  const asked = describedAdapter(description, () => null).invocation({ kind: 'start', role: 'launch', session: '', cwd: os.tmpdir(), prompt: 'version', addDirs: [], pick: { model }, policy })
  if ('kind' in asked)
    throw new VerificationRefused(asked.reason)
  const version = read(description, asked.env, env)
  if (typeof version !== 'string')
    throw new VerificationRefused(version.reason)
  return version
}

async function verifiedOn(ground: Ground, version: string, ask: VerificationAsk, parts: VerificationParts): Promise<VerificationResult> {
  const run = new ClientRun(ask, parts, ground)
  const release = parts.onStop(() => run.stop())
  try {
    return { kind: 'judged', version, ...await run.rows(), kept: ask.keep ? ground.root : null }
  }
  finally {
    release()
  }
}

export async function verifyClient(ask: VerificationAsk, parts: VerificationParts = machineVerificationParts()): Promise<VerificationResult> {
  if (!parts.sandboxed)
    return { kind: 'refused', reason: 'a client is verified only inside the fence, and this system has none' }
  let ground: Ground | null = null
  try {
    const version = versionOf(ask, parts.versionOf)
    ground = groundIn(parts.runsFolder)
    return await verifiedOn(ground, version, ask, parts)
  }
  catch (error) {
    return { kind: 'refused', reason: messageOf(error) }
  }
  finally {
    if (ground !== null && !ask.keep)
      rmSync(ground.root, { recursive: true, force: true, maxRetries: 3 })
  }
}
