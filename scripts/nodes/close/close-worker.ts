import type { StoredEvent } from '../../core/events/stored-event.js'
import type { CloseBus, CloseBusFile } from '../../core/repositories/close-repository.js'
import type { ProcessCwds } from '../../ports/client/contract.js'
import type { FreedArtifact, RootSize } from './artifact-lifetimes.js'
import type { CardTreeRemover, CloseOutcome, CloseRepositories, ReportedVerification } from './close-executor.js'
import type { EndedTree } from './ended-card-trees.js'
import { PR_CLOSED, REDUCED } from '../../core/events/events.js'
import { cardVerifiedClosings, closingVerificationOf, legacyLines } from './task-close.js'

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED])
const SCOPED_BY_PR_ON: ReadonlySet<string> = new Set([PR_CLOSED])

export type CloseStep = CloseOutcome

export type CloseBusConnection = ReturnType<CloseBus['open']>

export interface CloseScope {
  pr?: number
  cardId?: number
}

export interface CloseNodeParts {
  db: CloseBusConnection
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

export function closingVerification(bus: CloseBusFile): ReportedVerification {
  return (cardId, pr) => pr === null ? null : closingVerificationOf(legacyLines(bus), cardVerifiedClosings(bus), String(cardId), pr)
}

export interface CloseRun {
  busPath: string
  reported: ReportedVerification
  session: string
  parking: string
  pause: (ms: number) => Promise<unknown>
  cwds?: () => ProcessCwds
  endedTrees?: (repositories: CloseRepositories) => () => EndedTree[]
  artifacts?: (repositories: CloseRepositories) => () => FreedArtifact[]
  home?: HomeWatch
}
