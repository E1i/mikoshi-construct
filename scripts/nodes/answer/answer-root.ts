import type { BusEventDraft as BusEvent } from '../../core/ports/bus-contract.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { ClientAdapter, Refusal } from '../../ports/client/contract.js'
import type { AnswerLeaseOrder, AnswerNodeParts, AnswerRun, AnswerScope, AnswerStep, NotMineDenial, StaleHeadDenial } from './answer-worker.js'
import type { CardText } from './answerer-contract.js'
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { busCheckCatalog } from '../../ci/card-runs.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { NOT_MINE, notMine } from '../../core/card/card-automaton.js'
import { bodyNotFoldedYet } from '../../core/card/card-bodies.js'
import { closedWaitIds } from '../../core/card/card-reads.js'
import { POLICY_DENIED } from '../../core/events/events.js'
import { defaultBusDir, defaultBusPath } from '../../core/layout/bus-path.js'
import { messageOf } from '../../core/layout/errors.js'
import { headOf } from '../../core/pr/pr-readings.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { answerRoundsOf } from '../../core/repositories/answer-repository.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { OWNER_MERGES } from '../../policy/policy.js'
import { activeDecisionsShard } from '../../policy/shards.js'
import { clientReadAtEachUse, clientRefusalOf, openedClient } from '../../ports/client/index.js'
import { loadedCodeSha } from '../../ports/git.js'
import { realIsolationReader } from '../../ports/isolation.js'
import { clientCwdsOf, StoredProcessTable } from '../../ports/process-table.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { liveSessionIn } from '../../ports/session-liveness.js'
import { CARD_SESSION_SANDBOX } from '../../ports/shift-settings.js'
import { launchDirOf, treePrOfThisBuild } from '../../ports/tree-publish.js'
import { ANSWER_BUS, answerParts, cardAllowances, cardBodiesAt, cardBusOfTheBus, clientAdapterOfTheBus, clientProcessesOfTheBus, composeBus, nodeLiveness, nodeSupply, rulesOf, windowDecisionOfTheBus } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { ANSWER_NODE } from '../node-rows.js'
import { answerCandidates } from './answer-candidates.js'
import { AnswerExecutor } from './answer-executor.js'
import { answerSourceOf } from './answer-source.js'
import { AMEND_NOT_FOLDED, answerLeaseOrderAmong, answerScopeOf, answerStepLine, inAnswerScope, STALE_ANSWER_HEAD, treePublishing, VERDICT_NOT_RECORDED } from './answer-worker.js'
import { PREFIX } from './answerer-contract.js'
import { realAnswererTools } from './answerer-tools.js'
import { claudeAnswerer } from './answerer.js'
import { realCardTrees } from './card-tree.js'

const ANSWERS_DIR = path.join(defaultBusDir(), 'answers')

type Connection = Parameters<typeof ANSWER_BUS.answers>[0]
type NodeParts = ConstructorParameters<typeof ANSWER_BUS.Node>[1]
type NodeRepository = NodeParts['repository']
type DetectionMode = NodeParts['mode']
type SuppliedCards = Parameters<typeof ANSWER_BUS.failTask>[1]
type Lease = Parameters<ReturnType<typeof nodeSupply>['refuses']>[1]
type QueuedTask = Parameters<typeof ANSWER_BUS.keyOf>[0]

export { ANSWER_NODE }

interface RefusesTheClient {
  clientRefusal?: () => string | null
}

export interface AnswerRunOnTheBus extends AnswerRun, RefusesTheClient {}

export interface AnswerNodeOnTheBus extends AnswerNodeParts, RefusesTheClient {
  db: Connection
}

export function answerLeaseOrder(db: Connection, cardText: CardText): AnswerLeaseOrder {
  return answerLeaseOrderAmong(ANSWER_BUS.queuedAnswerCards(db), cardText)
}

function answerTasksOn(db: Connection, ts: string): ReturnType<typeof answerCandidates> {
  const parts = answerParts()
  return answerCandidates(parts.answers(db), ts, parts)
}

function pullRequestHeadPastTheAnswer(db: Connection, taskKey: string): string | null {
  const task = ANSWER_BUS.taskOf(db, taskKey)
  if (task === null || task.queue !== 'answer' || task.head === null || task.pr === null)
    return null
  const head = headOf(db, task.pr)
  return head !== null && head !== task.head ? head : null
}

function answerBindingsOf(db: Connection, cards: SuppliedCards, { cardText, silentMs }: Pick<AnswerNodeParts, 'cardText' | 'silentMs'>) {
  return {
    tasksAt: (ts: string) => answerTasksOn(db, ts),
    leaseOrder: () => answerLeaseOrder(db, cardText),
    assertHeld: (lease: Lease) => ANSWER_BUS.assertHeld(db, lease),
    notMine: (cardId: number) => notMine(cardContract(cardBodyReadsOf(db), ANSWER_BUS.cardsOf(db), cardId), 'answer'),
    withdraw: (ts: string, lease: Lease, reason: string, context: BusEvent[]) => ANSWER_BUS.failTask(db, cards, ts, lease, { reason, withdraw: true }, silentMs, context),
    headPastTheAnswer: (taskKey: string) => pullRequestHeadPastTheAnswer(db, taskKey),
    supersede: (ts: string, lease: Lease, context: BusEvent[]) => ANSWER_BUS.supersedeLease(db, cards, ts, lease, context),
    bodyNotFoldedYet: (cardId: number) => bodyNotFoldedYet(ANSWER_BUS, db, cardId),
  }
}

const { Node } = ANSWER_BUS

export class AnswerNode extends Node<AnswerStep> {
  private readonly answerParts: AnswerNodeParts
  private readonly answers: AnswerRounds
  private readonly bindings: ReturnType<typeof answerBindingsOf>
  private readonly executor: AnswerExecutor

  constructor({ db, ...answerParts }: AnswerNodeOnTheBus, repository: NodeRepository) {
    super('answer', { repository, clock: answerParts.clock, session: answerParts.session, mode: answerParts.mode, env: answerParts.env, silentMs: answerParts.silentMs, supply: nodeSupply() })
    this.answerParts = answerParts
    this.answers = answerRoundsOf(db, { cards: { bus: ANSWER_BUS, ...this.suppliedCards, busOf: cardBusOfTheBus }, decisionsShardAt: (on, now) => activeDecisionsShard(rulesOf(on), now) })
    this.bindings = answerBindingsOf(db, this.suppliedCards, answerParts)
    this.executor = new AnswerExecutor({ ...answerParts, answers: this.answers, trees: answerParts.trees ?? realCardTrees(ANSWER_BUS.cardTree, process.env, Date.now) })
    this.declare(ANSWER_NODE, answerScopeOf)
  }

  protected candidates(scope: AnswerScope = {}): QueuedTask[] {
    return this.bindings.tasksAt(this.ts()).filter(task => inAnswerScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
    return this.bindings.tasksAt(ts)
  }

  protected override leaseOrder(): AnswerLeaseOrder {
    return this.bindings.leaseOrder()
  }

  private withdrawnIfNotMine(lease: Lease): AnswerStep | null {
    try {
      this.bindings.assertHeld(lease)
      const detail = this.bindings.notMine(lease.cardId)
      if (detail === null)
        return null
      const denial: NotMineDenial = { kind: 'technical', reason: NOT_MINE, detail }
      const ts = this.ts()
      const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'answer', ...denial }, legacy: false }
      const next = this.bindings.withdraw(ts, lease, NOT_MINE, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next }
    }
    catch (error) {
      if (ANSWER_BUS.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private supersededOnAStaleHead(lease: Lease): AnswerStep | null {
    const head = this.bindings.headPastTheAnswer(lease.taskKey)
    if (head === null)
      return null
    const denial: StaleHeadDenial = { kind: 'technical', reason: STALE_ANSWER_HEAD, detail: `pull request #${lease.pr} moved from ${lease.head} to ${head} before this answer ran; no session runs on the old head and no review round is spent` }
    const ts = this.ts()
    const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'answer', ...denial }, legacy: false }
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: this.bindings.supersede(ts, lease, [event]) }
  }

  private verdictNotRecordedYet(lease: Lease): boolean {
    return answerSourceOf(this.answers, lease, this.answerParts.clock())?.kind === 'changes' && !this.answers.changesRecordedOn(lease.cardId, lease.head)
  }

  private untilTheNextTick(): string {
    return new Date(this.answerParts.clock().getTime() + this.supply.cadence.tickMs).toISOString()
  }

  private waitingForTheVerdict(lease: Lease): AnswerStep | null {
    return this.verdictNotRecordedYet(lease) ? this.delayOn(lease, VERDICT_NOT_RECORDED, this.untilTheNextTick()) : null
  }

  private waitingForTheAmend(lease: Lease): AnswerStep | null {
    return this.bindings.bodyNotFoldedYet(lease.cardId) ? this.delayOn(lease, AMEND_NOT_FOLDED, this.untilTheNextTick()) : null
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
    if (step.kind === 'faulted')
      return null
    return answerStepLine(step) ?? super.stepLine(step)
  }
}

export function answerNodeOf(run: AnswerRunOnTheBus, bus: Connection, mode: DetectionMode, repository: NodeRepository): AnswerNode {
  const db = composeBus(bus)
  return new AnswerNode({ ...nodeLiveness(), db, answerer: run.answerer, ownerMerges: run.ownerMerges, cardText: run.cardText, clock: () => new Date(), session: run.session, mode, env: process.env, isolation: run.isolation, clientRefusal: run.clientRefusal, prompts: promptsDirOf(run.busPath), publishing: run.publishing?.(ask => void ANSWER_BUS.openOwnerWait(db, closedWaitIds(db), new Date().toISOString(), `worker:answer:${run.session}`, { ...ask, lift: ask.lift })), pushPolicy: run.pushPolicy, liveSession: run.liveSession, allowances: cardAllowances(db), windowDecision: windowDecisionOfTheBus }, repository)
}

export async function runAnswerWorker(argv: string[], run: AnswerRunOnTheBus): Promise<number> {
  return ANSWER_BUS.runNode(argv, 'answer', run.busPath, (db, mode, repository) => answerNodeOf(run, db, mode, repository), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

const answerClient = (): ClientAdapter | Refusal => clientAdapterOfTheBus('answer')

export function answerRunOfTheBus(busPath: string, cwd: string): AnswerRunOnTheBus {
  const cardText = cardBodiesAt(busPath)
  const tools = realAnswererTools(ANSWER_BUS, clientReadAtEachUse(answerClient), busPath, cardText, process.env, new StoredProcessTable(machineProcesses()), () => new Date())
  const cwds = clientCwdsOf(clientProcessesOfTheBus())
  const catalogs = checkCatalogsOf(ANSWER_BUS)
  return {
    busPath,
    answerer: async request => claudeAnswerer(ANSWERS_DIR, {
      ...tools,
      client: openedClient(answerClient),
      greenGate: (card, cardId) => greenGateOfCard(card.worktree, cardId, catalogs, busPath),
      catalog: () => busCheckCatalog(catalogs, busPath),
    })(request),
    pushPolicy: tools.pushPolicy,
    liveSession: card => liveSessionIn(card, cwds),
    ownerMerges: () => readFileSync(path.join(cwd, OWNER_MERGES), 'utf8'),
    cardText,
    session: randomUUID(),
    pause: sleep,
    isolation: () => realIsolationReader(process.env, cwd, openedClient(answerClient).processes.isolationCommand(), { sandbox: CARD_SESSION_SANDBOX })(),
    clientRefusal: () => clientRefusalOf(answerClient),
    publishing: waits => treePublishing(treePrOfThisBuild(cwd), launchDirOf(os.homedir(), busPath), process.env, waits),
  }
}

async function main(): Promise<number> {
  return runAnswerWorker(process.argv.slice(2), answerRunOfTheBus(defaultBusPath(), process.cwd()))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  process.exitCode = await main()
}
