import type { DatabaseSync } from 'node:sqlite'
import type { DetectionScope } from './bus-fake.js'
import type { NodeBench } from './merge-detection.js'
import { Rejection } from '../../core/stored-event.js'
import { inReviewScope } from '../../nodes/review/review-worker.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { detectedOnFakeStore } from './bus-fake.js'
import { RULES } from './merge-detection.js'

export function reviewCandidatesOf(db: DatabaseSync, ts: string, rules: Parameters<typeof reviewCandidates>[2] = RULES): ReturnType<typeof reviewCandidates> {
  return reviewCandidates(db, ts, rules)
}

export function detectReview(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'review', bench.db, ts, reviewCandidatesOf(bench.db, ts).filter(task => inReviewScope(task, scope)))
}
