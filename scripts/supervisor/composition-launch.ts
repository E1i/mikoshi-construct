import type { QueueSource } from '../core/queue.js'
import type { LaunchBinding, LaunchPort } from '../core/repositories/launch-repository.js'
import type { RoleStamp } from '../ports/client/contract.js'
import { LAUNCH_BUS_PARTS } from '../core/bus-adapter.js'
import { decisionReadsOf } from '../core/repositories/decision-repository.js'
import { launchRepositoryOf } from '../core/repositories/launch-repository.js'
import { launchSource } from '../nodes/launch/launch-candidates.js'
import { inForceDecisions } from '../policy/decisions/index.js'
import { heartbeatEnv } from './heartbeat.js'

const LAUNCH_PORT: LaunchPort = { ...LAUNCH_BUS_PARTS, inForceDecisions: db => inForceDecisions(decisionReadsOf(db)), decisionRecordedAfter: (db, decisionId, eventId) => decisionReadsOf(db).recordedAfter(decisionId, eventId) }
const launches: LaunchBinding['launches'] = db => launchRepositoryOf(db, LAUNCH_PORT)

export const LAUNCH_BUS = { ...LAUNCH_BUS_PARTS, launches } as const

export function launchSessionEnv(cardId: number, stamp?: RoleStamp): Record<string, string> {
  return heartbeatEnv({ cardId, pr: null, head: null, queue: 'launch' }, stamp)
}

export function launchQueueRow(): QueueSource {
  return launchSource(LAUNCH_BUS.launches)
}
