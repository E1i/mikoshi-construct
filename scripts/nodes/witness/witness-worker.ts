import type { DatabaseSync } from 'node:sqlite'
import type { StoredEvent } from '../../core/stored-event.js'
import type { QueuedWitness } from './witness-candidates.js'
import type { TimedShell, WitnessTrees } from './witness-executor.js'
import { CARD_ADMITTED, PR_OBSERVED, PR_OPENED, REDUCED } from '../../core/events.js'

export const WITNESS_ON = [REDUCED, PR_OBSERVED, PR_OPENED, CARD_ADMITTED] as const

export const CI_ENVIRONMENT = { CI: 'true' } as const

export function inCiEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.assign(env, CI_ENVIRONMENT)
}

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED])

export interface WitnessScope {
  pr?: number
  cardId?: number
}

export interface WitnessNodeParts {
  db: DatabaseSync
  clock: () => Date
  session: string
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  silentMs: number
  trees: WitnessTrees
  shell: TimedShell
}

export function witnessScopeOf(event: StoredEvent): WitnessScope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  return { pr: event.pr ?? undefined, cardId: event.card_id ?? undefined }
}

export function inWitnessScope(task: QueuedWitness, scope: WitnessScope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export interface WitnessRun {
  busPath: string
  repo: string
  session: string
  pause: (ms: number) => Promise<unknown>
}
