import type { NodeDeclaration, Scope } from '../../supervisor/composition.js'
import type { Lease, QueuedUpdate } from './update-candidates.js'
import type { UpdateNodeParts, UpdateRun, UpdateStep } from './update-worker.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { loadedCodeSha, readThroughPort } from '../../ports/git.js'
import { ghStatusPublisher } from '../../ports/github-status.js'
import { ghApi, ghApiPost, ghApiPut } from '../../ports/github.js'
import { mainMergeInCardTree } from '../../ports/main-merge.js'
import { gitIn } from '../../ports/worktree.js'
import { derivedHolds, nodeLiveness, nodeSupply, ratchetThresholdSets, UPDATE_BUS, updateParts } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { updateCandidates } from './update-candidates.js'
import { UpdateExecutor } from './update-executor.js'
import { blockFor, inUpdateScope, SETTLE_MS, UPDATE_ON, updateScopeOf, updateStepLine } from './update-worker.js'

const { Node, runNode, cardTree, defaultBusPath } = UPDATE_BUS

export const UPDATE_NODE: NodeDeclaration = { kind: 'update', on: UPDATE_ON, understands: UPDATE_BUS.understands }

export class UpdateNode extends Node<UpdateStep> {
  private readonly executor: UpdateExecutor

  constructor(parts: UpdateNodeParts) {
    super('update', { db: parts.db, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.executor = new UpdateExecutor({ db: parts.db, cards: this.suppliedCards, gitHub: parts.gitHub, put: parts.put, publish: parts.publish, clock: parts.clock, settle: parts.settle, silentMs: parts.silentMs, pushPolicy: parts.pushPolicy, mergeMain: parts.mergeMain, post: parts.post, thresholds: parts.thresholds, derived: parts.derived, source: updateParts() })
    this.declare(UPDATE_NODE, updateScopeOf)
  }

  protected override before(): void {
    if (firstLiveVerdict(UPDATE_BUS, this.db) === null)
      throw new UPDATE_BUS.NodeRefused(noLiveVerdictLine(UPDATE_BUS, 'update'))
    this.log('the update node updates the turn of each group when it needs an update')
  }

  protected candidates(scope: Scope = {}): QueuedUpdate[] {
    return updateCandidates(this.db, this.ts(), updateParts()).filter(task => inUpdateScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedUpdate[] {
    return updateCandidates(this.db, ts, updateParts())
  }

  protected handle(lease: Lease): UpdateStep {
    return this.executor.update(lease)
  }

  protected override stepLine(step: UpdateStep): string | null {
    return updateStepLine(step) ?? super.stepLine(step)
  }
}

export async function runUpdateWorker(argv: string[], run: UpdateRun): Promise<number> {
  return runNode(argv, 'update', run.busPath, (db, mode) => new UpdateNode({ ...nodeLiveness(), db, gitHub: run.gitHub, put: run.put, publish: run.publish, clock: () => new Date(), settle: run.settle, session: run.session, mode, env: process.env, pushPolicy: run.pushPolicy, mergeMain: run.mergeMain, post: run.post, thresholds: ratchetThresholdSets(db), derived: derivedHolds(db) }), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

async function main(): Promise<number> {
  const cwd = process.cwd()
  const busPath = defaultBusPath()
  const mergeMain = mainMergeInCardTree(gitIn, cardId => cardTree(process.env, busPath, String(cardId)))
  return runUpdateWorker(process.argv.slice(2), { busPath, mergeMain, gitHub: ghApi(cwd), put: ghApiPut(cwd), post: ghApiPost(cwd), publish: ghStatusPublisher(cwd), settle: () => blockFor(SETTLE_MS), session: randomUUID(), pause: sleep, pushPolicy: () => pushPolicyOf(readThroughPort, cwd) })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
