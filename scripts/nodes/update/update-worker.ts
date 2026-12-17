import type { DatabaseSync } from 'node:sqlite'
import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { StoredEvent } from '../../core/stored-event.js'
import type { StatusPublisher } from '../../ports/github-status.js'
import type { GitHub, GitHubPut } from '../../ports/github.js'
import type { MergeMain } from '../../ports/main-merge.js'
import type { QueuedUpdate } from './update-candidates.js'
import type { DerivedHolds, ThresholdSet, UpdateOutcome } from './update-executor.js'
import { CARD_ADMITTED, CARD_STOPPED, POLICY_DENIED, PR_GROUPS, PR_OBSERVED, PR_OPENED, REDUCED } from '../../core/events.js'

export const SETTLE_MS = 2000
export const UPDATE_ON = [REDUCED, PR_OBSERVED, PR_OPENED, PR_GROUPS, CARD_ADMITTED, POLICY_DENIED, CARD_STOPPED] as const

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED, PR_GROUPS, CARD_ADMITTED])
const SCOPED_BY_PR_ON: ReadonlySet<string> = new Set([PR_OBSERVED])

export type UpdateStep = UpdateOutcome

export interface UpdateScope {
  pr?: number
  cardId?: number
}

export interface UpdateNodeParts {
  db: DatabaseSync
  gitHub: GitHub
  put: GitHubPut
  publish: StatusPublisher
  clock: () => Date
  settle: () => void
  session: string
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  silentMs: number
  pushPolicy?: () => PushPolicy
  mergeMain?: MergeMain
  post?: GitHubPut
  thresholds?: (cardId: number) => readonly ThresholdSet[]
  derived?: DerivedHolds
}

export function updateScopeOf(event: StoredEvent): UpdateScope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  if (SCOPED_BY_PR_ON.has(event.type))
    return { pr: event.pr ?? undefined }
  return { cardId: event.card_id ?? undefined }
}

export function inUpdateScope(task: QueuedUpdate, scope: UpdateScope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export function updateStepLine(step: UpdateStep): string | null {
  if (step.kind === 'stopped')
    return `${step.taskKey}: stopped with ${step.reason}: ${step.detail}`
  if (step.kind === 'rerun')
    return `${step.taskKey}: ${step.requested ? 'a re-run requested' : 'no re-run'}: ${step.detail}`
  if (step.kind !== 'updated')
    return null
  const carry = step.carry.carried === null ? `no verdict carried: ${step.carry.why}` : `${step.carry.carried} carried`
  return `${step.taskKey}: updated ${step.from} to ${step.to ?? 'a head not seen yet'}; ${carry}`
}

export function blockFor(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export interface UpdateRun {
  busPath: string
  gitHub: GitHub
  put: GitHubPut
  publish: StatusPublisher
  settle: () => void
  session: string
  pause: (ms: number) => Promise<unknown>
  pushPolicy?: () => PushPolicy
  mergeMain?: MergeMain
  post?: GitHubPut
}
