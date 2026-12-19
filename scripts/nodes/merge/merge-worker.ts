import type { DatabaseSync } from 'node:sqlite'
import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { CatalogRebuilt } from '../../cli/check-catalog.js'
import type { BusStoredEvent } from '../../core/bus-contract.js'
import type { StatusPublisher } from '../../ports/github-status.js'
import type { GitHub, GitHubPut } from '../../ports/github.js'
import type { MainOverlap, MergeOutcome } from './merge-executor.js'
import type { VersionSmoke } from './version-smoke.js'
import type { DriftWatch } from './weights-drift.js'
import { CARD_ADMITTED, DECISION_RECORDED, MERGE_DONE, PR_CLOSED, PR_GROUPS, PR_OBSERVED, PR_OPENED, REDUCED, REVIEW_RECORDED } from '../../core/events.js'

export const CATALOG_REBUILD_FAILED = 'catalog_rebuild_failed'
export const MERGE_ON = [REDUCED, PR_OBSERVED, PR_CLOSED, PR_OPENED, PR_GROUPS, CARD_ADMITTED, MERGE_DONE, REVIEW_RECORDED, DECISION_RECORDED] as const

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED, PR_GROUPS, MERGE_DONE, DECISION_RECORDED])

export type MergeStep = MergeOutcome

export interface MergeScope {
  pr?: number
  cardId?: number
}

export type CatalogRebuild = (ref: string) => CatalogRebuilt | void

export interface MergeWorkerParts {
  db: DatabaseSync
  gitHub: GitHub
  put: GitHubPut
  publish: StatusPublisher
  clock: () => Date
  session: string
  run: string | null
  pushPolicy?: () => PushPolicy
  rebuildCatalog?: CatalogRebuild
  overlaps?: MainOverlap
  weights?: DriftWatch
  versionSmoke?: VersionSmoke
}

export interface MergeNodeParts extends MergeWorkerParts {
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  silentMs: number
}

export function mergeScopeOf(event: BusStoredEvent): MergeScope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  return { pr: event.pr ?? undefined, cardId: event.card_id ?? undefined }
}

export function inMergeScope(task: { pr?: number | null, cardId: number }, scope: MergeScope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export interface MergeRun {
  busPath: string
  gitHub: GitHub
  put: GitHubPut
  publish: StatusPublisher
  session: string
  pushPolicy?: () => PushPolicy
  rebuildCatalog?: CatalogRebuild
  overlaps?: MainOverlap
  weights?: (db: DatabaseSync) => DriftWatch
  versionSmoke?: VersionSmoke
  pause: (ms: number) => Promise<unknown>
}
