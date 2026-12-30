import type { ShiftGate } from '../../../src/manifest.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { ClientAdapter, Invocation, ModelPick, RoleStamp, SessionReading, SessionStamp, Usage } from '../../ports/client/contract.js'
import type { FreshBaseGap } from '../launch/tree-pr.js'
import type { QuestionOrigin } from './answer-questions.js'
import type { CardSession, Lease } from './answer-source.js'
import type { Answered, Answerer, AnswererTools, AnswerRequest } from './answerer-contract.js'
import type { FittedStart } from './duties/prompt.js'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { readShiftGate } from '../../../src/manifest.js'
import { leftAtContextLine } from '../../ci/gate-runs.js'
import { pickedStartOf, policyOf, roleStampOf } from '../../policy/role-contract.js'
import { measuredOr, unmeasuredNote, waitWithNoFailureIn } from '../../ports/client/contract.js'
import { startContextOver, startOverLineDetail } from '../../ports/prompt-size.js'
import { factoryText } from '../../ports/repository-text.js'
import { cardSessionOverlay, cardSizeIn, clientInvocation, sessionEnv, streamReading, withAccountToken } from '../../ports/session.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { roleStampEnv } from '../../supervisor/heartbeat.js'
import { projectRoot } from '../../window/eddies-measure.js'
import { freshBaseProblem, freshBaseTask } from '../launch/tree-pr.js'
import { answerHandoffPath, ownerQuestionPath, refusedOwnerQuestionIn, roundGateOf, roundPrompt, unselectedWitnessPrompt, violationPrompt } from './answer-prompts.js'
import { answerCommitMessage, freshBaseGapOf } from './answer-publication.js'
import { answerQuestion, questionRule, startOverLineQuestion, unmergedQuestion, unresolvedImportRecord, writtenQuestionIn } from './answer-questions.js'
import { AnswerOutsideTouches, AnswerTreeScope } from './answer-tree-scope.js'
import { PREFIX } from './answerer-contract.js'
import { asksAboutRedCi, mergePrompt, unresolvedImportQuestion } from './duties/index.js'
import { atContextWarn, fittedStart, startsFreshAtWarn } from './duties/prompt.js'
import { WitnessUnselected } from './duties/tree.js'
import { missingProofsPrompt, proofsIn, proofsPath, unprovedFindings } from './finding-proofs.js'
import { readableLine, RoundTimer } from './round-timer.js'

export const ANSWER_BEAT_MS = 60_000

export function tokensOf(usage: Usage | null): number | null {
  if (usage === null)
    return null
  const counts = [usage.input, usage.output, usage.cacheWrite, usage.cached].filter(value => typeof value === 'number')
  return counts.length === 0 ? null : counts.reduce((sum, count) => sum + count, 0)
}

export const ANSWER_CHILD = 'answer'

export function answerConfinement(client: ClientAdapter): ReturnType<ClientAdapter['confinement']> {
  return client.confinement(policyOf('answer'))
}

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

export class CardTreeGone extends Error {
  constructor(card: CardSession) {
    super(`the card tree ${card.worktree} is gone`)
  }
}

const FIRST_STEP = ''
export const MERGE_STEP = '.merge'
const VIOLATION_STEP = '.violation'
const PROOFS_STEP = '.proofs'
const WITNESS_STEP = '.witness'

function lastTotals(results: readonly SessionReading[]): SessionReading[] {
  const withUsage = results.filter(result => result.usage !== null)
  return withUsage.filter(({ clientSession }, at) => clientSession === null || !withUsage.slice(at + 1).some(later => later.clientSession === clientSession))
}

function measuredOf(client: ClientAdapter, stdoutPaths: readonly string[]): { tokens?: number | null } {
  const results = stdoutPaths.map(stdoutPath => streamReading(client, stdoutPath)).filter(result => result.end !== 'missing')
  if (results.length === 0)
    return {}
  const counted = client.capabilities.usageAfterResume === 'total-of-the-thread' ? lastTotals(results) : results
  const counts = counted.map(result => tokensOf(result.usage)).filter((count): count is number => count !== null)
  return { tokens: counts.length === 0 ? null : counts.reduce((sum, count) => sum + count, 0) }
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

function questionAfter({ lease, card }: AnswerRequest, step: string): QuestionOrigin {
  return { id: `${lease.taskKey}:${lease.leaseGen}${step}`, card: lease.cardId, worktree: card.worktree }
}

interface RoundPlan {
  request: AnswerRequest
  prove: readonly string[]
  cardBody: string | null
  size: string | null
  resumed: boolean
  keepsHandoff: boolean
  session: string
  ownerQuestion: string
  proofs: string
  gate: ShiftGate
}

function planOf(dir: string, tools: AnswererTools, request: AnswerRequest): RoundPlan {
  const { card, lease, findingsToProve: prove = [] } = request
  const cardBody = tools.cardText(lease.cardId)
  const size = cardSizeIn(cardBody)
  const overspent = request.fresh !== true && (tools.overspent?.(card) ?? false)
  const atWarn = request.fresh !== true && !overspent && tools.available(card) && startsFreshAtWarn(tools, card.session, size)
  const resumed = request.fresh !== true && !overspent && tools.available(card) && !atWarn
  const session = resumed ? card.session : tools.newSession()
  return {
    request,
    prove,
    cardBody,
    size,
    resumed,
    keepsHandoff: request.fresh === true || atWarn || overspent,
    session,
    ownerQuestion: ownerQuestionPath(dir, session, lease.leaseGen),
    proofs: proofsPath(dir, session, lease.leaseGen),
    gate: roundGateOf(readShiftGate(card.worktree), tools.localHead?.(card) ?? null),
  }
}

function startOf(tools: AnswererTools, plan: RoundPlan): FittedStart {
  const { request, size } = plan
  const { card, lease } = request
  const ciLog = asksAboutRedCi(request.source) && lease.head !== null ? tools.ciLog?.(card, lease.head) : undefined
  if (!plan.keepsHandoff)
    rmSync(answerHandoffPath(card.worktree), { force: true })
  const promptWith = (diff?: string | null): string => roundPrompt(plan, ciLog, diff)
  if (plan.resumed)
    return { kind: 'fits', prompt: promptWith() }
  return fittedStart(promptWith, tools.diff?.(card), card.worktree, text => startContextOver(text, tools.contextWarn?.(size) ?? null, measuredOr(tools.startOverhead?.(card) ?? 0, 0)))
}

function overTheLine(tools: AnswererTools, { request, size, session, resumed, gate }: RoundPlan, tokens: number): Answered {
  const { card, lease } = request
  const detail = `${startOverLineDetail(lease.cardId, tokens, String(tools.contextWarn?.(size)), size)}${unmeasuredNote('the start overhead of the session before it', tools.startOverhead?.(card))}`
  return { session, resumed, before: tools.remoteHead(card), after: tools.remoteHead(card), owner: startOverLineQuestion(questionAfter(request, '.start'), detail), gate: gate.prepush }
}

class AnswerRound {
  private readonly stamp: RoleStamp
  private readonly pick: ModelPick
  private readonly sessionStamp: SessionStamp
  private readonly timer: RoundTimer
  private readonly scope: AnswerTreeScope
  private readonly before: string | null
  private readonly withdrawn = new AbortController()
  private readonly steps = [FIRST_STEP]
  private readonly widenedInConcept = new Set<string>()
  private noViolationFreePath = false

  constructor(private readonly dir: string, private readonly tools: AnswererTools, private readonly env: NodeJS.ProcessEnv, private readonly plan: RoundPlan, private readonly prompt: string) {
    const { request, ownerQuestion, proofs, gate, cardBody } = plan
    this.timer = new RoundTimer(tools.now, gate.prepush)
    this.stamp = roleStampOf('answer', factoryText)
    const { pick, stamp: sessionStamp } = pickedStartOf(tools.client, this.stamp)
    this.pick = pick
    this.sessionStamp = sessionStamp
    mkdirSync(dir, { recursive: true })
    rmSync(ownerQuestion, { force: true })
    rmSync(proofs, { force: true })
    this.before = tools.remoteHead(request.card)
    this.scope = new AnswerTreeScope(tools, request, cardBody, () => this.withdrawn.abort())
  }

  async answered(): Promise<Answered> {
    const { request, prove, cardBody, size, resumed, session, proofs, gate } = this.plan
    const { tools, timer, scope } = this
    try {
      const code = await this.run(resumed ? 'resume' : 'start', this.prompt, FIRST_STEP)
      if (code !== 0)
        throw new Error(`the answer session ${session} exited ${code}`)
      const kept = tools.pushPolicy?.(request.card) === 'none'
      const atLine = atContextWarn(tools, session, size)
      const green = atLine ? tools.greenGate?.(request.card, request.lease.cardId) ?? null : null
      const leftAtLine = leftAtContextLine(atLine, green !== null)
      const asked = this.ownerAfter(FIRST_STEP)
      const reasked = asked !== null || kept || atLine || this.unproved().length === 0 ? asked : await this.askedForProofs()
      const gateDecision = timer.decision()
      const offForm = timer.offFormGateCommands()
      const owner = reasked ?? (kept || leftAtLine || this.unproved().length > 0 || (gateDecision === null && green === null) ? null : await this.publish())
      const measured = measuredOf(tools.client, this.steps.map(step => this.stdoutOf(step)))
      return { session, resumed, atContextWarn: atLine, before: this.before, after: tools.remoteHead(request.card), owner, gateDecision, gate: gate.prepush, ...(offForm.length === 0 ? {} : { offFormGateCommands: offForm }), ...measured, input: { prompt: this.prompt, stamp: this.stamp, cardBody }, steps: timer.steps(), ...(this.widenedInConcept.size === 0 ? {} : { widenedInConcept: [...this.widenedInConcept] }), ...(this.noViolationFreePath ? { noViolationFreePath: true } : {}), ...(scope.removedProbes.size === 0 ? {} : { removedProbes: [...scope.removedProbes] }), ...(prove.length === 0 ? {} : { proofs: proofsIn(proofs, prove) }) }
    }
    finally {
      request.stepped?.(timer.steps())
    }
  }

  private unproved(): string[] {
    return unprovedFindings(this.plan.prove, proofsIn(this.plan.proofs, this.plan.prove))
  }

  private stepFile(step: string, suffix: string): string {
    return path.join(this.dir, `${this.plan.session}.${this.plan.request.lease.leaseGen}${step}${suffix}`)
  }

  private stdoutOf(step: string): string {
    return this.stepFile(step, '.out.jsonl')
  }

  private clientSession(): string | null {
    const { client } = this.tools
    return client.capabilities.identity === 'reported' ? this.steps.map(step => streamReading(client, this.stdoutOf(step)).clientSession).filter(thread => thread !== null).at(-1) ?? null : null
  }

  private invocationOf(kind: 'start' | 'resume', prompt: string, step: string): Invocation {
    const { request, session, gate, ownerQuestion, prove, proofs, cardBody } = this.plan
    return clientInvocation(this.tools.client, { kind, role: 'answer', session, clientSession: kind === 'resume' ? this.clientSession() : null, cwd: request.card.worktree, prompt, addDirs: [this.dir], pick: this.pick, policy: policyOf('answer', { gateCommands: gate.prepush, files: { 'question-file': ownerQuestion, ...(prove.length === 0 ? {} : { 'proofs-file': proofs }) }, tools: this.tools.cardTools?.(request.lease.cardId, cardBody) }) }, { fence: sessionFence({ output: this.stdoutOf(step) }) })
  }

  private beat(): void {
    const { request, session } = this.plan
    try {
      if (this.tools.held?.(request.lease) === false) {
        this.withdrawn.abort()
        return
      }
      this.tools.pulse?.(request.lease, session, this.sessionStamp)
    }
    catch (error) {
      console.error(missedAnswerBeatLine(session, error))
    }
  }

  private async spawnUnlessWithdrawn(invocation: Invocation, step: string): Promise<number> {
    const { tools, env, timer, scope, withdrawn } = this
    const { lease, card } = this.plan.request
    if (withdrawn.signal.aborted)
      return 1
    timer.spawning()
    try {
      const spawned = async (started?: (pid: number) => void): Promise<number> => tools.spawn({
        cwd: card.worktree,
        command: invocation.command,
        argv: invocation.args,
        stdoutPath: this.stdoutOf(step),
        stderrPath: this.stepFile(step, '.err.log'),
        env: { ...withAccountToken(sessionEnv(tools.client, env, lease.cardId, cardSessionOverlay(tools.client, projectRoot(env), env, this.plan.size)), env), ...roleStampEnv(this.sessionStamp), ...invocation.env },
        signal: withdrawn.signal,
        onLine: (line) => {
          const read = readableLine(tools.client, line)
          timer.line(read)
          scope.atTheEdit(read)
        },
        ...(started === undefined ? {} : { started }),
      })
      return await (tools.children?.around({ actor: lease.actor, taskKey: lease.taskKey, kind: ANSWER_CHILD, tree: card.worktree }, spawned) ?? spawned())
    }
    catch (error) {
      if (withdrawn.signal.aborted)
        return 1
      throw error
    }
  }

  private async run(kind: 'start' | 'resume', prompt: string, step: string): Promise<number> {
    const { request, session } = this.plan
    const invocation = this.invocationOf(kind, prompt, step)
    const code = await beatingWhileRunning(async () => this.spawnUnlessWithdrawn(invocation, step), () => this.beat(), ANSWER_BEAT_MS)
    if (this.withdrawn.signal.aborted)
      throw this.scope.editedOutside.length > 0 ? new AnswerOutsideTouches(request.lease, this.scope.editedOutside) : new AnswerWithdrawn(request.lease, session)
    const limit = waitWithNoFailureIn(session, streamReading(this.tools.client, this.stdoutOf(step)))
    if (limit !== null)
      throw limit
    return code
  }

  private async resumedFor(step: string, prompt: string): Promise<number> {
    this.steps.push(step)
    return this.run('resume', prompt, step)
  }

  private ownerAfter(step: string): SessionQuestion | null {
    const { request, ownerQuestion } = this.plan
    const raw = writtenQuestionIn(ownerQuestion) ?? refusedOwnerQuestionIn(this.tools.client, this.stdoutOf(step), ownerQuestion)
    return raw === null ? null : askedUnlessRetried(this.tools, request, answerQuestion(raw, questionAfter(request, step)), this.timer.greenGateOutput())
  }

  private async askedForProofs(): Promise<SessionQuestion | null> {
    await this.resumedFor(PROOFS_STEP, missingProofsPrompt(this.unproved(), this.plan.proofs))
    return this.ownerAfter(PROOFS_STEP)
  }

  private async withoutTheNewViolation(): Promise<SessionQuestion | null> {
    const { request, session, ownerQuestion } = this.plan
    if (!this.scope.droppedAGrownBaseline())
      return null
    const code = await this.resumedFor(VIOLATION_STEP, violationPrompt(request.lease, request.card, ownerQuestion))
    const owner = this.ownerAfter(VIOLATION_STEP)
    this.noViolationFreePath = owner !== null
    if (owner !== null)
      return owner
    if (code !== 0)
      throw new Error(`the answer session ${session} exited ${code} looking for a path without the new dependency violation`)
    return null
  }

  private async witnessesSelected(): Promise<SessionQuestion | null> {
    const { request, cardBody, ownerQuestion } = this.plan
    const unselected = this.tools.unselected?.(request.card, cardBody) ?? []
    if (unselected.length === 0)
      return null
    await this.resumedFor(WITNESS_STEP, unselectedWitnessPrompt(request.lease, request.card, unselected, ownerQuestion))
    const owner = this.ownerAfter(WITNESS_STEP)
    if (owner !== null)
      return owner
    const left = this.tools.unselected?.(request.card, cardBody) ?? []
    if (left.length > 0)
      throw new WitnessUnselected(left)
    return null
  }

  private importsUnresolved(): SessionQuestion | null {
    const { request } = this.plan
    const missing = unresolvedImportQuestion(request.card.worktree, this.scope.pending())
    return missing === null ? null : unresolvedImportRecord(questionAfter(request, '.imports'), missing)
  }

  private pushTree(): FreshBaseGap | null {
    const { tools, scope } = this
    const { lease, card } = this.plan.request
    scope.weightsTableRestored()
    const { followed, widened } = scope.followedOrRefused()
    if (widened.length > 0 && lease.pr !== null)
      tools.listWidened?.(lease.pr, widened)
    const gap = this.timer.pushing(() => freshBaseGapOf(() => tools.publish(card, answerCommitMessage(lease, [...scope.removedProbes]), lease)))
    if (gap === null && followed.length > 0)
      tools.followed?.(lease, followed)
    if (gap === null)
      widened.forEach(each => this.widenedInConcept.add(each.path))
    return gap
  }

  private async publish(): Promise<SessionQuestion | null> {
    const { request, ownerQuestion } = this.plan
    const { lease, card } = request
    const noPath = await this.withoutTheNewViolation() ?? await this.witnessesSelected() ?? this.importsUnresolved()
    if (noPath !== null)
      return noPath
    const gap = this.pushTree()
    if (gap === null)
      return null
    const merged = await this.resumedFor(MERGE_STEP, mergePrompt(lease, card, { problem: freshBaseProblem(gap), task: freshBaseTask(card.worktree, gap) }, questionRule(ownerQuestion)))
    const owner = this.ownerAfter(MERGE_STEP)
    if (owner !== null)
      return owner
    const unresolved = merged === 0 ? this.importsUnresolved() : null
    const left = unresolved !== null ? null : merged === 0 ? this.pushTree() : gap
    return left === null ? unresolved : unmergedQuestion(questionAfter(request, MERGE_STEP), card.branch, freshBaseProblem(left), left.files)
  }
}

function sessionAnswerer(dir: string, tools: AnswererTools, env: NodeJS.ProcessEnv = tools.env ?? {}): Answerer {
  return async (request) => {
    const plan = planOf(dir, tools, request)
    const start = startOf(tools, plan)
    if (start.kind === 'over')
      return overTheLine(tools, plan, start.tokens)
    return new AnswerRound(dir, tools, env, plan, start.prompt).answered()
  }
}
