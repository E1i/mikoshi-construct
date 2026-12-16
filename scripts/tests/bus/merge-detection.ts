import type { DetectionScope } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { MergeNode } from '../../nodes/merge/merge-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { latestStoredEvent } from './bus-fake.js'

class DetectingMergeNode extends MergeNode {
  detect(scope?: DetectionScope): void {
    this.detectOn(latestStoredEvent(this.db), scope)
  }
}

export function detectMerge(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>, scope?: DetectionScope): void {
  new DetectingMergeNode({ silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, put: bench.gitHub.put, publish: bench.gitHub.publish, clock: bench.clock.now, session: 'detect', run: null, mode: 'live', env: {} }).detect(scope)
}
