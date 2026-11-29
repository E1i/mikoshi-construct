import type { DatabaseSync } from 'node:sqlite'
import type { Lease } from '../../core/lease.js'
import type { DetectionMode, NodeDeclaration, Scope } from '../../core/node.js'
import type { QueuedTask } from '../../core/queue.js'
import type { StoredEvent } from '../../core/stored.js'
import type { TimedShell, WitnessOutcome, WitnessTrees } from './witness-executor.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../../core/db.js'
import { CARD_ADMITTED, PR_OBSERVED, PR_OPENED, REDUCED } from '../../core/events.js'
import { Node, prefixOf, runNode, UNDERSTOOD_NOW } from '../../core/node.js'
import { loadedCodeSha } from '../../ports/git.js'
import { nodeLiveness, nodeSupply, witnessChildIdentity, witnessParts } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { witnessCandidates } from './witness-candidates.js'
import { gitWitnessTrees, realTimedShell, WitnessExecutor } from './witness-executor.js'

export const PREFIX = prefixOf('witness')
export const WITNESS_ON = [REDUCED, PR_OBSERVED, PR_OPENED, CARD_ADMITTED] as const

export const WITNESS_NODE: NodeDeclaration = { kind: 'witness', on: WITNESS_ON, understands: UNDERSTOOD_NOW }

export const CI_ENVIRONMENT = { CI: 'true' } as const

export function inCiEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.assign(env, CI_ENVIRONMENT)
}

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED])

export interface WitnessNodeParts {
  db: DatabaseSync
  clock: () => Date
  session: string
  mode: DetectionMode
  env: NodeJS.ProcessEnv
  silentMs: number
  trees: WitnessTrees
  shell: TimedShell
}

function scopeOf(event: StoredEvent): Scope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  return { pr: event.pr ?? undefined, cardId: event.card_id ?? undefined }
}

function inScope(task: QueuedTask, scope: Scope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export class WitnessNode extends Node<WitnessOutcome> {
  private readonly executor: WitnessExecutor

  constructor(parts: WitnessNodeParts) {
    super('witness', { db: parts.db, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.executor = new WitnessExecutor({ db: parts.db, cards: this.suppliedCards, clock: parts.clock, silentMs: parts.silentMs, trees: parts.trees, shell: parts.shell, log: line => this.log(line), identity: witnessChildIdentity() })
    this.declare(WITNESS_NODE, scopeOf)
  }

  protected candidates(scope: Scope = {}): QueuedTask[] {
    return witnessCandidates(this.db, this.ts(), witnessParts()).filter(task => inScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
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

export interface WitnessRun {
  busPath: string
  repo: string
  session: string
  pause: (ms: number) => Promise<unknown>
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
