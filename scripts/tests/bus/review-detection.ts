import type { ReviewRules } from '../../core/repositories/queue-repository.js'
import type { ReviewReader, ReviewReadings } from '../../core/repositories/review-repository.js'
import type { ReviewStart } from '../../nodes/review/reviewer.js'
import type { DetectionScope } from './bus-fake.js'
import type { NodeBench } from './merge-detection.js'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { Rejection } from '../../core/events/stored-event.js'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { reviewReaderAt, reviewReadingsOf, reviewStartRecordsAt } from '../../core/repositories/review-repository.js'
import { earlierVerdict, ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionsOnTheCard, inReviewScope } from '../../nodes/review/review-worker.js'
import { realReviewStart } from '../../nodes/review/reviewer.js'
import { StoredProcessTable } from '../../ports/process-table.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { detectedOnFakeStore, reviewBusOnFakeStore, reviewExecutorBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, candidatesOnTheFake, cardBusOnTheFake } from './merge-detection.js'

export { AMEND_KEEPS_CHANGES, REVIEW_RULES_VERSION } from '../../nodes/review/review-executor.js'

const REVIEW_EXECUTOR_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const REVIEW_START_BUS = reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })

export const REVIEW_NODE_WIRING = {
  bus: REVIEW_EXECUTOR_BUS,
  executor: ReviewExecutor,
  pullRequests,
  requiredCheck: () => requiredCheckOf(readAttachRecord),
  decisionsOnTheCard,
  textSha,
}

export function reviewReadingsOnTheFake(db: DatabaseSync): ReviewReadings {
  return reviewReadingsOf(db, REVIEW_EXECUTOR_BUS)
}

export function reviewReaderOnTheFake(busPath: string): ReviewReader {
  return reviewReaderAt(REVIEW_EXECUTOR_BUS, busPath)
}

export function reviewStartOnTheFake(busPath: string = defaultBusPath()): ReviewStart {
  return realReviewStart(reviewStartRecordsAt(REVIEW_START_BUS, busPath), process.env, new StoredProcessTable(machineProcesses()), () => new Date())
}

export function earlierVerdictOf(db: DatabaseSync, lease: Parameters<typeof earlierVerdict>[1]): ReturnType<typeof earlierVerdict> {
  return earlierVerdict(reviewReadingsOnTheFake(db), lease)
}

export function reviewCandidatesOf(db: DatabaseSync, ts: string, rules?: ReviewRules): ReturnType<typeof reviewCandidates> {
  return reviewCandidates(candidatesOnTheFake(db, rules), ts)
}

export function detectReview(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'review', bench.db, ts, reviewCandidatesOf(bench.db, ts).filter(task => inReviewScope(task, scope)))
}
