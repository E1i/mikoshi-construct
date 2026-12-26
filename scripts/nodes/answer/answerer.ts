import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { ShiftGate } from '../../../src/manifest.js'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { BusEventDraft as BusEvent } from '../../core/bus-contract.js'
import type { MachineGate } from '../../core/machine-sessions.js'
import type { SessionBeatBus } from '../../core/repositories/session-beat-repository.js'
import type { CardBodyReader } from '../../intake/parking-reads.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { FailedJobLog } from '../../ports/ci-reading.js'
import type { ClientAdapter, Denial, Invocation, RoleStamp, SessionTool, Usage } from '../../ports/client/contract.js'
import type { AnswerInput } from '../../ports/prompt-store.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import type { WidenedPath } from '../launch/tree-pr-widening.js'
import type { FreshBaseGap } from '../launch/tree-pr.js'
import type { AnswerChildren, AnswererBus } from './answer-bus.js'
import type { QuestionOrigin } from './answer-questions.js'
import type { AnswerSource, CardSession, Lease } from './answer-source.js'
import type { CardConcept, Importers } from './concept-scope.js'
import type { AnswerRun } from './duties/index.js'
import type { ProbeTree, StreamBlock } from './stream-edits.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readShiftGate } from '../../../src/manifest.js'
import { EMPTY_CATALOG } from '../../ci/card-runs.js'
import { leftAtContextLine } from '../../ci/gate-runs.js'
import { roundGate } from '../../ci/prepush.js'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { defaultBusPath } from '../../core/bus-path.js'
import { spendStopOf } from '../../core/eddies.js'
import { TOUCHES_FOLLOWED } from '../../core/events.js'
import { busNameOf, machineGate, machineProcesses, machineSessions } from '../../core/machine-sessions.js'
import { treeReportPath } from '../../core/places.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { sessionBeatsAt } from '../../core/repositories/session-beat-repository.js'
import { policyOf, roleStampOf } from '../../policy/role-contract.js'
import { GhCiRuns } from '../../ports/ci-reading.js'
import { startContextOver, startOverheadOf, startOverLineDetail } from '../../ports/client/claude/adapter.js'
import { clientTranscript, hasClientTranscript } from '../../ports/client/claude/transcript.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { processGit } from '../../ports/git.js'
import { spawnedIdentity, StoredProcessTable } from '../../ports/process-table.js'
import { factoryText } from '../../ports/repository-text.js'
import { CARD_SIZE_VARIABLE, CARD_VARIABLE, cardSessionOverlay, cardSizeIn, clientInvocation, sessionEnv, streamReading, WIDE_VITEST_RULE, withAccountToken } from '../../ports/session.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { unselectedWitnessesLine } from '../../ports/witnesses.js'
import { isAlive } from '../../quality/lock.js'
import { busSessionPulseOn, measureCardSession, roleStampEnv } from '../../supervisor/heartbeat.js'
import { projectRoot, realExitReadings, sessionGauges, UNKNOWN } from '../../window/eddies-measure.js'
import { answerFollowed, followedLine, listWidenedOnPr, namesTheWeightsTable, weightsTableAsOnMain, weightsTableLine, worktreeCoverage, worktreeImporters } from '../launch/tree-pr-widening.js'
import { commitAndPush, freshBaseProblem, freshBaseTask } from '../launch/tree-pr.js'
import { answerQuestion, questionRule, startOverLineQuestion, unmergedQuestion, unresolvedImportRecord, writtenQuestionIn } from './answer-questions.js'
import { answerScope } from './concept-scope.js'
import { answerPrompt, asksAboutRedCi, diffAgainstBase, gateLine, git, handoffLines, localHead, mergePrompt, pendingPathsOf, remoteHead, spawnClient, unresolvedImportQuestion } from './duties/index.js'
import { atContextWarn, fittedStart, startsFreshAtWarn } from './duties/prompt.js'
import { unselectedInTree, WitnessUnselected } from './duties/tree.js'
import { gateInShellLine, mentionsTheGate } from './gate-shell-line.js'
import { blocksOf, EditWatch, gitProbeTree, outsideAtTheEditLine, probeRemovedLine, ProbeWatch, removedProbesNote, removeProbes, twinsAdmittedBySource } from './stream-edits.js'

export const PREFIX = '[bus:answer] '
export const ANSWER_BEAT_MS = 60_000

export interface AnswerRequest {
  lease: Lease
  source: AnswerSource
  widened: string | null
  card: CardSession
  fresh?: boolean
  outsideTouches?: (paths: readonly string[]) => string[]
  allowances?: readonly string[]
  concept?: CardConcept | null
  findingsToProve?: readonly string[]
  stepped?: (steps: StepSeconds) => void
}

export interface Answered {
  session: string
  resumed: boolean
  atContextWarn?: boolean
  before: string | null
  after: string | null
  owner: SessionQuestion | null
  tokens?: number | null
  input?: AnswerInput
  steps?: StepSeconds
  widenedInConcept?: string[]
  noViolationFreePath?: boolean
  proofs?: FindingProof[]
  gateDecision?: GateDecision | null
  gate?: readonly string[]
  offFormGateCommands?: string[]
  removedProbes?: string[]
}

export interface FindingProof {
  finding: string
  proof: string
}

export function tokensOf(usage: Usage | null): number | null {
  if (usage === null)
    return null
  const counts = [usage.input, usage.output, usage.cacheWrite, usage.cached].filter(value => typeof value === 'number')
  return counts.length === 0 ? null : counts.reduce((sum, count) => sum + count, 0)
}

export const ANSWER_CHILD = 'answer'

export type Answerer = (request: AnswerRequest) => Promise<Answered>

export type CardText = (cardId: number) => string | null

export interface AnswererTools {
  client: ClientAdapter
  env?: NodeJS.ProcessEnv
  cardText: CardText
  cardTools?: (cardId: number, cardBody: string | null) => readonly SessionTool[]
  available: (card: CardSession) => boolean
  remoteHead: (card: CardSession) => string | null
  spawn: (run: AnswerRun) => Promise<number>
  newSession: () => string
  publish: (card: CardSession, commitMessage: string) => void
  unselected?: (card: CardSession, cardBody: string | null) => UnselectedWitness[]
  pushPolicy?: (card: CardSession) => PushPolicy
  pulse?: AnswerPulse
  context?: (session: string) => number | null
  contextWarn?: (size: string | null) => number | null
  spent?: (session: string) => number | null
  spendWarn?: () => number | null
  overspent?: (card: CardSession) => boolean
  startOverhead?: (card: CardSession) => number
  greenGate?: (card: CardSession, cardId: number) => string | null
  catalog?: () => BusCatalog
  diff?: (card: CardSession) => string | null
  ciLog?: (card: CardSession, head: string) => FailedJobLog | null
  held?: (lease: Lease) => boolean
  pending?: (card: CardSession) => string[]
  coverage?: (card: CardSession) => ReturnType<typeof worktreeCoverage>
  importers?: (card: CardSession) => Importers
  followed?: (lease: Lease, paths: readonly string[]) => void
  listWidened?: (pr: number, widened: readonly WidenedPath[]) => void
  localHead?: (card: CardSession) => string | null
  now?: () => number
  machine?: MachineGate
  children?: AnswerChildren
  underLoad?: Pick<AnswererBus, 'timeoutUnderLoadOutside' | 'machineOverloadedLine'>
  probeTree?: (card: CardSession) => ProbeTree
}

export type AnswerPulse = (lease: Lease, session: string, stamp: RoleStamp) => void

export function missedAnswerBeatLine(session: string, error: unknown): string {
  return `${PREFIX}the heartbeat of answer session ${session} was not recorded, the answer goes on: ${error instanceof Error ? error.message : String(error)}`
}

async function beatingWhileRunning(run: () => Promise<number>, beat: () => void, beatMs: number): Promise<number> {
  beat()
  const ticker = setInterval(beat, beatMs)
  try {
    return await run()
  }
  finally {
    clearInterval(ticker)
  }
}

export class AnswerWithdrawn extends Error {
  constructor(lease: Lease, session: string) {
    super(`the answer task ${lease.taskKey} was superseded or withdrawn while its session ${session} ran; the session was stopped`)
  }
}

export function answerCommitMessage(lease: Lease, removedProbes: readonly string[] = []): string {
  return `answer for #${lease.cardId}${lease.pr === null ? '' : ` on PR #${lease.pr}`}\n\nCommitted by the bus from the card's worktree after its answer session ended.${removedProbesNote(removedProbes)}`
}

export class AnswerOutsideTouches extends Error {
  constructor(lease: Lease, outside: readonly string[]) {
    super(`the answer for card #${lease.cardId} left changes to ${outside.join(', ')}, outside the touches and creates the card was admitted with and outside the tests, generated twins and changeset that follow them; the bus refused the answer commit and pushed nothing`)
  }
}

export function followedEvent(lease: Lease, paths: readonly string[], ts: string): BusEvent {
  return { ts, type: TOUCHES_FOLLOWED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${TOUCHES_FOLLOWED}:${lease.taskKey}:${lease.leaseGen}:${[...paths].sort().join(',')}`, payload: { paths: [...paths], reason: followedLine(paths) }, legacy: false }
}

function busTouchesFollowed(bus: AnswererBus, busPath: string): (lease: Lease, paths: readonly string[]) => void {
  return (lease, paths) => {
    const db = bus.open(busPath)
    try {
      bus.assertHeld(db, lease)
      bus.appendEvent(db, followedEvent(lease, paths, new Date().toISOString()))
    }
    finally {
      db.close()
    }
  }
}

export class FreshBaseConflict extends Error {
  constructor(readonly gap: FreshBaseGap) {
    super(`merging a fresh origin/${MAIN_BRANCH} ${freshBaseProblem(gap)}`)
  }
}

function publishTree(card: CardSession, commitMessage: string): void {
  const pushed = commitAndPush((cwd, args) => processGit.read(cwd, args), card.worktree, card.branch, commitMessage)
  if (pushed.kind === 'conflict')
    throw new FreshBaseConflict(pushed)
}

function pushPolicyOfTree(card: CardSession): PushPolicy {
  return pushPolicyOf(git, card.worktree)
}

function freshBaseGapOf(publish: () => void): FreshBaseGap | null {
  try {
    publish()
    return null
  }
  catch (error) {
    if (error instanceof FreshBaseConflict)
      return error.gap
    throw error
  }
}

export const MERGE_STEP = '.merge'
const VIOLATION_STEP = '.violation'
const PROOFS_STEP = '.proofs'
export const KNOWN_VIOLATIONS = '.dependency-cruiser-known-violations.json'

function onlyAGrownViolationBaseline(outside: readonly string[]): boolean {
  return outside.length === 1 && outside[0] === KNOWN_VIOLATIONS
}

function grownBaselineLine(cardId: number): string {
  return `card #${cardId}: the answer grew ${KNOWN_VIOLATIONS}, its only change outside the touches; the bus dropped that change and sent the answer back to find a path without the new dependency violation (owner s591, Q269)`
}

function violationPrompt(lease: Lease, card: CardSession, ownerQuestion: string): string {
  return [
    `[answer:${lease.taskKey}]`,
    `Your answer added an entry to ${KNOWN_VIOLATIONS}: a new dependency violation, and that file is outside the touches of card #${lease.cardId}. The bus dropped that change in ${card.worktree} and pushed nothing.`,
    `Your part: find a path without the violation — move the code, invert the import, or reach the dependency through a module the policy allows — and leave ${KNOWN_VIOLATIONS} as it is.`,
    `Then repeat the window gate of D-194 in ${card.worktree} and end the session; the bus pushes. Only if no path without the violation exists, the bus pushes nothing and you ask for a decision, naming in text the import that cannot be avoided: ${questionRule(ownerQuestion)}`,
  ].join('\n')
}

const WITNESS_STEP = '.witness'

export function unselectedWitnessPrompt(lease: Lease, card: CardSession, unselected: readonly UnselectedWitness[], ownerQuestion: string): string {
  return [
    `[answer:${lease.taskKey}]`,
    `Red gate: a witness of card #${lease.cardId} selects no test in ${card.worktree}, so the bus pushed nothing: ${unselectedWitnessesLine(unselected)}.`,
    `Your part: write each witness test under the card's witness file and its title verbatim, so its -t selects it; change neither the card's witnesses nor its body.`,
    `Then repeat the window gate of D-194 in ${card.worktree} and end the session; the bus checks the witnesses again and pushes. Only if the card cannot go on, ${questionRule(ownerQuestion)}`,
  ].join('\n')
}

function measuredOf(client: ClientAdapter, stdoutPaths: readonly string[]): { tokens?: number | null } {
  const results = stdoutPaths.map(stdoutPath => streamReading(client, stdoutPath)).filter(result => result.end !== 'missing')
  if (results.length === 0)
    return {}
  const counts = results.map(result => tokensOf(result.usage)).filter((count): count is number => count !== null)
  return { tokens: counts.length === 0 ? null : counts.reduce((sum, count) => sum + count, 0) }
}

export function ownerQuestionPath(dir: string, session: string, leaseGen: number): string {
  return path.join(dir, `${session}.${leaseGen}.owner.txt`)
}

export function proofsPath(dir: string, session: string, leaseGen: number): string {
  return path.join(dir, `${session}.${leaseGen}.proofs.json`)
}

export function proofsRule(findings: readonly string[], file: string): string[] {
  if (findings.length === 0)
    return []
  return [`Prove every finding before the session ends: write ${file} as one JSON object whose keys are the finding numbers below and whose values each name the proof of that finding, such as the test that fails without the fix. The bus refuses an answer that leaves a finding without a proof.`, ...findings.map((finding, at) => `${at + 1}. ${finding}`)]
}

export function proofsIn(file: string, findings: readonly string[]): FindingProof[] {
  try {
    const written = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as unknown : null
    const byNumber = typeof written === 'object' && written !== null && !Array.isArray(written) ? written as Record<string, unknown> : {}
    return findings.flatMap((finding, at) => typeof byNumber[String(at + 1)] === 'string' ? [{ finding, proof: byNumber[String(at + 1)] as string }] : [])
  }
  catch {
    return []
  }
}

export function unprovedFindings(given: readonly string[], proofs: readonly FindingProof[] | undefined): string[] {
  const proved = new Set((proofs ?? []).filter(each => each.proof.trim() !== '').map(each => each.finding.trim()))
  return [...new Set(given.map(finding => finding.trim()))].filter(finding => finding !== '' && !proved.has(finding))
}

export function missingProofsPrompt(unproved: readonly string[], file: string): string {
  return [`The bus pushes nothing until every finding has its proof in ${file}. These findings have none yet:`, ...unproved.map(finding => `- ${finding}`), 'Prove each one, or fix what keeps it from being proved, and write its proof under its number; then end the session.'].join('\n')
}

function denialAimsAt(denial: Denial, file: string): boolean {
  return denial.path === file || denial.command?.includes(file) === true
}

export function refusedOwnerQuestionIn(client: ClientAdapter, stdoutPath: string, file: string): string | null {
  const refused = streamReading(client, stdoutPath).denials?.find(denial => denialAimsAt(denial, file))
  return refused === undefined || refused.text === '' ? null : refused.text
}

export function windowGateRule(card: CardSession, gate: ShiftGate, ownerQuestion: string): string {
  return `Run the window gate of D-194 in ${card.worktree}, each as its own command: ${gateLine(gate)}. A session that leaves a clean tree and no unpushed commit runs none of them. A heavy step waits for its turn in the foreground, so give it a Bash timeout of 1800000. End the session when they are green. A red pre-push run is fixed in this session; a broken one prints its finding, and a question record of kind agent-question names it, written as below. Do not commit and do not push: once the session ends the bus commits the tree and pushes it to ${card.branch}. A refused git command is not a question. When the answer cannot be done without a path outside the touches, edit it and name it in the report with the reason; do not ask about it: the bus widens the card to it. Only a path the bus never widens is a question: an R1 path, .claude/**, a security path, a path architecture/owner-merges.md keeps for the owner, a derived file its generator does not rebuild. If the card cannot go on without a decision, the bus pushes nothing and you ${questionRule(ownerQuestion)}`
}

export function answerHandoffPath(worktree: string): string {
  return path.join(path.dirname(treeReportPath(worktree)), 'answer-handoff.md')
}

export function roundGateOf(gate: ShiftGate, head: string | null): ShiftGate {
  return head === null ? gate : { ...gate, prepush: roundGate(gate.prepush, head) }
}

const ANSWER_READS_NO_OWN_SESSION = { ownSession: () => null }

function answerReadingsOf(env: NodeJS.ProcessEnv, size: string | null) {
  return realExitReadings(ANSWER_READS_NO_OWN_SESSION, { [CARD_VARIABLE]: 'answer', ...(size === null ? {} : { [CARD_SIZE_VARIABLE]: size }) }, os.homedir(), projectRoot(env), defaultBusPath())
}

export function contextWarnOfEddies(env: NodeJS.ProcessEnv, size: string | null = null): number | null {
  const warn = answerReadingsOf(env, size).contextWarn
  return warn === UNKNOWN ? null : warn
}

export function spendWarnOfEddies(env: NodeJS.ProcessEnv): number | null {
  const warn = answerReadingsOf(env, null).spendWarn
  return warn === UNKNOWN ? null : warn
}

export interface StepSeconds {
  lease?: number
  tree?: number
  spawn: number | null
  first_turn: number | null
  gate: number | null
  push: number | null
}

const MS_PER_TENTH = 100

export const GATE_DECISIONS = ['green', 'red', 'unrun', 'undeclared'] as const
export type GateDecision = typeof GATE_DECISIONS[number]
type GateRunOutcome = Exclude<GateDecision, 'undeclared'>

const GATE_COULD_NOT_RUN = /timed out|time limit|operation not permitted|sandbox/i

function textOf(content: unknown): string {
  if (typeof content === 'string')
    return content
  return Array.isArray(content) ? content.map(part => typeof part === 'object' && part !== null && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : '').join('\n') : ''
}

export function gateRunOutcome(isError: unknown, content: unknown): GateRunOutcome {
  if (GATE_COULD_NOT_RUN.test(textOf(content)) && isError === true)
    return 'unrun'
  return isError === true ? 'red' : 'green'
}

const GATE_FAILED_IN_ITS_OUTPUT = /ELIFECYCLE|ERR_PNPM_|Command failed with exit code [1-9]/

export function pipedGateRunOutcome(content: unknown): GateRunOutcome {
  return GATE_FAILED_IN_ITS_OUTPUT.test(textOf(content)) ? 'red' : 'unrun'
}

export function gateDecisionOf(declared: number, outcomes: readonly GateRunOutcome[]): GateDecision | null {
  if (declared === 0)
    return 'undeclared'
  if (outcomes.length < declared)
    return null
  return outcomes.includes('unrun') ? 'unrun' : outcomes.includes('red') ? 'red' : 'green'
}

export function secondsOf(ms: number): number {
  return Math.round(ms / MS_PER_TENTH) / 10
}

export const IN_THE_BACKGROUND = ' (run in the background)'

function runsInTheBackground(block: StreamBlock): boolean {
  return block.input?.run_in_background === true
}

export class RoundTimer {
  private spawned: number | null = null
  private firstLine: number | null = null
  private firstTurn: number | null = null
  private gateMs: number | null = null
  private pushMs: number | null = null
  private readonly running = new Map<string, { at: number, command: string, outcomeHidden: boolean }>()
  private readonly outcomes = new Map<string, GateRunOutcome>()
  private readonly said = new Map<string, string>()
  private readonly offForm = new Set<string>()

  constructor(private readonly now: () => number, private readonly gate: readonly string[]) {}

  spawning(): void {
    this.spawned ??= this.now()
  }

  line(text: string): void {
    const at = this.now()
    const read = blocksOf(text)
    if (read === null)
      return
    this.firstLine ??= at
    if (read.type === 'assistant') {
      this.firstTurn ??= at
      for (const block of read.blocks.filter(each => each.type === 'tool_use' && typeof each.id === 'string' && typeof each.input?.command === 'string'))
        this.used(block.id as string, block.input?.command as string, runsInTheBackground(block), at)
    }
    for (const block of read.blocks.filter(each => each.type === 'tool_result' && typeof each.tool_use_id === 'string')) {
      const started = this.running.get(block.tool_use_id as string)
      if (started !== undefined) {
        this.running.delete(block.tool_use_id as string)
        this.gateMs = (this.gateMs ?? 0) + at - started.at
        this.said.set(started.command, textOf(block.content))
        this.outcomes.set(started.command, started.outcomeHidden ? pipedGateRunOutcome(block.content) : gateRunOutcome(block.is_error, block.content))
      }
    }
  }

  pushing<T>(push: () => T): T {
    const started = this.now()
    try {
      return push()
    }
    finally {
      this.pushMs = (this.pushMs ?? 0) + this.now() - started
    }
  }

  steps(): StepSeconds {
    const between = (from: number | null, to: number | null): number | null => from === null || to === null ? null : secondsOf(to - from)
    return {
      spawn: between(this.spawned, this.firstLine),
      first_turn: between(this.firstLine, this.firstTurn),
      gate: this.gateMs === null ? null : secondsOf(this.gateMs),
      push: this.pushMs === null ? null : secondsOf(this.pushMs),
    }
  }

  decision(): GateDecision | null {
    return gateDecisionOf(this.gate.length, [...this.outcomes.values()])
  }

  greenGateOutput(): string {
    return this.decision() === 'green' ? [...this.said.values()].join('\n') : ''
  }

  offFormGateCommands(): string[] {
    return [...this.offForm]
  }

  private used(id: string, command: string, inTheBackground: boolean, at: number): void {
    const found = gateInShellLine(command, this.gate)
    if (found !== null && !inTheBackground) {
      this.running.set(id, { at, command: found.gate, outcomeHidden: found.piped && !found.pipefail })
      return
    }
    if (found !== null || this.gate.some(each => mentionsTheGate(command, each)))
      this.offForm.add(inTheBackground ? `${command}${IN_THE_BACKGROUND}` : command)
  }
}

export class CardTreeGone extends Error {
  constructor(card: CardSession) {
    super(`the card tree ${card.worktree} is gone`)
  }
}

function busLeaseHeld(bus: AnswererBus, busPath: string): (lease: Lease) => boolean {
  return (lease) => {
    const db = bus.open(busPath)
    try {
      bus.assertHeld(db, lease)
      return true
    }
    catch (error) {
      if (bus.isStaleLease(error))
        return false
      throw error
    }
    finally {
      db.close()
    }
  }
}

export function realAnswererTools(bus: AnswererBus & { heartbeats: SessionBeatBus }, client: ClientAdapter, busPath: string, cardText: CardBodyReader, env: NodeJS.ProcessEnv): AnswererTools {
  return {
    client,
    env,
    underLoad: bus,
    machine: machineGate(busNameOf(busPath), 'answer', { machine: machineSessions(isAlive) }),
    held: busLeaseHeld(bus, busPath),
    pulse: busSessionPulseOn(sessionBeatsAt(bus.heartbeats), busPath, () => new Date(), measureCardSession(client, env)),
    cardText,
    available: card => hasClientTranscript(env, card.worktree, card.session),
    remoteHead,
    localHead,
    spawn: spawnClient,
    newSession: randomUUID,
    publish: publishTree,
    unselected: (card, cardBody) => unselectedInTree(card.worktree, cardBody),
    pushPolicy: pushPolicyOfTree,
    pending: pendingPathsOf,
    coverage: card => worktreeCoverage(git, card.worktree),
    followed: busTouchesFollowed(bus, busPath),
    listWidened: (pr, widened) => listWidenedOnPr(stdoutOrThrow(execGh), String(pr), widened),
    context: session => sessionGauges(os.homedir(), projectRoot(env), session).context ?? null,
    contextWarn: size => contextWarnOfEddies(env, size),
    spent: session => sessionGauges(os.homedir(), projectRoot(env), session).spent ?? null,
    spendWarn: () => spendWarnOfEddies(env),
    overspent: card => spendStopOf(card.worktree, card.session) !== null,
    startOverhead: card => startOverheadOf(clientTranscript(env, card.worktree, card.session)),
    diff: diffAgainstBase,
    ciLog: (card, head) => new GhCiRuns().failureLogOn(head, card.worktree),
    probeTree: card => gitProbeTree(card.worktree),
    children: bus.childLog(busPath, spawnedIdentity(new StoredProcessTable(machineProcesses()), 'joins-the-spawner'), env),
  }
}

export function claudeAnswerer(dir: string, tools: AnswererTools): Answerer {
  const answer = sessionAnswerer(dir, tools)
  return async (request) => {
    const { card, lease } = request
    if (!existsSync(card.worktree))
      throw new CardTreeGone(card)
    if (tools.machine === undefined)
      return answer(request)
    if (!await tools.machine.start(lease.cardId, () => tools.held?.(lease) !== false))
      throw new AnswerWithdrawn(lease, card.session)
    try {
      return await answer(request)
    }
    finally {
      tools.machine.release(lease.cardId)
    }
  }
}

function askedUnlessRetried({ underLoad }: AnswererTools, request: AnswerRequest, asked: SessionQuestion, gate: string): SessionQuestion | null {
  if ('refused' in asked || request.outsideTouches === undefined || underLoad?.timeoutUnderLoadOutside(asked.record.text, request.outsideTouches, gate) !== true)
    return asked
  console.log(`${PREFIX}${underLoad.machineOverloadedLine(request.lease.cardId, asked.record.text, gate)}`)
  return null
}

function sessionAnswerer(dir: string, tools: AnswererTools, env: NodeJS.ProcessEnv = tools.env ?? {}): Answerer {
  return async (request) => {
    const { card, findingsToProve: prove = [] } = request
    const cardBody = tools.cardText(request.lease.cardId)
    const size = cardSizeIn(cardBody)
    const overspent = request.fresh !== true && (tools.overspent?.(card) ?? false)
    const atWarn = request.fresh !== true && !overspent && tools.available(card) && startsFreshAtWarn(tools, card.session, size)
    const resumed = request.fresh !== true && !overspent && tools.available(card) && !atWarn
    const keepsHandoff = request.fresh === true || atWarn || overspent
    const session = resumed ? card.session : tools.newSession()
    const ownerQuestion = ownerQuestionPath(dir, session, request.lease.leaseGen)
    const askedAfter = (step: string): QuestionOrigin => ({ id: `${request.lease.taskKey}:${request.lease.leaseGen}${step}`, card: request.lease.cardId, worktree: card.worktree })
    const proofs = proofsPath(dir, session, request.lease.leaseGen)
    const gate = roundGateOf(readShiftGate(card.worktree), tools.localHead?.(card) ?? null)
    const timer = new RoundTimer(tools.now ?? Date.now, gate.prepush)
    const ciLog = asksAboutRedCi(request.source) && request.lease.head !== null ? tools.ciLog?.(card, request.lease.head) : undefined
    const handoff = answerHandoffPath(card.worktree)
    if (!keepsHandoff)
      rmSync(handoff, { force: true })
    const promptWith = (diff?: string | null): string => [answerPrompt(request, cardBody, windowGateRule(card, gate, ownerQuestion), diff, ciLog), WIDE_VITEST_RULE, ...proofsRule(prove, proofs), ...handoffLines(handoff, keepsHandoff)].join('\n')
    const start = resumed ? { kind: 'fits' as const, prompt: promptWith() } : fittedStart(promptWith, tools.diff?.(card), card.worktree, text => startContextOver(text, tools.contextWarn?.(size) ?? null, tools.startOverhead?.(card) ?? 0))
    if (start.kind === 'over')
      return { session, resumed, before: tools.remoteHead(card), after: tools.remoteHead(card), owner: startOverLineQuestion(askedAfter('.start'), startOverLineDetail(request.lease.cardId, start.tokens, String(tools.contextWarn?.(size)), size)), gate: gate.prepush }
    const prompt = start.prompt
    const stamp = roleStampOf('answer', factoryText)
    const invocationOf = (kind: 'start' | 'resume', text: string): Invocation => clientInvocation(tools.client, { kind, role: 'answer', session, cwd: card.worktree, prompt: text, addDirs: [dir], pick: { model: null }, policy: policyOf('answer', { gateCommands: gate.prepush, files: { 'question-file': ownerQuestion, ...(prove.length === 0 ? {} : { 'proofs-file': proofs }) }, tools: tools.cardTools?.(request.lease.cardId, cardBody) }) })
    mkdirSync(dir, { recursive: true })
    rmSync(ownerQuestion, { force: true })
    rmSync(proofs, { force: true })
    const before = tools.remoteHead(card)
    const stdoutOf = (step: string): string => path.join(dir, `${session}.${request.lease.leaseGen}${step}.out.jsonl`)
    const withdrawn = new AbortController()
    const probeWatch = new ProbeWatch(tools.probeTree?.(card), cardBody)
    const touches = request.concept?.touches ?? [WEIGHTS_PATH]
    const judged = (file: string): boolean => file !== WEIGHTS_PATH || namesTheWeightsTable(touches)
    const scopeOfTheTree = (only?: readonly string[]): { followed: string[], widened: WidenedPath[], outside: string[], probes: string[] } => {
      const pending = (tools.pending?.(card) ?? []).filter(judged)
      const { bySource, outside } = twinsAdmittedBySource(request.outsideTouches?.(only === undefined ? pending : pending.filter(file => only.includes(file))) ?? [], request.concept?.touches ?? [])
      if (outside.length === 0)
        return { followed: bySource, widened: [], outside: [], probes: [] }
      const touched = answerFollowed(git, card.worktree, outside, request.lease.cardId, cardBody, (tools.coverage ?? (tree => worktreeCoverage(git, tree.worktree)))(card), tools.catalog?.() ?? EMPTY_CATALOG, undefined, request.allowances)
      const scope = answerScope(touched.outside, request.concept ?? null, () => (tools.importers ?? (tree => worktreeImporters(git, tree.worktree)))(card), files => probeWatch.probes(files))
      return { ...scope, followed: [...bySource, ...touched.followed] }
    }
    const edits = new EditWatch(card.worktree, () => tools.pending?.(card) ?? [])
    const editedOutside: string[] = []
    const atTheEdit = (line: string): void => {
      const written = edits.written(line)
      if (written.length === 0 || editedOutside.length > 0 || request.outsideTouches === undefined)
        return
      const { outside } = scopeOfTheTree(written)
      if (outside.length === 0 || onlyAGrownViolationBaseline(outside))
        return
      editedOutside.push(...outside)
      console.log(`${PREFIX}${outsideAtTheEditLine(request.lease.cardId, outside)}`)
      withdrawn.abort()
    }
    const beat = (): void => {
      try {
        if (tools.held?.(request.lease) === false) {
          withdrawn.abort()
          return
        }
        tools.pulse?.(request.lease, session, stamp)
      }
      catch (error) {
        console.error(missedAnswerBeatLine(session, error))
      }
    }
    const spawnUnlessWithdrawn = async (invocation: Invocation, step: string): Promise<number> => {
      if (withdrawn.signal.aborted)
        return 1
      timer.spawning()
      try {
        const spawned = async (started?: (pid: number) => void): Promise<number> => tools.spawn({
          cwd: card.worktree,
          command: invocation.command,
          argv: invocation.args,
          stdoutPath: stdoutOf(step),
          stderrPath: path.join(dir, `${session}.${request.lease.leaseGen}${step}.err.log`),
          env: { ...withAccountToken(sessionEnv(tools.client, env, request.lease.cardId, cardSessionOverlay(projectRoot(env), env, size)), env), ...roleStampEnv(stamp), ...invocation.env },
          signal: withdrawn.signal,
          onLine: (line) => {
            timer.line(line)
            atTheEdit(line)
          },
          ...(started === undefined ? {} : { started }),
        })
        return await (tools.children?.around({ actor: request.lease.actor, taskKey: request.lease.taskKey, kind: ANSWER_CHILD, tree: card.worktree }, spawned) ?? spawned())
      }
      catch (error) {
        if (withdrawn.signal.aborted)
          return 1
        throw error
      }
    }
    const run = async (invocation: Invocation, step: string): Promise<number> => {
      const code = await beatingWhileRunning(async () => spawnUnlessWithdrawn(invocation, step), beat, ANSWER_BEAT_MS)
      if (withdrawn.signal.aborted)
        throw editedOutside.length > 0 ? new AnswerOutsideTouches(request.lease, editedOutside) : new AnswerWithdrawn(request.lease, session)
      return code
    }
    const steps = ['']
    const ownerAfter = (step: string): SessionQuestion | null => {
      const raw = writtenQuestionIn(ownerQuestion) ?? refusedOwnerQuestionIn(tools.client, stdoutOf(step), ownerQuestion)
      return raw === null ? null : askedUnlessRetried(tools, request, answerQuestion(raw, askedAfter(step)), timer.greenGateOutput())
    }
    const widenedInConcept = new Set<string>()
    const removedProbes = new Set<string>()
    let noViolationFreePath = false
    const followedOrRefused = (): { followed: string[], widened: WidenedPath[] } => {
      const { followed, widened, outside, probes } = scopeOfTheTree()
      if (outside.length > 0)
        throw new AnswerOutsideTouches(request.lease, outside)
      removeProbes(card.worktree, probes).forEach(probe => removedProbes.add(probe))
      if (probes.length > 0)
        console.log(`${PREFIX}${probeRemovedLine(request.lease.cardId, probes)}`)
      return { followed, widened }
    }
    const withoutTheNewViolation = async (): Promise<SessionQuestion | null> => {
      if (!onlyAGrownViolationBaseline(scopeOfTheTree().outside))
        return null
      git(card.worktree, ['checkout', 'HEAD', '--', KNOWN_VIOLATIONS])
      console.log(`${PREFIX}${grownBaselineLine(request.lease.cardId)}`)
      steps.push(VIOLATION_STEP)
      const code = await run(invocationOf('resume', violationPrompt(request.lease, card, ownerQuestion)), VIOLATION_STEP)
      const owner = ownerAfter(VIOLATION_STEP)
      noViolationFreePath = owner !== null
      if (owner !== null)
        return owner
      if (code !== 0)
        throw new Error(`the answer session ${session} exited ${code} looking for a path without the new dependency violation`)
      return null
    }
    const pushTree = (): FreshBaseGap | null => {
      if (!(tools.pending?.(card) ?? []).every(judged) && weightsTableAsOnMain(git, card.worktree, touches))
        console.log(`${PREFIX}${weightsTableLine(`card #${request.lease.cardId}`)}`)
      const { followed, widened } = followedOrRefused()
      if (widened.length > 0 && request.lease.pr !== null)
        tools.listWidened?.(request.lease.pr, widened)
      const gap = timer.pushing(() => freshBaseGapOf(() => tools.publish(card, answerCommitMessage(request.lease, [...removedProbes]))))
      if (gap === null && followed.length > 0)
        tools.followed?.(request.lease, followed)
      if (gap === null)
        widened.forEach(each => widenedInConcept.add(each.path))
      return gap
    }
    const witnessesSelected = async (): Promise<SessionQuestion | null> => {
      const unselected = tools.unselected?.(card, cardBody) ?? []
      if (unselected.length === 0)
        return null
      steps.push(WITNESS_STEP)
      await run(invocationOf('resume', unselectedWitnessPrompt(request.lease, card, unselected, ownerQuestion)), WITNESS_STEP)
      const owner = ownerAfter(WITNESS_STEP)
      if (owner !== null)
        return owner
      const left = tools.unselected?.(card, cardBody) ?? []
      if (left.length > 0)
        throw new WitnessUnselected(left)
      return null
    }
    const importsUnresolved = (): SessionQuestion | null => {
      const missing = unresolvedImportQuestion(card.worktree, tools.pending?.(card) ?? [])
      return missing === null ? null : unresolvedImportRecord(askedAfter('.imports'), missing)
    }
    const publish = async (): Promise<SessionQuestion | null> => {
      const noPath = await withoutTheNewViolation() ?? await witnessesSelected() ?? importsUnresolved()
      if (noPath !== null)
        return noPath
      const gap = pushTree()
      if (gap === null)
        return null
      steps.push(MERGE_STEP)
      const merged = await run(invocationOf('resume', mergePrompt(request.lease, card, { problem: freshBaseProblem(gap), task: freshBaseTask(card.worktree, gap) }, questionRule(ownerQuestion))), MERGE_STEP)
      const owner = ownerAfter(MERGE_STEP)
      if (owner !== null)
        return owner
      const unresolved = merged === 0 ? importsUnresolved() : null
      const left = unresolved !== null ? null : merged === 0 ? pushTree() : gap
      return left === null ? unresolved : unmergedQuestion(askedAfter(MERGE_STEP), card.branch, freshBaseProblem(left), left.files)
    }
    try {
      const code = await run(invocationOf(resumed ? 'resume' : 'start', prompt), '')
      if (code !== 0)
        throw new Error(`the answer session ${session} exited ${code}`)
      const kept = tools.pushPolicy?.(card) === 'none'
      const atLine = atContextWarn(tools, session, size)
      const green = atLine ? tools.greenGate?.(card, request.lease.cardId) ?? null : null
      const leftAtLine = leftAtContextLine(atLine, green !== null)
      const unprovedNow = (): string[] => unprovedFindings(prove, proofsIn(proofs, prove))
      const asked = ownerAfter('')
      const reasked = asked !== null || kept || atLine || unprovedNow().length === 0
        ? asked
        : await (async () => {
            steps.push(PROOFS_STEP)
            await run(invocationOf('resume', missingProofsPrompt(unprovedNow(), proofs)), PROOFS_STEP)
            return ownerAfter(PROOFS_STEP)
          })()
      const gateDecision = timer.decision()
      const offForm = timer.offFormGateCommands()
      const owner = reasked ?? (kept || leftAtLine || unprovedNow().length > 0 || (gateDecision === null && green === null) ? null : await publish())
      const measured = measuredOf(tools.client, steps.map(stdoutOf))
      return { session, resumed, atContextWarn: atLine, before, after: tools.remoteHead(card), owner, gateDecision, gate: gate.prepush, ...(offForm.length === 0 ? {} : { offFormGateCommands: offForm }), ...measured, input: { prompt, stamp, cardBody }, steps: timer.steps(), ...(widenedInConcept.size === 0 ? {} : { widenedInConcept: [...widenedInConcept] }), ...(noViolationFreePath ? { noViolationFreePath } : {}), ...(removedProbes.size === 0 ? {} : { removedProbes: [...removedProbes] }), ...(prove.length === 0 ? {} : { proofs: proofsIn(proofs, prove) }) }
    }
    finally {
      request.stepped?.(timer.steps())
    }
  }
}
