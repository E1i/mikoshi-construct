import type { DatabaseSync } from 'node:sqlite'
import type { DetectionScope } from './bus-fake.js'
import { CloseNode } from '../../nodes/close/close-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { latestStoredEvent } from './bus-fake.js'

class DetectingCloseNode extends CloseNode {
  detect(scope?: DetectionScope): void {
    this.detectOn(latestStoredEvent(this.db), scope)
  }
}

export function detectClose(db: DatabaseSync, clock: () => Date, scope?: DetectionScope): void {
  new DetectingCloseNode({ silentMs: SILENT_MS, db, reported: () => null, clock, session: 'detect', parking: '/nonexistent/parking', mode: 'live', env: {} }).detect(scope)
}
