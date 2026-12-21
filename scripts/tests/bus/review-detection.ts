import type { DetectionScope } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { Rejection } from '../../core/stored-event.js'
import { inReviewScope } from '../../nodes/review/review-worker.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { detectedOnFakeStore } from './bus-fake.js'
import { RULES } from './merge-detection.js'

export function detectReview(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'review', bench.db, ts, reviewCandidates(bench.db, ts, RULES).filter(task => inReviewScope(task, scope)))
}
