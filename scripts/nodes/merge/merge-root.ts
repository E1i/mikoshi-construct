import type { BusLease } from '../../core/bus-contract.js'
import type { GitHub } from '../../ports/github.js'
import type { QueuedMerge } from './merge-candidates.js'
import type { CatalogRebuild, MergeNodeParts, MergeRun, MergeScope, MergeStep } from './merge-worker.js'
import type { DriftWatch } from './weights-drift.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { catalogIsEmpty, changedPaths, changesTheCatalog, MAIN_TIP, rebuildCatalogAt } from '../../cli/check-catalog.js'
import { messageOf } from '../../core/errors.js'
import { BOARD_ALARM } from '../../core/events.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { loadedCodeSha, readThroughPort } from '../../ports/git.js'
import { ghStatusPublisher } from '../../ports/github-status.js'
import { ghApi, ghApiPut } from '../../ports/github.js'
import { Meter } from '../../ports/meter.js'
import { busContract, candidateRules, cardBusOfTheBus, mainOverlapAt, MERGE_BUS, nodeLiveness, nodeSupply, requiredCheckAt, weightsDriftWatch, windowDecisionOfTheBus } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { MERGE_NODE } from '../node-rows.js'
import { mergeCandidates, raiseReadyUnmerged } from './merge-candidates.js'
import { MergeExecutor } from './merge-executor.js'
import { CATALOG_REBUILD_FAILED, inMergeScope, mergeScopeOf } from './merge-worker.js'
import { VERSION_SMOKE_DUTY, VersionHeadWatch, versionSmokeOnTheMachine } from './version-smoke.js'
import { driftLine } from './weights-drift.js'

const { Node, runNode, appendEvent, defaultBusPath } = MERGE_BUS

export { MERGE_NODE }

export class MergeNode extends Node<MergeStep> {
  private readonly executor: MergeExecutor
  private readonly gitHub: GitHub
  private readonly rebuildCatalog: CatalogRebuild | undefined
  private readonly weights: DriftWatch | undefined
  private readonly versionHeads: VersionHeadWatch | undefined

  constructor(parts: MergeNodeParts) {
    super('merge', { db: parts.db, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.gitHub = parts.gitHub
    this.rebuildCatalog = parts.rebuildCatalog
    this.weights = parts.weights
    this.versionHeads = parts.versionSmoke === undefined ? undefined : new VersionHeadWatch(parts.versionSmoke, parts.gitHub, () => parts.clock().getTime())
    this.executor = new MergeExecutor({ bus: busContract(), db: parts.db, cards: { ...this.suppliedCards, busOf: cardBusOfTheBus }, gitHub: parts.gitHub, put: parts.put, publish: parts.publish, clock: parts.clock, run: parts.run, silentMs: parts.silentMs, pushPolicy: parts.pushPolicy, overlaps: parts.overlaps ?? mainOverlapAt(process.cwd()), rules: candidateRules(), requiredCheck: () => requiredCheckAt(), windowDecision: windowDecisionOfTheBus })
    this.declare(MERGE_NODE, mergeScopeOf)
  }

  protected override before(): void {
    if (firstLiveVerdict(MERGE_BUS, this.db) === null)
      throw new MERGE_BUS.NodeRefused(noLiveVerdictLine(MERGE_BUS))
    this.log('the merge node merges the turn of each group, on a check before merge against actual main')
    if (catalogIsEmpty(this.db))
      this.rebuildAt(MAIN_TIP)
  }

  protected candidates(scope: MergeScope = {}): QueuedMerge[] {
    return mergeCandidates(this.db, this.ts(), candidateRules()).filter(task => inMergeScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedMerge[] {
    this.smokeVersionHeads(ts)
    const rules = candidateRules()
    raiseReadyUnmerged(this.db, ts, rules, { actor: this.actor, append: event => appendEvent(this.db, event as Parameters<typeof appendEvent>[1]), log: line => this.log(line) })
    return mergeCandidates(this.db, ts, rules)
  }

  private smokeVersionHeads(ts: string): void {
    if (this.versionHeads === undefined)
      return
    try {
      for (const alarm of this.versionHeads.watch())
        appendEvent(this.db, { ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: alarm.pr, head: alarm.head, dedupeKey: `${BOARD_ALARM}:${VERSION_SMOKE_DUTY}:${alarm.cause}`, payload: { reason: VERSION_SMOKE_DUTY, detail: alarm.detail }, legacy: false })
    }
    catch (error) {
      this.log(`version heads: not read: ${messageOf(error)}`)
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
      if (catalogIsEmpty(this.db) || changesTheCatalog(changedPaths(meter, lease.pr!)))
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
    appendEvent(this.db, { ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${CATALOG_REBUILD_FAILED}:${ref}:${ts}`, payload: { reason: CATALOG_REBUILD_FAILED, ref, detail: messageOf(error) }, legacy: false })
    this.log(`the check catalog stays as it was: the rebuild at ${ref} failed`)
  }

  protected override stepLine(step: MergeStep): string | null {
    if (step.kind === 'merged')
      return `${step.taskKey}: merged as ${step.commit} (${step.rule})`
    return super.stepLine(step)
  }
}

export async function runMergeWorker(argv: string[], run: MergeRun): Promise<number> {
  return runNode(argv, 'merge', run.busPath, (db, mode) => new MergeNode({ ...nodeLiveness(), db, gitHub: run.gitHub, put: run.put, publish: run.publish, clock: () => new Date(), session: run.session, run: null, pushPolicy: run.pushPolicy, rebuildCatalog: run.rebuildCatalog, overlaps: run.overlaps, weights: run.weights?.(db), versionSmoke: run.versionSmoke, mode, env: process.env }), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

export function liveMergeRun(cwd: string, busPath: string): MergeRun {
  const gitHub = ghApi(cwd)
  return { busPath, rebuildCatalog: ref => rebuildCatalogAt(ref, busPath, cwd), gitHub, put: ghApiPut(cwd), publish: ghStatusPublisher(cwd), session: randomUUID(), pause: sleep, pushPolicy: () => pushPolicyOf(readThroughPort, cwd), weights: weightsDriftWatch(gitHub, busPath), versionSmoke: versionSmokeOnTheMachine(cwd) }
}

async function main(): Promise<number> {
  return runMergeWorker(process.argv.slice(2), liveMergeRun(process.cwd(), defaultBusPath()))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
