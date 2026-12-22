import type { ProcessSnapshot } from '../ports/process-table.js'
import type { SessionMarker } from '../ports/session-liveness.js'
import { isSessionAlive } from '../ports/session-liveness.js'

export function processField(client: SessionMarker, sessionId: string | undefined, snapshot: ProcessSnapshot): string {
  if (sessionId === undefined)
    return 'process no session'
  if (!snapshot.readable)
    return `process unknown (the process table could not be read: ${snapshot.reason})`
  return isSessionAlive(client, sessionId, snapshot.rows) ? 'process alive' : 'process dead'
}
