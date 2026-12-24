import type { DatabaseSync } from 'node:sqlite'
import type { ReviewRules } from '../../core/repositories/queue-repository.js'
import type { DetectionScope } from './bus-fake.js'
import type { NodeBench } from './merge-detection.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { earlierVerdict, ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionsOnTheCard, inReviewScope } from '../../nodes/review/review-worker.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { detectedOnFakeStore, reviewExecutorBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, candidatesOnTheFake } from './merge-detection.js'

export { AMEND_KEEPS_CHANGES, REVIEW_RULES_VERSION } from '../../nodes/review/review-executor.js'

const REVIEW_EXECUTOR_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)

export const REVIEW_NODE_WIRING = {
  bus: REVIEW_EXECUTOR_BUS,
  executor: ReviewExecutor,
  pullRequests,
  requiredCheck: () => requiredCheckOf(readAttachRecord),
  decisionsOnTheCard,
  textSha,
}

export function earlierVerdictOf(db: DatabaseSync, lease: Parameters<typeof earlierVerdict>[2]): ReturnType<typeof earlierVerdict> {
  return earlierVerdict(REVIEW_EXECUTOR_BUS, db, lease)
}

export function reviewCandidatesOf(db: DatabaseSync, ts: string, rules?: ReviewRules): ReturnType<typeof reviewCandidates> {
  return reviewCandidates(candidatesOnTheFake(db, rules), ts)
}

export function detectReview(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'review', bench.db, ts, reviewCandidatesOf(bench.db, ts).filter(task => inReviewScope(task, scope)))
}
