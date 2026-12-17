import type { DetectionScope } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { UpdateNode } from '../../nodes/update/update-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { latestStoredEvent } from './bus-fake.js'

class DetectingUpdateNode extends UpdateNode {
  detect(scope?: DetectionScope): void {
    this.detectOn(latestStoredEvent(this.db), scope)
  }
}

export function detectUpdate(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>, scope?: DetectionScope): void {
  new DetectingUpdateNode({ silentMs: SILENT_MS, db: bench.db, gitHub: bench.gitHub.client, put: bench.gitHub.put, publish: bench.gitHub.publish, clock: bench.clock.now, settle: () => {}, session: 'detect', mode: 'live', env: {} }).detect(scope)
}
