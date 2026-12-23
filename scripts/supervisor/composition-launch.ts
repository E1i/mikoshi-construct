import type { QueueSource } from '../core/queue.js'
import { LAUNCH_BUS_PARTS } from '../core/bus-adapter.js'
import { launchSource } from '../nodes/launch/launch-candidates.js'
import { heartbeatEnv } from './heartbeat.js'

export const LAUNCH_BUS = { ...LAUNCH_BUS_PARTS } as const

export function launchSessionEnv(cardId: number): Record<string, string> {
  return heartbeatEnv({ cardId, pr: null, head: null, queue: 'launch' })
}

export function launchQueueRow(): QueueSource {
  return launchSource(LAUNCH_BUS)
}
