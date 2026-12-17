import type { IsolationReader } from '../../ports/isolation.js'
import type { DetectionScope } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewNode } from '../../nodes/review/review-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { latestStoredEvent } from './bus-fake.js'

const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })

class DetectingReviewNode extends ReviewNode {
  detect(scope?: DetectionScope): void {
    this.detectOn(latestStoredEvent(this.db), scope)
  }
}

export function detectReview(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>, scope?: DetectionScope): void {
  new DetectingReviewNode({ silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, publish: bench.gitHub.publish, reviewer: async () => ({ verdict: 'pass', findings: [], session: 'detect' }), plan: () => fullReview('detection only'), clock: bench.clock.now, session: 'detect', mode: 'live', env: {}, isolation: sandboxed }).detect(scope)
}
