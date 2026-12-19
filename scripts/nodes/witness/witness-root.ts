import type { NodeDeclaration, Scope } from '../../supervisor/composition.js'
import type { QueuedWitness } from './witness-candidates.js'
import type { Lease, WitnessOutcome } from './witness-executor.js'
import type { WitnessNodeParts, WitnessRun } from './witness-worker.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { loadedCodeSha } from '../../ports/git.js'
import { nodeLiveness, nodeSupply, WITNESS_BUS, witnessChildIdentity, witnessParts } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { witnessCandidates } from './witness-candidates.js'
import { gitWitnessTrees, realTimedShell, WitnessExecutor } from './witness-executor.js'
import { inCiEnvironment, inWitnessScope, WITNESS_ON, witnessScopeOf } from './witness-worker.js'

const { Node, runNode, defaultPath: defaultBusPath } = WITNESS_BUS

export const WITNESS_NODE: NodeDeclaration = { kind: 'witness', on: WITNESS_ON, understands: WITNESS_BUS.understands }

export class WitnessNode extends Node<WitnessOutcome> {
  private readonly executor: WitnessExecutor

  constructor(parts: WitnessNodeParts) {
    super('witness', { db: parts.db, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.executor = new WitnessExecutor({ bus: WITNESS_BUS, db: parts.db, cards: this.suppliedCards, clock: parts.clock, silentMs: parts.silentMs, trees: parts.trees, shell: parts.shell, log: line => this.log(line), identity: witnessChildIdentity() })
    this.declare(WITNESS_NODE, witnessScopeOf)
  }

  protected candidates(scope: Scope = {}): QueuedWitness[] {
    return witnessCandidates(this.db, this.ts(), witnessParts()).filter(task => inWitnessScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedWitness[] {
    return witnessCandidates(this.db, ts, witnessParts())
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
  return runNode(argv, 'witness', run.busPath, (db, mode) => new WitnessNode({ ...nodeLiveness(), db, clock: () => new Date(), session: run.session, mode, env: process.env, trees: gitWitnessTrees(run.repo), shell: realTimedShell }), { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

async function main(): Promise<number> {
  inCiEnvironment(process.env)
  return runWitnessWorker(process.argv.slice(2), { busPath: defaultBusPath(), repo: process.cwd(), session: randomUUID(), pause: sleep })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
