import type { ShiftTask } from '../../../src/card/task-file.js'
import type { ClientAdapter, Measured, SessionJournal, SessionSpec, SessionStamp } from '../../ports/client/contract.js'
import type { ProcessTable } from '../../ports/process-table.js'
import type { Programs } from '../../ports/process/index.js'
import type { FreshTree, UnfinishedMerge } from '../../ports/worktree.js'
import type { CardStart, CardStarter, ChildExit, HeldTree, ProcessIdentity, QueuedCard, StartedCard } from './launch-executor.js'
import type { NextCardDecision } from './overlap.js'
import type { PromptPlaces } from './prompt.js'
import type { TreeFile } from './session-journal.js'
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, writeFileSync, writeSync } from 'node:fs'
import path from 'node:path'
import { parseParkingFile } from '../../../src/card/parking.js'
import { readShiftGate } from '../../../src/manifest.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { messageOf } from '../../core/layout/errors.js'
import { exitCodePath, treeReportPath } from '../../core/session/places.js'
import { pickedStartOf, policyOf, roleStampOf } from '../../policy/role-contract.js'
import { isUnmeasured, measuredOr, unmeasuredNote } from '../../ports/client/contract.js'
import { cardLineIn } from '../../ports/eddies-config.js'
import { processGit } from '../../ports/git.js'
import { spawnedIdentity } from '../../ports/process-table.js'
import { endTarget, everythingOf, systemPrograms, thisSystem, unlessRefused } from '../../ports/process/index.js'
import { startContextOver, startOverLineDetail } from '../../ports/prompt-size.js'
import { factoryText } from '../../ports/repository-text.js'
import { clientInvocation, FENCE_STOP_SIGNAL, withAccountToken } from '../../ports/session.js'
import { killedLauncherPath, restoreReport, shellRepeatedAfterAKill, shellWord } from '../../ports/tree-publish.js'
import { freshenCardTree, gitIn, unfinishedMergeOfMain } from '../../ports/worktree.js'
import { HELD_TREE_CHANGED, technical } from './launch-executor.js'
import { continuationBody } from './prompt.js'
import { ownerPatchLine, recordedClosureIn, SANDBOX_UNMET, sessionSandbox } from './sandbox-contract.js'
import { journalDoubt, launchLogPath, sessionStartLine, threadInTheLaunchLog } from './session-journal.js'

export interface DetachedSpawn {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  input: string
  log: string
  session?: string
  ended?: ChildExit
}

type SessionFence = NonNullable<Parameters<typeof clientInvocation>[2]>['fence']

export interface StarterPorts {
  client: ClientAdapter
  fence?: SessionFence
  read: (cardId: number) => string | null
  cut: (task: ShiftTask) => string
  base: (worktree: string) => string
  spawnDetached: (spawn: DetachedSpawn) => number
  pgidOf: (pid: number) => number
  identityOf: (pid: number) => ProcessIdentity | null
  kill: (target: number, signal?: NodeJS.Signals) => void
  uuid: () => string
  envOf: (cardId: number, stamp?: SessionStamp) => NodeJS.ProcessEnv
  prompt: (task: ShiftTask, places: PromptPlaces) => string
  changedPaths: (worktree: string) => string[]
  readReport: (file: string) => string | null
  cardSessions: (cardId: number) => string[]
  readTranscript: (worktree: string, session: string) => string | null
  treeFile: (file: string) => TreeFile | null
  freshen?: (worktree: string) => FreshTree
  unfinishedMerge?: (worktree: string) => UnfinishedMerge | null
  carry?: (session: string, from: string, to: string) => boolean
  admissionOf?: (cardId: number) => Record<string, unknown> | null
}

export interface StarterPlaces {
  launchDir: string
  claude?: string
  treePr: string
}

export { pathsClosedToSessions } from './sandbox-contract.js'
export { shellWord }

export interface ChainedClient {
  command: string
  positional: string[]
  env: NodeJS.ProcessEnv
  input: string
}

const LAUNCH_POSITIONAL_WORDS = 4
const NO_INPUT = '</dev/null'

export function confinementIn(client: ClientAdapter, role: 'launch' | 'ladder'): ReturnType<ClientAdapter['confinement']> {
  return client.confinement(policyOf(role))
}

export function chainedClient(client: ClientAdapter, spec: SessionSpec, positionalWords: number, binary?: string, fence?: SessionFence): ChainedClient {
  const invocation = clientInvocation(client, spec, { fence, binary })
  const split = Math.max(0, invocation.args.length - positionalWords)
  const program = invocation.command === binary ? binary : shellWord(invocation.command)
  const input = client.confinement(spec.policy) === 'fence' && invocation.stdin === null ? [NO_INPUT] : []
  return { command: [program, ...invocation.args.slice(0, split).map(shellWord), ...input].join(' '), positional: invocation.args.slice(split), env: invocation.env, input: invocation.stdin ?? '' }
}

export function launchArgv(session: { command: string, treePr: string, cardId: number, worktree: string, report: string, exit: string }, positional: readonly string[]): string[] {
  const treePr = `${session.treePr} ${session.cardId} ${shellWord(session.worktree)} ${shellWord(session.report)}`
  return ['-c', `env -u ${BUS_DB_VARIABLE} ${session.command} "$@"; code=$?; printf '%s\\n' "$code" > ${shellWord(session.exit)}; [ "$code" -eq 0 ] || exit "$code"; ${shellRepeatedAfterAKill(session.treePr, session.worktree, treePr, killedLauncherPath(path.dirname(session.exit), session.cardId))}`, 'shift', ...positional]
}

export function launchEnv(session: NodeJS.ProcessEnv, launching: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const bus = launching[BUS_DB_VARIABLE]
  const onBus = bus === undefined || bus === '' ? session : { ...session, [BUS_DB_VARIABLE]: bus }
  return withAccountToken(onBus, launching)
}

export function staleTreeLine(why: string): string {
  return `The bus did not bring this card tree to a fresh origin/main before the session: ${why}. Merge origin/main into the branch before the checks if the change needs what main holds.`
}

export function unfinishedMergeLine(worktree: string, conflicted: readonly string[]): string {
  const resolve = conflicted.length === 0
    ? 'no file is left in conflict, so check what it holds'
    : `resolve every conflict in ${conflicted.join(', ')} keeping what the card asks for`
  return `The bus started merging origin/main into the branch and that merge stands in progress in ${worktree}: ${resolve}, stage each file of it with git -C ${worktree} add, and conclude the merge with git -C ${worktree} commit --no-edit; start no new merge and abort nothing.`
}

export function unreadableCard(cardId: number): string {
  return `the bus holds no card body of card #${cardId}`
}

const TREE_REPORT = treeReportPath('')

function handedFilesDir(launchDir: string, cardId: number): string {
  return path.join(launchDir, `handed-${cardId}`)
}

export function handFile(launchDir: string, cardId: number, file: string, text: string): void {
  const handed = path.join(handedFilesDir(launchDir, cardId), file)
  mkdirSync(path.dirname(handed), { recursive: true })
  writeFileSync(handed, text)
}

const PATH_DELIMITERS = /[\s`'"(),;<>[\]{}]+/

export function pathTokens(text: string): Set<string> {
  return new Set(text.split(PATH_DELIMITERS).map(token => token.replace(/[.:]+$/, '')).filter(token => token !== ''))
}

export interface SessionContinuer {
  continueFrom: (card: QueuedCard, from: StartedCard, ended?: ChildExit) => CardStart
  identify?: (pid: number) => ProcessIdentity | null
}

interface SessionTree {
  worktree: string
  base: string
  body: (task: ShiftTask, places: PromptPlaces) => string
  resume?: string
}

interface HeldJournal {
  session: string
  journal: SessionJournal
}

export class ShiftCardStarter implements CardStarter, SessionContinuer {
  constructor(private readonly places: StarterPlaces, private readonly ports: StarterPorts, private readonly launching: NodeJS.ProcessEnv) {}

  start(card: QueuedCard, ended?: ChildExit): CardStart {
    if (card.continueIn !== undefined)
      return this.relaunchIn(card, card.continueIn, ended)
    return this.session(card, (task) => {
      const worktree = this.cutTree(card.cardId, task)
      return { worktree, base: this.ports.base(worktree), body: each => each.body }
    }, ended)
  }

  takeInto(card: QueuedCard, from: StartedCard, ended?: ChildExit): CardStart {
    return this.session(card, (task) => {
      const worktree = this.cutTree(card.cardId, task)
      const carried = this.ports.carry?.(from.session, from.worktree, worktree) ?? false
      return { worktree, base: this.ports.base(worktree), body: each => each.body, ...(carried ? { resume: from.session } : {}) }
    }, ended)
  }

  private cutTree(cardId: number, task: ShiftTask): string {
    const worktree = this.ports.cut(task)
    this.handFiles(cardId, worktree)
    return worktree
  }

  private handedFiles(cardId: number): string[] {
    const handed = handedFilesDir(this.places.launchDir, cardId)
    if (!existsSync(handed))
      return []
    return readdirSync(handed, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.relative(handed, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
  }

  private handFiles(cardId: number, worktree: string): void {
    const handed = handedFilesDir(this.places.launchDir, cardId)
    if (existsSync(handed))
      cpSync(handed, worktree, { recursive: true })
  }

  identify(pid: number): ProcessIdentity | null {
    return this.ports.identityOf(pid)
  }

  continueFrom(card: QueuedCard, from: StartedCard, ended?: ChildExit): CardStart {
    return this.continueIn(card, { worktree: from.worktree, base: from.base }, from.session, ended)
  }

  private relaunchIn(card: QueuedCard, held: HeldTree, ended: ChildExit | undefined): CardStart {
    const refusal = this.unnamedChanges(card.cardId, held.worktree, undefined)
    if (refusal !== null)
      return refusal
    const fresh = (this.ports.freshen ?? (tree => freshenCardTree(gitIn, tree)))(held.worktree)
    switch (fresh.kind) {
      case 'refused':
        return { kind: 'refused', denial: technical('start_failed', fresh.why) }
      case 'fresh':
        return this.sessionIn(card, { worktree: held.worktree, base: fresh.base }, continuationBody, ended)
      case 'kept':
        return this.sessionIn(card, held, this.continuationOn(card.cardId, held.worktree, undefined, staleTreeLine(fresh.why)), ended)
    }
  }

  private continueIn(card: QueuedCard, held: HeldTree, session: string, ended: ChildExit | undefined): CardStart {
    const refusal = this.unnamedChanges(card.cardId, held.worktree, session)
    if (refusal !== null)
      return refusal
    return this.sessionIn(card, held, this.continuationOn(card.cardId, held.worktree, session, null, card.returned), ended)
  }

  private continuationOn(cardId: number, worktree: string, ended: string | undefined, withNoMerge: string | null, returned?: string): SessionTree['body'] {
    return (task, places) => {
      const merge = this.mergeOfARound(worktree, () => this.journalsOf(worktree, this.sessionsOf(cardId, ended)))
      const line = merge === null ? withNoMerge : unfinishedMergeLine(worktree, merge.conflicted)
      return [...(returned === undefined ? [] : [returned]), ...(line === null ? [] : [line]), continuationBody(task, places)].join('\n\n')
    }
  }

  private mergeOfARound(worktree: string, journalsOfTheCard: () => HeldJournal[] | string): UnfinishedMerge | null {
    const merge = (this.ports.unfinishedMerge ?? unfinishedMergeOfMain)(worktree)
    if (merge === null)
      return null
    const journals = journalsOfTheCard()
    return typeof journals !== 'string' && journals.some(({ journal }) => journal.start <= merge.startedAt && merge.startedAt <= journal.end) ? merge : null
  }

  private sessionsOf(cardId: number, ended: string | undefined): string[] {
    return [...new Set([...this.ports.cardSessions(cardId), ...(ended === undefined ? [] : [ended])])]
  }

  private sessionIn(card: QueuedCard, held: HeldTree, body: SessionTree['body'], ended?: ChildExit): CardStart {
    return this.session(card, () => {
      restoreReport(this.reportOf(card.cardId), held.worktree)
      return { worktree: held.worktree, base: held.base ?? this.ports.base(held.worktree), body }
    }, ended)
  }

  private unnamedChanges(cardId: number, worktree: string, ended: string | undefined): CardStart | null {
    try {
      const named = pathTokens(this.ports.readReport(this.reportOf(cardId)) ?? '')
      for (const handed of this.handedFiles(cardId))
        named.add(handed)
      const unnamed = this.ports.changedPaths(worktree).filter(changed => !named.has(changed) && changed !== TREE_REPORT)
      if (unnamed.length === 0)
        return null
      const sessions = this.sessionsOf(cardId, ended)
      const doubts = this.ports.client.capabilities.reports.journal ? this.journalDoubts(worktree, sessions, unnamed) : this.threadDoubts(cardId, unnamed)
      if (doubts.length === 0)
        return null
      const detail = `card #${cardId} is not continued in ${worktree}: neither its report nor the journal of any of its sessions ${sessions.join(', ') || '-'} owns the changed paths ${doubts.map(doubt => `${doubt.path} (${doubt.reason})`).join(', ')}`
      return { kind: 'refused', denial: { ...technical(HELD_TREE_CHANGED, detail), paths: doubts.map(doubt => doubt.path) } }
    }
    catch (error) {
      return { kind: 'refused', denial: technical('start_failed', messageOf(error)) }
    }
  }

  private threadDoubts(cardId: number, unnamed: string[]): { path: string, reason: string }[] {
    if (threadInTheLaunchLog(this.ports.client, this.places.launchDir, cardId) !== null)
      return []
    return unnamed.map(each => ({ path: each, reason: `the client keeps no journal, and the launch log of card #${cardId} names no thread that held the tree` }))
  }

  private journalDoubts(worktree: string, sessions: string[], unnamed: string[]): { path: string, reason: string }[] {
    const all = (reason: string): { path: string, reason: string }[] => unnamed.map(each => ({ path: each, reason }))
    if (sessions.length === 0)
      return all('the bus records no session that held the tree')
    const journals = this.journalsOf(worktree, sessions)
    if (typeof journals === 'string')
      return all(journals)
    const ofTheMerge = new Set(this.mergeOfARound(worktree, () => journals)?.own)
    return unnamed.filter(each => !ofTheMerge.has(each)).flatMap((each) => {
      const file = this.ports.treeFile(path.join(worktree, each))
      const reasons = journals.map(({ session, journal }) => ({ session, reason: journalDoubt(journal, each, file) }))
      if (reasons.some(({ reason }) => reason === null))
        return []
      const reason = reasons.length === 1 ? reasons[0]!.reason! : reasons.map(({ session, reason }) => `session ${session}: ${reason}`).join('; ')
      return [{ path: each, reason }]
    })
  }

  private journalsOf(worktree: string, sessions: readonly string[]): HeldJournal[] | string {
    const journals: HeldJournal[] = []
    for (const session of sessions) {
      const read = this.journalOf(worktree, session)
      if (typeof read === 'string')
        return read
      journals.push({ session, journal: read })
    }
    return journals
  }

  private journalOf(worktree: string, session: string): SessionJournal | string {
    const text = this.ports.readTranscript(worktree, session)
    if (text === null)
      return `the journal of session ${session} cannot be read`
    const journal = this.ports.client.transcripts.journal(text, worktree)
    return isUnmeasured(journal) ? `the journal of session ${session} cannot be read: ${journal.unmeasured}` : journal
  }

  private reportOf(cardId: number): string {
    return path.join(this.places.launchDir, `report-${cardId}.md`)
  }

  private session(card: QueuedCard, treeOf: (task: ShiftTask) => SessionTree, ended?: ChildExit): CardStart {
    const text = this.ports.read(card.cardId)
    if (text === null)
      return { kind: 'refused', denial: technical('card_unreadable', unreadableCard(card.cardId)) }
    const parsed = parseParkingFile(`${card.cardId}.md`, text)
    if (parsed.kind === 'refused')
      return { kind: 'refused', denial: technical('card_unreadable', parsed.reason) }
    const { task, tools, creates } = parsed.parked
    try {
      const verdict = sessionSandbox(card.cardId, { touches: task.touches, creates, closure: recordedClosureIn(this.ports.admissionOf?.(card.cardId)) })
      if (verdict.kind === 'refused')
        return { kind: 'refused', denial: { ...technical(SANDBOX_UNMET, verdict.reason), paths: verdict.paths } }
      const { sandbox } = verdict
      const { worktree, base, body, resume } = treeOf(task)
      const session = resume ?? this.ports.uuid()
      const places = { worktree, report: treeReportPath(worktree), gate: readShiftGate(worktree), client: this.ports.client }
      const ownerPatch = ownerPatchLine(sandbox.ownerPatch)
      const text = body(task, places)
      const prompt = this.ports.prompt({ ...task, body: ownerPatch === null ? text : `${text}\n\n${ownerPatch}` }, places)
      const over = this.startOver(card.cardId, worktree, task.card.size, prompt)
      if (over !== null)
        return { kind: 'refused', denial: technical('start_failed', over) }
      const { pick, stamp } = pickedStartOf(this.ports.client, roleStampOf('launch', factoryText))
      const client = chainedClient(this.ports.client, { kind: resume === undefined ? 'start' : 'resume', role: 'launch', session, cwd: worktree, prompt, addDirs: [], pick, policy: policyOf('launch', { gateCommands: [...places.gate.prepush, ...sandbox.commands], tools }) }, LAUNCH_POSITIONAL_WORDS, this.places.claude, this.fenceOver(launchLogPath(this.places.launchDir, card.cardId)))
      const pid = this.ports.spawnDetached({
        command: thisSystem.shell,
        args: launchArgv({ command: client.command, treePr: this.places.treePr, cardId: card.cardId, worktree, report: this.reportOf(card.cardId), exit: exitCodePath(this.places.launchDir, String(card.cardId)) }, client.positional),
        cwd: worktree,
        env: { ...launchEnv(this.ports.envOf(card.cardId, stamp), this.launching), ...client.env },
        input: client.input,
        log: launchLogPath(this.places.launchDir, card.cardId),
        session,
        ended,
      })
      return { kind: 'started', card: { session, worktree, branch: task.branch, base, pid, pgid: this.groupOrKill(pid), input: { prompt, stamp } } }
    }
    catch (error) {
      return { kind: 'refused', denial: technical('start_failed', messageOf(error)) }
    }
  }

  private fenceOver(output: string): SessionFence {
    const { fence } = this.ports
    return fence === undefined ? undefined : { ...fence, output }
  }

  private startOver(cardId: number, worktree: string, size: string, prompt: string): string | null {
    const line = cardLineIn(worktree, size)
    if (line === null)
      return null
    const overhead = this.startOverhead(cardId, worktree)
    const tokens = startContextOver(prompt, line.line, measuredOr(overhead, 0))
    return tokens === null ? null : `${startOverLineDetail(cardId, tokens, `${line.line} (${line.key})`, size)}${unmeasuredNote('the start overhead of the session before it', overhead)}`
  }

  private startOverhead(cardId: number, worktree: string): Measured<number> {
    for (const session of [...this.ports.cardSessions(cardId)].reverse()) {
      const transcript = this.ports.readTranscript(worktree, session)
      if (transcript !== null)
        return this.ports.client.transcripts.startOverhead(transcript)
    }
    return this.ports.client.transcripts.startOverhead(null)
  }

  private groupOrKill(pid: number): number {
    try {
      return this.ports.pgidOf(pid)
    }
    catch (error) {
      this.ports.kill(everythingOf(pid), this.stopSignal())
      throw error
    }
  }

  stop(card: StartedCard): void {
    this.ports.kill(card.pgid === card.pid ? everythingOf(card.pid) : card.pid, this.stopSignal())
  }

  private stopSignal(): NodeJS.Signals {
    try {
      return confinementIn(this.ports.client, 'launch') === 'fence' ? FENCE_STOP_SIGNAL : 'SIGKILL'
    }
    catch {
      return 'SIGKILL'
    }
  }
}

export const FREED_SESSION_MS = 10 * 60 * 1000

export type NextCardOf = (ending: StartedCard, endingCardId: number) => NextCardDecision | null

interface FreedSession {
  cardId: number
  card: StartedCard
  at: number
}

export class SessionTaking implements CardStarter, SessionContinuer {
  private freed: FreedSession[] = []

  constructor(private readonly starter: ShiftCardStarter, private readonly nextCard: NextCardOf, private readonly now: () => number) {}

  start(card: QueuedCard, ended?: ChildExit): CardStart {
    const taker = card.continueIn === undefined ? this.takerOf(card.cardId) : null
    if (taker === null)
      return this.watched(card.cardId, ended, watch => this.starter.start(card, watch))
    this.freed = this.freed.filter(each => each !== taker)
    return this.watched(card.cardId, ended, watch => this.starter.takeInto(card, taker.card, watch))
  }

  continueFrom(card: QueuedCard, from: StartedCard, ended?: ChildExit): CardStart {
    return this.watched(card.cardId, ended, watch => this.starter.continueFrom(card, from, watch))
  }

  stop(card: StartedCard): void {
    this.starter.stop(card)
  }

  identify(pid: number): ProcessIdentity | null {
    return this.starter.identify(pid)
  }

  private takerOf(cardId: number): FreedSession | null {
    const since = this.now() - FREED_SESSION_MS
    this.freed = this.freed.filter(each => each.at >= since)
    return [...this.freed].reverse().find((each) => {
      const decision = this.nextCard(each.card, each.cardId)
      return decision?.kind === 'continue' && decision.cardId === cardId
    }) ?? null
  }

  private watched(cardId: number, ended: ChildExit | undefined, begin: (watch: ChildExit) => CardStart): CardStart {
    const held: { card: StartedCard | null } = { card: null }
    const begun = begin((exit, signal) => {
      if (exit === 0 && held.card !== null)
        this.freed.push({ cardId, card: held.card, at: this.now() })
      ended?.(exit, signal)
    })
    if (begun.kind === 'started')
      held.card = { ...begun.card, contour: 'cheap' }
    return begun
  }
}

export function killQuietly(target: number, signal: NodeJS.Signals = 'SIGKILL'): void {
  endTarget(target, signal === 'SIGTERM' ? signal : 'SIGKILL')
}

export function spawnDetached(run: DetachedSpawn, programs: Programs = systemPrograms): number {
  mkdirSync(path.dirname(run.log), { recursive: true })
  const fd = openSync(run.log, 'a')
  try {
    if (run.session !== undefined)
      writeSync(fd, sessionStartLine(run.session))
    const { pid, input, exited } = unlessRefused(programs.start(run.command, run.args, { cwd: run.cwd, env: run.env, detached: true, input: 'piped', output: fd, errors: fd }))
    if (pid === null)
      throw new Error(`${run.command} did not start`)
    void (async () => {
      const { exitCode, signal } = await exited
      run.ended?.(exitCode, signal as NodeJS.Signals | null)
    })()
    input?.on('error', () => {})
    input?.end(run.input)
    return pid
  }
  finally {
    closeSync(fd)
  }
}

export function gitChangedPaths(worktree: string): string[] {
  const entries = processGit.read(worktree, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0')
  const paths: string[] = []
  for (let at = 0; at < entries.length; at++) {
    const entry = entries[at]!
    if (entry.length < 4)
      continue
    paths.push(entry.slice(3))
    if (/[RC]/.test(entry.slice(0, 2)))
      paths.push(entries[++at] ?? '')
  }
  return paths.filter(each => each !== '')
}

export function psIdentity(pid: number, table: ProcessTable): ProcessIdentity {
  return spawnedIdentity(table, 'leads-its-group')(pid)!
}

export function psPgid(pid: number, table: ProcessTable): number {
  return psIdentity(pid, table).pgid
}
