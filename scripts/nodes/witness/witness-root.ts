import type { Scope } from '../../supervisor/composition.js'
import type { QueuedWitness } from './witness-candidates.js'
import type { Lease, WitnessBindings, WitnessOutcome } from './witness-executor.js'
import type { WitnessNodeParts, WitnessRun } from './witness-worker.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { closedWaitIds } from '../../core/card-reads.js'
import { ofCard as pullRequestsOfCard } from '../../core/pr-readings.js'
import { cardEventRulesOf } from '../../core/repositories/rule-repository.js'
import { witnessSubjectOf } from '../../policy/policy.js'
import { loadedCodeSha } from '../../ports/git.js'
import { nodeLiveness, nodeSupply, WITNESS_BUS, witnessChildIdentity, witnessParts } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { WITNESS_NODE } from '../node-rows.js'
import { witnessCandidates } from './witness-candidates.js'
import { gitWitnessTrees, realTimedShell, WitnessExecutor } from './witness-executor.js'
import { inCiEnvironment, inWitnessScope, witnessScopeOf } from './witness-worker.js'

const { Node, runNode, defaultPath: defaultBusPath } = WITNESS_BUS

type BusConnection = ReturnType<typeof WITNESS_BUS.openReadOnly>
type NodeRepository = ConstructorParameters<typeof Node>[1]['repository']
type SuppliedCards = Parameters<typeof WITNESS_BUS.completeTask>[1]

export { WITNESS_NODE }

export function witnessBindingsOf(db: BusConnection, transitions: SuppliedCards, silentMs: number): WitnessBindings {
  return {
    cards: {
      subjectOf: cardId => witnessSubjectOf(cardEventRulesOf(db, WITNESS_BUS), cardId),
      eventsOf: (cardId, query) => WITNESS_BUS.ofCard(db, cardId, query),
      latestEvent: query => WITNESS_BUS.latest(db, query),
      pullRequestsOf: cardId => pullRequestsOfCard(db, cardId),
      closedWaitIds: () => closedWaitIds(db),
    },
    tasks: {
      assertHeld: lease => WITNESS_BUS.assertHeld(db, lease),
      complete: (ts, lease, outcome) => WITNESS_BUS.completeTask(db, transitions, ts, lease, outcome),
      fail: (ts, lease, failure) => WITNESS_BUS.failTask(db, transitions, ts, lease, failure, silentMs),
      appendEvent: event => WITNESS_BUS.appendEvent(db, event),
      openOwnerWait: (closedWaits, ts, actor, ask) => WITNESS_BUS.openOwnerWait(db, closedWaits, ts, actor, { ...ask, lift: ask.lift }),
      recordChildStarted: (ts, actor, child) => WITNESS_BUS.recordChildStarted(db, ts, actor, child),
      recordChildEnded: (ts, actor, ended) => WITNESS_BUS.recordChildEnded(db, ts, actor, ended),
      isStaleLease: WITNESS_BUS.isStaleLease,
      baseOfKey: WITNESS_BUS.baseOfKey,
      instanceOf: WITNESS_BUS.instanceOf,
      budgetMs: WITNESS_BUS.witnessBudgetMs,
    },
  }
}

function witnessTasksOn(db: BusConnection, ts: string): QueuedWitness[] {
  const { repositoryOf, namesWitnesses } = witnessParts()
  return witnessCandidates(repositoryOf(db), ts, namesWitnesses)
}

export class WitnessNode extends Node<WitnessOutcome> {
  private readonly executor: WitnessExecutor
  private readonly tasksAt: (ts: string) => QueuedWitness[]

  constructor(parts: WitnessNodeParts<BusConnection>, repository: NodeRepository) {
    super('witness', { repository, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.tasksAt = ts => witnessTasksOn(parts.db, ts)
    this.executor = new WitnessExecutor({ ...witnessBindingsOf(parts.db, this.suppliedCards, parts.silentMs), env: parts.env, clock: parts.clock, trees: parts.trees, shell: parts.shell, log: line => this.log(line), identity: witnessChildIdentity() })
    this.declare(WITNESS_NODE, witnessScopeOf)
  }

  protected candidates(scope: Scope = {}): QueuedWitness[] {
    return this.tasksAt(this.ts()).filter(task => inWitnessScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedWitness[] {
    return this.tasksAt(ts)
  }

  protected handle(lease: Lease): Promise<WitnessOutcome> {
    return this.executor.run(lease)
  }

  protected override stepLine(step: WitnessOutcome): string | null {
    if (step.kind === 'recorded')
      return `${step.taskKey}: witness ${step.verdict} on the base ${step.base}: ${step.detail}`
    if (step.kind === 'skipped')
      return `${step.taskKey}: no witness run: ${step.why}`
    return super.stepLine(step)
  }
}

export async function runWitnessWorker(argv: string[], run: WitnessRun): Promise<number> {
  return runNode(argv, 'witness', run.busPath, (db, mode, repository) => new WitnessNode({ ...nodeLiveness(), db, clock: () => new Date(), session: run.session, mode, env: process.env, trees: gitWitnessTrees(run.repo), shell: realTimedShell }, repository), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

async function main(): Promise<number> {
  inCiEnvironment(process.env)
  return runWitnessWorker(process.argv.slice(2), { busPath: defaultBusPath(), repo: process.cwd(), session: randomUUID(), pause: sleep })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
