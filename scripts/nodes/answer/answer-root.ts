import type { BusEventDraft as BusEvent } from '../../core/bus-contract.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { AnswerLeaseOrder, AnswerNodeParts, AnswerRun, AnswerScope, AnswerStep, NotMineDenial, StaleHeadDenial } from './answer-worker.js'
import type { CardText } from './answerer-contract.js'
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { cardToolsOf } from '../../../src/card/parking.js'
import { busCheckCatalog } from '../../ci/card-runs.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { defaultBusDir, defaultBusPath } from '../../core/bus-path.js'
import { NOT_MINE, notMine } from '../../core/card-automaton.js'
import { bodyNotFoldedYet } from '../../core/card-bodies.js'
import { closedWaitIds } from '../../core/card-reads.js'
import { messageOf } from '../../core/errors.js'
import { POLICY_DENIED } from '../../core/events.js'
import { machineProcesses } from '../../core/machine-sessions.js'
import { headOf } from '../../core/pr-readings.js'
import { answerRoundsOf } from '../../core/repositories/answer-repository.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { OWNER_MERGES } from '../../policy/policy.js'
import { activeDecisionsShard } from '../../policy/shards.js'
import { realCardTrees } from '../../ports/card-tree.js'
import { loadedCodeSha } from '../../ports/git.js'
import { realIsolationReader } from '../../ports/isolation.js'
import { clientCwdsOf, StoredProcessTable } from '../../ports/process-table.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { liveSessionIn } from '../../ports/session-liveness.js'
import { CARD_SESSION_SANDBOX } from '../../ports/shift-settings.js'
import { launchDirOf, treePrOfThisBuild } from '../../ports/tree-publish.js'
import { ANSWER_BUS, answerParts, cardAllowances, cardBodiesAt, cardBusOfTheBus, clientAdapterOfTheBus, composeBus, nodeLiveness, nodeSupply, rulesOf, windowDecisionOfTheBus } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { ANSWER_NODE } from '../node-rows.js'
import { answerCandidates } from './answer-candidates.js'
import { AnswerExecutor } from './answer-executor.js'
import { answerSourceOf } from './answer-source.js'
import { AMEND_NOT_FOLDED, answerLeaseOrderAmong, answerScopeOf, answerStepLine, inAnswerScope, STALE_ANSWER_HEAD, treePublishing, VERDICT_NOT_RECORDED } from './answer-worker.js'
import { PREFIX } from './answerer-contract.js'
import { realAnswererTools } from './answerer-tools.js'
import { claudeAnswerer } from './answerer.js'

const ANSWERS_DIR = path.join(defaultBusDir(), 'answers')

type Connection = Parameters<typeof ANSWER_BUS.answers>[0]
type NodeParts = ConstructorParameters<typeof ANSWER_BUS.Node>[1]
type NodeRepository = NodeParts['repository']
type DetectionMode = NodeParts['mode']
type SuppliedCards = Parameters<typeof ANSWER_BUS.failTask>[1]
type Lease = Parameters<ReturnType<typeof nodeSupply>['refuses']>[1]
type QueuedTask = Parameters<typeof ANSWER_BUS.keyOf>[0]

export { ANSWER_NODE }

export interface AnswerNodeOnTheBus extends AnswerNodeParts {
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
    this.executor = new AnswerExecutor({ ...answerParts, answers: this.answers, trees: answerParts.trees ?? realCardTrees(ANSWER_BUS.cardTree) })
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
    return this.verdictNotRecordedYet(lease) ? this.waitOn(lease, VERDICT_NOT_RECORDED, this.untilTheNextTick()) : null
  }

  private waitingForTheAmend(lease: Lease): AnswerStep | null {
    return this.bindings.bodyNotFoldedYet(lease.cardId) ? this.waitOn(lease, AMEND_NOT_FOLDED, this.untilTheNextTick()) : null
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

export function answerNodeOf(run: AnswerRun, bus: Connection, mode: DetectionMode, repository: NodeRepository): AnswerNode {
  const db = composeBus(bus)
  return new AnswerNode({ ...nodeLiveness(), db, answerer: run.answerer, ownerMerges: run.ownerMerges, cardText: run.cardText, clock: () => new Date(), session: run.session, mode, env: process.env, isolation: run.isolation, prompts: promptsDirOf(run.busPath), publishing: run.publishing?.(ask => void ANSWER_BUS.openOwnerWait(db, closedWaitIds(db), new Date().toISOString(), `worker:answer:${run.session}`, { ...ask, lift: ask.lift })), pushPolicy: run.pushPolicy, liveSession: run.liveSession, allowances: cardAllowances(db), windowDecision: windowDecisionOfTheBus }, repository)
}

export async function runAnswerWorker(argv: string[], run: AnswerRun): Promise<number> {
  return ANSWER_BUS.runNode(argv, 'answer', run.busPath, (db, mode, repository) => answerNodeOf(run, db, mode, repository), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

async function main(): Promise<number> {
  const cwd = process.cwd()
  const busPath = defaultBusPath()
  const client = clientAdapterOfTheBus()
  const cardText = cardBodiesAt(busPath)
  const tools = realAnswererTools(ANSWER_BUS, client, busPath, cardText, process.env, new StoredProcessTable(machineProcesses()), () => new Date())
  const cwds = clientCwdsOf(client.processes)
  const catalogs = checkCatalogsOf(ANSWER_BUS)
  return runAnswerWorker(process.argv.slice(2), {
    busPath,
    answerer: claudeAnswerer(ANSWERS_DIR, {
      ...tools,
      cardTools: (cardId, cardBody) => cardToolsOf(`${cardId}.md`, cardBody),
      greenGate: (card, cardId) => greenGateOfCard(card.worktree, cardId, catalogs, busPath),
      catalog: () => busCheckCatalog(catalogs, busPath),
    }),
    pushPolicy: tools.pushPolicy,
    liveSession: card => liveSessionIn(card, cwds),
    ownerMerges: () => readFileSync(path.join(cwd, OWNER_MERGES), 'utf8'),
    cardText,
    session: randomUUID(),
    pause: sleep,
    isolation: realIsolationReader(process.env, cwd, client.processes.isolationCommand(), { sandbox: CARD_SESSION_SANDBOX }),
    publishing: waits => treePublishing(treePrOfThisBuild(cwd), launchDirOf(os.homedir(), busPath), process.env, waits),
  })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env)
  process.exitCode = await main()
}
