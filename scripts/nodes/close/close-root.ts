import type { Lease } from '../../core/lease.js'
import type { DetectionMode, Scope } from '../../core/node.js'
import type { QueuedTask } from '../../core/queue.js'
import type { CloseRepository } from '../../core/repositories/close-repository.js'
import type { CloseRepositories } from './close-executor.js'
import type { CloseBusConnection, CloseNodeParts, CloseRun, CloseStep } from './close-worker.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { defaultBusPath } from '../../core/db.js'
import { busDirOf } from '../../core/layout/bus-path.js'
import { Node, prefixOf, runNode } from '../../core/node.js'
import { answerCardBodyOf, cardBodyShaOfCard } from '../../core/queue.js'
import { answerCardReadsOf } from '../../core/repositories/answer-repository.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { closeBusFileOf, closeRepositoryOf } from '../../core/repositories/close-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { closeWitnessDenial } from '../../policy/witness-denial.js'
import { loadedCodeSha } from '../../ports/git.js'
import { failureOf } from '../../ports/prepare-tree.js'
import { clientCwdsOf } from '../../ports/process-table.js'
import { clientProcessesOfTheBus, CLOSE_BUS, closeCandidatesOfTheBus, nodeLiveness, nodeSupply, rulesOf } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { cardSessionOf } from '../answer/answer-source.js'
import { CLOSE_NODE } from '../node-rows.js'
import { alarmOverBudget, HOME_BUDGET_BYTES, recordFreedArtifacts, sweepArtifacts } from './artifact-lifetimes.js'
import { CloseExecutor } from './close-executor.js'
import { closeScopeOf, closingVerification, HOME_MEASURED_EVERY_MS, inCloseScope } from './close-worker.js'
import { cardTreeSweep, gitWorktrees, recordEndedTrees } from './ended-card-trees.js'

type NodeRepository = ConstructorParameters<typeof Node>[1]['repository']

export const PREFIX = prefixOf('close')

export { CLOSE_NODE }

export function closeRepositoriesOf(db: CloseBusConnection): CloseRepositories {
  const reads = cardReadsOf(db, CLOSE_BUS.cardJournal(db))
  return {
    closes: closeRepositoryOf(db, CLOSE_BUS),
    cards: {
      contractOf: cardId => cardContract(cardBodyReadsOf(db), reads, cardId),
      sessionOf: cardId => cardSessionOf(answerCardReadsOf(db, CLOSE_BUS), cardId),
      witnessDenial: (cardId, pr, head) => closeWitnessDenial(rulesOf(db), cardId, pr, head),
    },
  }
}

function closeTasksOn(db: CloseBusConnection, closes: CloseRepository, ts: string): QueuedTask[] {
  return [...closeCandidatesOfTheBus(db, ts), ...probeCandidates(db, closes)]
}

function probeCandidates(db: CloseBusConnection, closes: CloseRepository): QueuedTask[] {
  return closes.probesToClose().map(cardId => reportCloseTask(db, closes, cardId))
}

function reportCloseTask(db: CloseBusConnection, closes: CloseRepository, cardId: number): QueuedTask {
  const cardBody = closes.cardClosed(cardId) ? answerCardBodyOf({ card_body: cardBodyShaOfCard(db, cardId) }) : undefined
  return cardBody === undefined ? { queue: 'close', cardId } : { queue: 'close', cardId, cardBody }
}

export class CloseNode extends Node<CloseStep> {
  private readonly closeParts: Omit<CloseNodeParts, 'db'>
  private readonly closes: CloseRepository
  private readonly tasksAt: (ts: string) => QueuedTask[]
  private readonly executor: CloseExecutor
  private homeMeasuredAt: number | null = null

  constructor({ db, ...closeParts }: CloseNodeParts, repository: NodeRepository) {
    super('close', { repository, clock: closeParts.clock, session: closeParts.session, mode: closeParts.mode, env: closeParts.env, silentMs: closeParts.silentMs, supply: nodeSupply() })
    const repositories = closeRepositoriesOf(db)
    this.closeParts = closeParts
    this.closes = repositories.closes
    this.tasksAt = ts => closeTasksOn(db, repositories.closes, ts)
    this.executor = new CloseExecutor({ ...repositories, transitions: this.suppliedCards, reported: closeParts.reported, clock: closeParts.clock, parking: closeParts.parking, silentMs: closeParts.silentMs, trees: closeParts.trees, cwds: closeParts.cwds, mergeDiff: closeParts.mergeDiff })
    this.declare(CLOSE_NODE, closeScopeOf)
  }

  freeEndedTrees(): void {
    if (this.closeParts.endedTrees === undefined)
      return
    try {
      recordEndedTrees(this.closes, this.actor, this.ts(), this.closeParts.endedTrees())
    }
    catch (error) {
      console.error(`${PREFIX}the pass over ended cards' trees failed, the close goes on: ${failureOf(error)}`)
    }
  }

  freeEndedArtifacts(): void {
    if (this.closeParts.artifacts === undefined)
      return
    try {
      recordFreedArtifacts(this.closes, this.actor, this.ts(), this.closeParts.artifacts())
    }
    catch (error) {
      console.error(`${PREFIX}the pass over ended artifacts failed, the close goes on: ${failureOf(error)}`)
    }
  }

  measureHome(): void {
    const home = this.closeParts.home
    const now = this.closeParts.clock().getTime()
    if (home === undefined || (this.homeMeasuredAt !== null && now - this.homeMeasuredAt < home.everyMs))
      return
    this.homeMeasuredAt = now
    try {
      alarmOverBudget(this.closes, this.actor, this.ts(), home.path, home.budget, home.sizes)
    }
    catch (error) {
      console.error(`${PREFIX}measuring the construct home failed, the close goes on: ${failureOf(error)}`)
    }
  }

  private keepTheHome(): void {
    this.freeEndedTrees()
    this.freeEndedArtifacts()
    this.measureHome()
  }

  protected override before(): void {
    this.keepTheHome()
  }

  protected candidates(scope: Scope = {}): QueuedTask[] {
    return this.tasksAt(this.ts()).filter(task => inCloseScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
    return this.tasksAt(ts)
  }

  protected handle(lease: Lease): CloseStep {
    this.keepTheHome()
    const outcome = this.executor.close(lease)
    if (outcome.kind === 'closed' && outcome.cycle.treeLeft !== null)
      recordEndedTrees(this.closes, this.actor, this.ts(), [{ cardId: lease.cardId, ...outcome.cycle.treeLeft }])
    return outcome
  }

  protected override stepLine(step: CloseStep): string | null {
    if (step.kind !== 'closed')
      return super.stepLine(step)
    return `${step.taskKey}: closed, verification ${step.verification}; card file ${step.cycle.cardFile}${step.cycle.treeLeft === null ? '' : `; tree left at ${step.cycle.treeLeft.path}: ${step.cycle.treeLeft.left}`}`
  }
}

export function closeNodeOf(run: CloseRun, db: CloseBusConnection, mode: DetectionMode, repository: NodeRepository, clock: () => Date = () => new Date()): CloseNode {
  const repositories = closeRepositoriesOf(db)
  return new CloseNode({ ...nodeLiveness(), db, reported: run.reported, clock, session: run.session, parking: run.parking, mode, env: process.env, cwds: run.cwds, endedTrees: run.endedTrees?.(repositories), artifacts: run.artifacts?.(repositories), home: run.home }, repository)
}

export async function runCloseWorker(argv: string[], run: CloseRun): Promise<number> {
  return runNode(argv, 'close', run.busPath, (db, mode, repository) => closeNodeOf(run, db, mode, repository), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

export const cwdsOfTheRecordedClients = (): ReturnType<typeof clientCwdsOf> => clientCwdsOf(clientProcessesOfTheBus())

async function main(): Promise<number> {
  const construct = path.join(os.homedir(), '.construct')
  const repo = process.cwd()
  const busPath = defaultBusPath()
  const places = { home: construct, busDir: busDirOf(busPath) }
  const cwds = cwdsOfTheRecordedClients()
  const endedTrees = (repositories: CloseRepositories) => {
    const trees = cardTreeSweep(repositories, process.env, busPath, repo, gitWorktrees(repo), () => new Date(), cwds)
    return () => trees.free()
  }
  const artifacts = ({ closes }: CloseRepositories) => () => sweepArtifacts(closes, places, gitWorktrees(repo), new Date())
  const home = { path: construct, budget: HOME_BUDGET_BYTES, everyMs: HOME_MEASURED_EVERY_MS }
  return runCloseWorker(process.argv.slice(2), { busPath, reported: closingVerification(closeBusFileOf(CLOSE_BUS, busPath)), session: randomUUID(), parking: path.join(construct, 'parking'), pause: sleep, cwds, endedTrees, artifacts, home })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  process.exitCode = await main()
}
