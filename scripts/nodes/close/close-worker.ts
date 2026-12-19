import type { DatabaseSync } from 'node:sqlite'
import type { StoredEvent } from '../../core/stored-event.js'
import type { ProcessCwds } from '../../ports/client/contract.js'
import type { FreedArtifact, RootSize } from './artifact-lifetimes.js'
import type { CardTreeRemover, CloseOutcome, ReportedVerification } from './close-executor.js'
import type { EndedTree } from './ended-card-trees.js'
import type { TaskCloseBus } from './task-close.js'
import { CARD_VERIFIED, PR_CLOSED, PR_OPENED, REDUCED, WITNESS_RECORDED } from '../../core/events.js'
import { cardVerifiedClosings, closingVerificationOf, legacyLines } from './task-close.js'

export const CLOSE_ON = [REDUCED, PR_CLOSED, PR_OPENED, CARD_VERIFIED, WITNESS_RECORDED] as const

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED])
const SCOPED_BY_PR_ON: ReadonlySet<string> = new Set([PR_CLOSED])

export type CloseStep = CloseOutcome

export interface CloseScope {
  pr?: number
  cardId?: number
}

export interface CloseNodeParts {
  db: DatabaseSync
  reported: ReportedVerification
  clock: () => Date
  session: string
  parking: string
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  silentMs: number
  trees?: CardTreeRemover
  cwds?: () => ProcessCwds
  mergeDiff?: (commit: string) => string
  endedTrees?: () => EndedTree[]
  artifacts?: () => FreedArtifact[]
  home?: HomeWatch
}

export interface HomeWatch {
  path: string
  budget: number
  everyMs: number
  sizes?: (home: string) => RootSize[]
}

export const HOME_MEASURED_EVERY_MS = 60 * 60 * 1000

export function closeScopeOf(event: StoredEvent): CloseScope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  if (SCOPED_BY_PR_ON.has(event.type))
    return { pr: event.pr ?? undefined }
  return { cardId: event.card_id ?? undefined }
}

export function inCloseScope(task: { pr?: number | null, cardId: number }, scope: CloseScope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export function closingVerification(bus: TaskCloseBus, busPath: string): ReportedVerification {
  return (cardId, pr) => pr === null ? null : closingVerificationOf(legacyLines(bus, busPath), cardVerifiedClosings(bus, busPath), String(cardId), pr)
}

export interface CloseRun {
  busPath: string
  reported: ReportedVerification
  session: string
  parking: string
  pause: (ms: number) => Promise<unknown>
  cwds?: () => ProcessCwds
  endedTrees?: (db: DatabaseSync) => () => EndedTree[]
  artifacts?: (db: DatabaseSync) => () => FreedArtifact[]
  home?: HomeWatch
}
