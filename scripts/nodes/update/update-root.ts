import type { BusCardTransitions } from '../../core/ports/bus-contract.js'
import type { QueuedUpdate, UpdateRepository } from '../../core/repositories/update-repository.js'
import type { Scope } from '../../supervisor/composition.js'
import type { Lease } from './update-candidates.js'
import type { UpdateRepositories } from './update-executor.js'
import type { UpdateNodeParts, UpdateRun, UpdateStep } from './update-worker.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr/pr-live-verdict.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { updateRepositoryOf } from '../../core/repositories/update-repository.js'
import { pushPolicyOf } from '../../core/rules/push-policy.js'
import { cardContract } from '../../intake/card-contract.js'
import { loadedCodeSha, readThroughPort } from '../../ports/git.js'
import { ghStatusPublisher } from '../../ports/github-status.js'
import { ghApi, ghApiPost, ghApiPut } from '../../ports/github.js'
import { mainMergeInCardTree } from '../../ports/main-merge.js'
import { gitIn } from '../../ports/worktree.js'
import { derivedHolds, nodeLiveness, nodeSupply, ratchetThresholdSets, UPDATE_BUS, updateParts } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { UPDATE_NODE } from '../node-rows.js'
import { updateCandidates } from './update-candidates.js'
import { UpdateExecutor } from './update-executor.js'
import { blockFor, inUpdateScope, SETTLE_MS, updateScopeOf, updateStepLine } from './update-worker.js'

const { Node, runNode, cardTree, defaultBusPath } = UPDATE_BUS

type BusConnection = ReturnType<typeof UPDATE_BUS.open>
type NodeRepository = ConstructorParameters<typeof Node>[1]['repository']

export { UPDATE_NODE }

export function updateRepositoriesOf(db: BusConnection, transitions: BusCardTransitions, silentMs: number): UpdateRepositories {
  const { bus, topPriority } = updateParts()
  const cards = cardReadsOf(db, bus.cardReads(db))
  return {
    repository: updateRepositoryOf(db, bus, topPriority),
    cards: {
      contractOf: cardId => cardContract(cardBodyReadsOf(db), cards, cardId),
      closedWaitIds: cards.closedWaitIds,
      closedWaitTextsOf: cards.closedWaitTextsOf,
      pathsOutsideTheBody: (cardId, named) => pathsOutsideTheBody(db, cardId, named),
    },
    tasks: {
      assertHeld: lease => UPDATE_BUS.assertHeld(db, lease),
      complete: (ts, lease, outcome) => UPDATE_BUS.completeTask(db, transitions, ts, lease, outcome),
      fail: (ts, lease, failure, context) => UPDATE_BUS.failTask(db, transitions, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason, context) => UPDATE_BUS.releaseTask(db, transitions, ts, lease, reason, context),
      wait: (ts, lease, wait) => void UPDATE_BUS.delayTask(db, transitions, ts, lease, wait),
      append: event => UPDATE_BUS.appendEvent(db, event),
      openOwnerWait: (closedWaits, ts, actor, ask) => UPDATE_BUS.openOwnerWait(db, closedWaits, ts, actor, { ...ask, lift: ask.lift }),
      isStaleLease: UPDATE_BUS.isStaleLease,
    },
  }
}

export class UpdateNode extends Node<UpdateStep> {
  private readonly executor: UpdateExecutor
  private readonly repository: UpdateRepository
  private readonly hasALiveVerdict: () => boolean

  constructor(parts: UpdateNodeParts<BusConnection>, repository: NodeRepository) {
    super('update', { repository, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.hasALiveVerdict = () => firstLiveVerdict(UPDATE_BUS, parts.db) !== null
    const repositories = updateRepositoriesOf(parts.db, this.suppliedCards, parts.silentMs)
    this.repository = repositories.repository
    this.executor = new UpdateExecutor({ ...repositories, gitHub: parts.gitHub, put: parts.put, publish: parts.publish, clock: parts.clock, settle: parts.settle, pushPolicy: parts.pushPolicy, mergeMain: parts.mergeMain, post: parts.post, thresholds: parts.thresholds, derived: parts.derived })
    this.declare(UPDATE_NODE, updateScopeOf)
  }

  protected override before(): void {
    if (!this.hasALiveVerdict())
      throw new UPDATE_BUS.NodeRefused(noLiveVerdictLine(UPDATE_BUS, 'update'))
    this.log('the update node updates the turn of each group when it needs an update')
  }

  protected candidates(scope: Scope = {}): QueuedUpdate[] {
    return updateCandidates(this.repository, this.ts()).filter(task => inUpdateScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedUpdate[] {
    return updateCandidates(this.repository, ts)
  }

  protected handle(lease: Lease): UpdateStep {
    return this.executor.update(lease)
  }

  protected override stepLine(step: UpdateStep): string | null {
    return updateStepLine(step) ?? super.stepLine(step)
  }
}

export async function runUpdateWorker(argv: string[], run: UpdateRun): Promise<number> {
  return runNode(argv, 'update', run.busPath, (db, mode, repository) => new UpdateNode({ ...nodeLiveness(), db, gitHub: run.gitHub, put: run.put, publish: run.publish, clock: () => new Date(), settle: run.settle, session: run.session, mode, env: process.env, pushPolicy: run.pushPolicy, mergeMain: run.mergeMain, post: run.post, thresholds: ratchetThresholdSets(db), derived: derivedHolds(db, process.env, Date.now) }, repository), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

async function main(): Promise<number> {
  const cwd = process.cwd()
  const busPath = defaultBusPath()
  const mergeMain = mainMergeInCardTree(gitIn, cardId => cardTree(process.env, busPath, String(cardId)))
  return runUpdateWorker(process.argv.slice(2), { busPath, mergeMain, gitHub: ghApi(cwd), put: ghApiPut(cwd), post: ghApiPost(cwd), publish: ghStatusPublisher(cwd), settle: () => blockFor(SETTLE_MS), session: randomUUID(), pause: sleep, pushPolicy: () => pushPolicyOf(readThroughPort, cwd) })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  process.exitCode = await main()
}
