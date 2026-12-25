import type { BusCardTransitions, BusLease } from '../../core/bus-contract.js'
import type { HoldReads } from '../../core/card-hold.js'
import type { CheckCatalogReads } from '../../core/repositories/check-catalog-repository.js'
import type { MergeRepository } from '../../core/repositories/merge-repository.js'
import type { CardContractReads } from '../../intake/card-contract.js'
import type { GitHub } from '../../ports/github.js'
import type { QueuedMerge } from './merge-candidates.js'
import type { MergeRepositories } from './merge-executor.js'
import type { CatalogRebuild, MergeBusConnection, MergeNodeParts, MergeRun, MergeScope, MergeStep } from './merge-worker.js'
import type { SurvivorsWatch } from './mutation-survivors.js'
import type { DriftWatch } from './weights-drift.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { changedPaths, changesTheCatalog, MAIN_TIP, rebuildCatalogAt } from '../../cli/check-catalog.js'
import { cardHoldOn } from '../../core/card-hold.js'
import { closedWaitIds } from '../../core/card-reads.js'
import { messageOf } from '../../core/errors.js'
import { BOARD_ALARM } from '../../core/events.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { ofPr } from '../../core/pr-readings.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { checkCatalogReadsOf } from '../../core/repositories/check-catalog-repository.js'
import { mergeRepositoryOf } from '../../core/repositories/merge-repository.js'
import { decisionsInForceOn, shardRulesOf, witnessRecordRulesOf } from '../../core/repositories/rule-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { witnessDenial, witnessSubjectOf } from '../../policy/policy.js'
import { activeWindowShards, decisionsInForceAt, expiredWindowShards, shardActive, unspentShard } from '../../policy/shards.js'
import { loadedCodeSha, readThroughPort } from '../../ports/git.js'
import { ghStatusPublisher } from '../../ports/github-status.js'
import { ghApi, ghApiPut } from '../../ports/github.js'
import { Meter } from '../../ports/meter.js'
import { busContract, cardBusOfTheBus, mainOverlapAt, MERGE_BUS, mergeParts, mutationSurvivorsWatch, nodeLiveness, nodeSupply, requiredCheckAt, weightsDriftWatch, windowDecisionOfTheBus } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { MERGE_NODE } from '../node-rows.js'
import { mergeCandidates, raiseReadyUnmerged } from './merge-candidates.js'
import { MergeExecutor } from './merge-executor.js'
import { CATALOG_REBUILD_FAILED, inMergeScope, mergeScopeOf } from './merge-worker.js'
import { survivorsLine } from './mutation-survivors.js'
import { VERSION_SMOKE_DUTY, VersionHeadWatch, versionSmokeOnTheMachine } from './version-smoke.js'
import { driftLine } from './weights-drift.js'

const { Node, runNode, defaultBusPath } = MERGE_BUS

type NodeRepository = ConstructorParameters<typeof Node>[1]['repository']

export { MERGE_NODE }

const MERGE_READS_NO_HEARTBEAT: CardContractReads = { lastHeartbeat: () => null }

export interface MergeBinding {
  cards: BusCardTransitions & { busOf: (db: MergeBusConnection) => HoldReads }
  run: string | null
  silentMs: number
}

export function mergeRepositoriesOf(db: MergeBusConnection, { cards, run, silentMs }: MergeBinding): MergeRepositories {
  const bus = busContract()
  const [shards, witnesses, decisions] = [shardRulesOf(db, bus), witnessRecordRulesOf(db, bus), decisionsInForceOn(db)]
  return {
    bus,
    merges: mergeRepositoryOf(db, mergeParts()),
    cards: {
      contractOf: cardId => cardContract(cardBodyReadsOf(db), MERGE_READS_NO_HEARTBEAT, cardId),
      holdOn: cardId => cardHoldOn(cards.busOf(db), cardId),
      openQuestionsOf: cardId => bus.openDecisionWaitsOfCard(db, cardId),
      widenedOnTheAdmission: (cardId, admission) => bus.widenedOnTheAdmission(db, cardId, admission),
      witnessSubjectOf: cardId => witnessSubjectOf(witnesses, cardId),
      witnessDenial: (cardId, head, base) => witnessDenial(witnesses, cardId, head, base),
    },
    shards: {
      expired: (now, actor) => expiredWindowShards(shards, now, actor),
      active: now => activeWindowShards(shards, now),
      activeForTheRun: () => shardActive(shards, run),
      unspent: (cardId, pr, inForce) => unspentShard(shards, cardId, pr, inForce),
    },
    tasks: {
      assertHeld: lease => bus.assertHeld(db, lease),
      complete: (ts, lease, outcome) => bus.completeTask(db, cards, ts, lease, outcome),
      fail: (ts, lease, failure, context) => bus.failTask(db, cards, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason, context) => bus.releaseTask(db, cards, ts, lease, reason, context),
      wait: (ts, lease, wait, context) => void bus.waitTask(db, cards, ts, lease, wait, context),
      append: event => void bus.appendEvent(db, event),
      openOwnerWait: (closedWaits, ts, actor, { lift, ...ask }) => {
        const lifted = { ...ask, lift }
        bus.openOwnerWait(db, closedWaits, ts, actor, lifted)
      },
    },
    decisionsInForce: now => decisionsInForceAt(decisions, now),
    closedWaits: () => closedWaitIds(db),
    recordedPullRequest: pr => ofPr(db, pr),
    reviewsInFlightOn: (pr, head) => bus.reviewsInFlightOn(db, pr, head),
  }
}

export class MergeNode extends Node<MergeStep> {
  private readonly merges: MergeRepository
  private readonly catalog: CheckCatalogReads
  private readonly executor: MergeExecutor
  private readonly gitHub: GitHub
  private readonly rebuildCatalog: CatalogRebuild | undefined
  private readonly weights: DriftWatch | undefined
  private readonly survivors: SurvivorsWatch | undefined
  private readonly versionHeads: VersionHeadWatch | undefined
  private readonly hasALiveVerdict: () => boolean

  constructor(parts: MergeNodeParts, repository: NodeRepository) {
    super('merge', { repository, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.gitHub = parts.gitHub
    this.rebuildCatalog = parts.rebuildCatalog
    this.weights = parts.weights
    this.survivors = parts.survivors
    this.versionHeads = parts.versionSmoke === undefined ? undefined : new VersionHeadWatch(parts.versionSmoke, parts.gitHub, () => parts.clock().getTime())
    const repositories = mergeRepositoriesOf(parts.db, { cards: { ...this.suppliedCards, busOf: cardBusOfTheBus }, run: parts.run, silentMs: parts.silentMs })
    this.merges = repositories.merges
    this.catalog = checkCatalogReadsOf(parts.db)
    this.hasALiveVerdict = () => firstLiveVerdict(MERGE_BUS, parts.db) !== null
    this.executor = new MergeExecutor({ ...repositories, gitHub: parts.gitHub, put: parts.put, publish: parts.publish, clock: parts.clock, pushPolicy: parts.pushPolicy, overlaps: parts.overlaps ?? mainOverlapAt(process.cwd()), requiredCheck: () => requiredCheckAt(), windowDecision: windowDecisionOfTheBus })
    this.declare(MERGE_NODE, mergeScopeOf)
  }

  protected override before(): void {
    if (!this.hasALiveVerdict())
      throw new MERGE_BUS.NodeRefused(noLiveVerdictLine(MERGE_BUS))
    this.log('the merge node merges the turn of each group, on a check before merge against actual main')
    if (this.catalog.isEmpty())
      this.rebuildAt(MAIN_TIP)
  }

  protected candidates(scope: MergeScope = {}): QueuedMerge[] {
    return mergeCandidates(this.merges, this.ts()).filter(task => inMergeScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedMerge[] {
    this.smokeVersionHeads(ts)
    this.recordSurvivors()
    raiseReadyUnmerged(this.merges, ts, { actor: this.actor, append: event => this.parts.repository.append(event as Parameters<NodeRepository['append']>[0]), log: line => this.log(line) })
    return mergeCandidates(this.merges, ts)
  }

  private smokeVersionHeads(ts: string): void {
    if (this.versionHeads === undefined)
      return
    try {
      for (const alarm of this.versionHeads.watch())
        this.parts.repository.append({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: alarm.pr, head: alarm.head, dedupeKey: `${BOARD_ALARM}:${VERSION_SMOKE_DUTY}:${alarm.cause}`, payload: { reason: VERSION_SMOKE_DUTY, detail: alarm.detail }, legacy: false })
    }
    catch (error) {
      this.log(`version heads: not read: ${messageOf(error)}`)
    }
  }

  private recordSurvivors(): void {
    try {
      for (const line of (this.survivors?.watch() ?? []).map(survivorsLine).filter(said => said !== null))
        this.log(line)
    }
    catch (error) {
      this.log(`mutations: no survivor read: ${messageOf(error)}`)
    }
  }

  protected handle(lease: BusLease): MergeStep {
    const step = this.executor.merge(lease)
    if (step.kind === 'merged') {
      this.refreshCatalog(step.commit, lease)
      this.watchWeights()
    }
    return step
  }

  private watchWeights(): void {
    if (this.weights === undefined)
      return
    try {
      this.log(driftLine(this.weights.watch()))
    }
    catch (error) {
      this.log(`test weights: nothing admitted: ${messageOf(error)}`)
    }
  }

  private refreshCatalog(commit: string, lease: BusLease): void {
    if (this.rebuildCatalog === undefined)
      return
    try {
      const meter = new Meter(this.gitHub, () => this.parts.clock().getTime())
      if (this.catalog.isEmpty() || changesTheCatalog(changedPaths(meter, lease.pr!)))
        this.rebuildAt(commit)
    }
    catch (error) {
      this.catalogNotRebuilt(commit, error)
    }
  }

  private rebuildAt(ref: string): void {
    try {
      const rebuilt = this.rebuildCatalog?.(ref)
      if (rebuilt?.kind === 'skipped')
        this.log(`the check catalog is not rebuilt at ${ref}: ${rebuilt.reason}`)
    }
    catch (error) {
      this.catalogNotRebuilt(ref, error)
    }
  }

  private catalogNotRebuilt(ref: string, error: unknown): void {
    const ts = this.ts()
    this.parts.repository.append({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${CATALOG_REBUILD_FAILED}:${ref}:${ts}`, payload: { reason: CATALOG_REBUILD_FAILED, ref, detail: messageOf(error) }, legacy: false })
    this.log(`the check catalog stays as it was: the rebuild at ${ref} failed`)
  }

  protected override stepLine(step: MergeStep): string | null {
    if (step.kind === 'merged')
      return `${step.taskKey}: merged as ${step.commit} (${step.rule})`
    return super.stepLine(step)
  }
}

export async function runMergeWorker(argv: string[], run: MergeRun): Promise<number> {
  return runNode(argv, 'merge', run.busPath, (db, mode, repository) => new MergeNode({ ...nodeLiveness(), db, gitHub: run.gitHub, put: run.put, publish: run.publish, clock: () => new Date(), session: run.session, run: null, pushPolicy: run.pushPolicy, rebuildCatalog: run.rebuildCatalog, overlaps: run.overlaps, weights: run.weights?.(db), survivors: run.survivors?.(db), versionSmoke: run.versionSmoke, mode, env: process.env }, repository), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

export function liveMergeRun(cwd: string, busPath: string): MergeRun {
  const gitHub = ghApi(cwd)
  return { busPath, rebuildCatalog: ref => rebuildCatalogAt(ref, busPath, cwd), gitHub, put: ghApiPut(cwd), publish: ghStatusPublisher(cwd), session: randomUUID(), pause: sleep, pushPolicy: () => pushPolicyOf(readThroughPort, cwd), weights: weightsDriftWatch(gitHub, busPath), survivors: mutationSurvivorsWatch(cwd), versionSmoke: versionSmokeOnTheMachine(cwd, process.env) }
}

async function main(): Promise<number> {
  return runMergeWorker(process.argv.slice(2), liveMergeRun(process.cwd(), defaultBusPath()))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
