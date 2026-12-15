import type { DatabaseSync } from 'node:sqlite'
import type { Priority } from '../../../src/card/parking.js'
import type { BusEvent } from '../../core/db.js'
import type { AfterFailure, Lease, LeaseOrder } from '../../core/lease.js'
import type { DetectionMode, NodeDeclaration, Scope, WaitStep } from '../../core/node.js'
import type { QueuedTask } from '../../core/queue.js'
import type { StoredEvent } from '../../core/stored.js'
import type { CardTreeTools } from '../../ports/card-tree.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { AnswerParts } from './answer-executor.js'
import type { Answerer, CardText } from './answerer.js'
import type { AnswerOutcome, TreePublishing } from './duties/index.js'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { cardToolsOf, parseParkingFile } from '../../../src/card/parking.js'
import { busCheckCatalog } from '../../ci/card-runs.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { defaultBusDir } from '../../core/bus-path.js'
import { busCardReads } from '../../core/bus-readings.js'
import { NOT_MINE, notMine } from '../../core/card-automaton.js'
import { bodyNotFoldedYet } from '../../core/card-bodies.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { defaultBusPath } from '../../core/db.js'
import { messageOf } from '../../core/errors.js'
import { EITHER_JOURNAL, events } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, MERGE_DONE, POLICY_DENIED, PR_CLOSED, PR_OBSERVED, PR_OPENED, REDUCED, REVIEW_RECORDED } from '../../core/events.js'
import { assertHeld, failTask, queuedCards, StaleLease, supersedeLease } from '../../core/lease.js'
import { Node, runNode, UNDERSTOOD_NOW } from '../../core/node.js'
import { treeReportPath } from '../../core/places.js'
import { headOf } from '../../core/pr-readings.js'
import { byKey as taskByKey } from '../../core/tasks-query.js'
import { cardContract } from '../../intake/card-contract.js'
import { OWNER_MERGES } from '../../policy/policy.js'
import { loadedCodeSha } from '../../ports/git.js'
import { realIsolationReader } from '../../ports/isolation.js'
import { clientCwdsOf } from '../../ports/process-table.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { liveSessionIn } from '../../ports/session-liveness.js'
import { CARD_SESSION_SANDBOX } from '../../ports/shift-settings.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { launchDirOf, restoreReport, savedReportOf, treeHoldsACommit, treePrOfThisBuild, treePrPublisher } from '../../ports/tree-publish.js'
import { answerParts, cardAllowances, cardBodiesAt, cardBusOfTheBus, clientAdapterOfTheBus, composeBus, nodeLiveness, nodeSupply, windowDecisionOfTheBus } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { answerCandidates } from './answer-candidates.js'
import { AnswerExecutor } from './answer-executor.js'
import { answerSourceOf } from './answer-source.js'
import { claudeAnswerer, PREFIX, realAnswererTools } from './answerer.js'

const ANSWERS_DIR = path.join(defaultBusDir(), 'answers')

export const ANSWER_ON = [REDUCED, PR_OBSERVED, PR_CLOSED, PR_OPENED, REVIEW_RECORDED, CARD_STOPPED, CARD_ANSWERED, CARD_STARTED, CARD_ADMITTED, DECISION_RECORDED, MERGE_DONE] as const

export const ANSWER_NODE: NodeDeclaration = { kind: 'answer', on: ANSWER_ON, understands: UNDERSTOOD_NOW }

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED, DECISION_RECORDED, MERGE_DONE])
const SCOPED_BY_PR_ON: ReadonlySet<string> = new Set([PR_OBSERVED, PR_CLOSED, REVIEW_RECORDED])

export function priorityOf(cardText: CardText, cardId: number): Priority | null {
  const text = cardText(cardId)
  if (text === null)
    return null
  const parsed = parseParkingFile(`${cardId}.md`, text)
  return parsed.kind === 'parked' ? parsed.parked.priority : null
}

export function answerLeaseOrder(db: DatabaseSync, cardText: CardText): LeaseOrder {
  return { onePerCard: true, firstCards: queuedCards(db, 'answer').filter(cardId => priorityOf(cardText, cardId) === 'p0') }
}

export interface NotMineDenial {
  kind: 'technical'
  reason: typeof NOT_MINE
  detail: string
}

export interface StaleHeadDenial {
  kind: 'technical'
  reason: typeof STALE_ANSWER_HEAD
  detail: string
}

export const STALE_ANSWER_HEAD = 'stale_head'

function pullRequestHeadPastTheAnswer(db: DatabaseSync, taskKey: string): string | null {
  const task = taskByKey(db, taskKey)
  if (task === null || task.queue !== 'answer' || task.head === null || task.pr === null)
    return null
  const head = headOf(db, task.pr)
  return head !== null && head !== task.head ? head : null
}

export const VERDICT_NOT_RECORDED = 'verdict_not_recorded'
export const AMEND_NOT_FOLDED = 'amend_not_folded'

const CHANGES_VERDICT = 'changes'

function changesRecordedOnHead(db: DatabaseSync, cardId: number, head: string | null): boolean {
  return head !== null && events(db, { types: [REVIEW_RECORDED], card: cardId, head, legacy: EITHER_JOURNAL }).some(review => review.data?.verdict === CHANGES_VERDICT)
}

export type AnswerStep = AnswerOutcome | WaitStep | { kind: 'denied', taskKey: string, denial: NotMineDenial | StaleHeadDenial, next: AfterFailure } | { kind: 'faulted', taskKey: string, detail: string }

export interface AnswerNodeParts {
  db: DatabaseSync
  answerer: Answerer
  ownerMerges: () => string
  clock: () => Date
  session: string
  cardText: CardText
  mode: DetectionMode
  env: NodeJS.ProcessEnv
  silentMs: number
  trees?: CardTreeTools
  isolation?: IsolationReader
  prompts?: string
  publishing?: TreePublishing
  pushPolicy?: AnswerParts['pushPolicy']
  liveSession: AnswerParts['liveSession']
  allowances?: AnswerParts['allowances']
  windowDecision?: AnswerParts['windowDecision']
}

export function treePublishing(treePr: string, launchDir: string, env: NodeJS.ProcessEnv): TreePublishing {
  const publish = treePrPublisher(treePr, launchDir, env)
  return {
    committed: card => treeHoldsACommit(card.worktree, `origin/${MAIN_BRANCH}`),
    publish: (card, cardId) => {
      if (!existsSync(treeReportPath(card.worktree)))
        restoreReport(savedReportOf(launchDir, cardId), card.worktree)
      publish(card.worktree, cardId)
    },
  }
}

function scopeOf(event: StoredEvent): Scope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  if (SCOPED_BY_PR_ON.has(event.type))
    return { pr: event.pr ?? undefined }
  return { cardId: event.card_id ?? undefined }
}

function inScope(task: QueuedTask, scope: Scope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export class AnswerNode extends Node<AnswerStep> {
  private readonly executor: AnswerExecutor

  constructor(private readonly answerParts: AnswerNodeParts) {
    super('answer', { db: answerParts.db, clock: answerParts.clock, session: answerParts.session, mode: answerParts.mode, env: answerParts.env, silentMs: answerParts.silentMs, supply: nodeSupply() })
    this.executor = new AnswerExecutor({ ...answerParts, cards: { ...this.suppliedCards, busOf: cardBusOfTheBus } })
    this.declare(ANSWER_NODE, scopeOf)
  }

  protected candidates(scope: Scope = {}): QueuedTask[] {
    return answerCandidates(this.db, this.ts(), answerParts()).filter(task => inScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
    return answerCandidates(this.db, ts, answerParts())
  }

  protected override leaseOrder(): LeaseOrder {
    return answerLeaseOrder(this.db, this.answerParts.cardText)
  }

  private withdrawnIfNotMine(lease: Lease): AnswerStep | null {
    try {
      assertHeld(this.db, lease)
      const detail = notMine(cardContract(this.db, cardReadsOf(this.db, busCardReads(this.db)), lease.cardId), 'answer')
      if (detail === null)
        return null
      const denial: NotMineDenial = { kind: 'technical', reason: NOT_MINE, detail }
      const ts = this.ts()
      const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'answer', ...denial }, legacy: false }
      const next = failTask(this.db, this.supply.cards, ts, lease, { reason: NOT_MINE, withdraw: true }, this.answerParts.silentMs, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next }
    }
    catch (error) {
      if (error instanceof StaleLease)
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private supersededOnAStaleHead(lease: Lease): AnswerStep | null {
    const head = pullRequestHeadPastTheAnswer(this.db, lease.taskKey)
    if (head === null)
      return null
    const denial: StaleHeadDenial = { kind: 'technical', reason: STALE_ANSWER_HEAD, detail: `pull request #${lease.pr} moved from ${lease.head} to ${head} before this answer ran; no session runs on the old head and no review round is spent` }
    const ts = this.ts()
    const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'answer', ...denial }, legacy: false }
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: supersedeLease(this.db, this.supply.cards, ts, lease, [event]) }
  }

  private verdictNotRecordedYet(lease: Lease): boolean {
    return answerSourceOf(this.db, lease)?.kind === 'changes' && !changesRecordedOnHead(this.db, lease.cardId, lease.head)
  }

  private waitingForTheVerdict(lease: Lease): AnswerStep | null {
    return this.verdictNotRecordedYet(lease) ? this.waitOn(lease, VERDICT_NOT_RECORDED, new Date(this.answerParts.clock().getTime() + this.supply.cadence.tickMs).toISOString()) : null
  }

  private waitingForTheAmend(lease: Lease): AnswerStep | null {
    return bodyNotFoldedYet(BUS_CONTRACT, this.db, lease.cardId) ? this.waitOn(lease, AMEND_NOT_FOLDED, new Date(this.answerParts.clock().getTime() + this.supply.cadence.tickMs).toISOString()) : null
  }

  protected async handle(lease: Lease): Promise<AnswerStep> {
    try {
      return this.withdrawnIfNotMine(lease) ?? this.supersededOnAStaleHead(lease) ?? this.waitingForTheAmend(lease) ?? this.waitingForTheVerdict(lease) ?? await this.executor.answer(lease)
    }
    catch (error) {
      const detail = messageOf(error)
      console.error(`${PREFIX}${this.actor}: the round on ${lease.taskKey} threw, its lease lapses and is expired as a failure; the other slots go on: ${detail}`)
      return { kind: 'faulted', taskKey: lease.taskKey, detail }
    }
  }

  protected override stepLine(step: AnswerStep): string | null {
    if (step.kind === 'answered')
      return `${step.taskKey}: answered in ${step.resumed ? 'the card session' : 'a new session'} ${step.session}; the head is ${step.head}`
    if (step.kind === 'published')
      return `${step.taskKey}: the session ${step.session} left a committed tree with no pull request; tree-pr opened PR #${step.pr}`
    if (step.kind === 'stopped')
      return `${step.taskKey}: card.stopped (${step.reason}): ${step.detail}`
    if (step.kind === 'decided')
      return `${step.taskKey}: decided under shard ${step.shard}, the card goes on: ${step.question}`
    if (step.kind === 'denied')
      return `${step.taskKey}: denied (${step.denial.kind}, ${step.denial.reason}): ${step.denial.detail}; the task is ${step.next}`
    if (step.kind === 'faulted')
      return null
    return super.stepLine(step)
  }
}

export interface AnswerRun {
  busPath: string
  answerer: Answerer
  ownerMerges: () => string
  cardText: CardText
  session: string
  pause: (ms: number) => Promise<unknown>
  isolation: IsolationReader
  publishing?: TreePublishing
  pushPolicy?: AnswerParts['pushPolicy']
  liveSession: AnswerParts['liveSession']
}

export function answerNodeOf(run: AnswerRun, bus: DatabaseSync, mode: DetectionMode): AnswerNode {
  const db = composeBus(bus)
  return new AnswerNode({ ...nodeLiveness(), db, answerer: run.answerer, ownerMerges: run.ownerMerges, cardText: run.cardText, clock: () => new Date(), session: run.session, mode, env: process.env, isolation: run.isolation, prompts: promptsDirOf(run.busPath), publishing: run.publishing, pushPolicy: run.pushPolicy, liveSession: run.liveSession, allowances: cardAllowances(db), windowDecision: windowDecisionOfTheBus })
}

export async function runAnswerWorker(argv: string[], run: AnswerRun): Promise<number> {
  return runNode(argv, 'answer', run.busPath, (db, mode) => answerNodeOf(run, db, mode), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

async function main(): Promise<number> {
  const cwd = process.cwd()
  const busPath = defaultBusPath()
  const client = clientAdapterOfTheBus()
  const cardText = cardBodiesAt(busPath)
  const tools = realAnswererTools(client, busPath, cardText)
  const cwds = clientCwdsOf(client.processes)
  return runAnswerWorker(process.argv.slice(2), {
    busPath,
    answerer: claudeAnswerer(ANSWERS_DIR, {
      ...tools,
      cardTools: (cardId, cardBody) => cardToolsOf(`${cardId}.md`, cardBody),
      greenGate: (card, cardId) => greenGateOfCard(card.worktree, cardId, BUS_CONTRACT, busPath),
      catalog: () => busCheckCatalog(BUS_CONTRACT, busPath),
    }),
    pushPolicy: tools.pushPolicy,
    liveSession: card => liveSessionIn(card, cwds),
    ownerMerges: () => readFileSync(path.join(cwd, OWNER_MERGES), 'utf8'),
    cardText,
    session: randomUUID(),
    pause: sleep,
    isolation: realIsolationReader(process.env, cwd, client.processes.isolationCommand(), { sandbox: CARD_SESSION_SANDBOX }),
    publishing: treePublishing(treePrOfThisBuild(cwd), launchDirOf(os.homedir(), busPath), process.env),
  })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
