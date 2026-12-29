import type { DatabaseSync } from 'node:sqlite'
import type { OpenWindowPresence, WindowPresenceBus, WindowPresenceFile, WindowPresenceRepository } from '../../core/repositories/window-presence-repository.js'
import { windowPresenceAt, windowPresenceReadAt, windowPresenceRepositoryOf } from '../../core/repositories/window-presence-repository.js'
import * as loop from '../../window/loop.js'
import * as heartbeat from '../../window/window-heartbeat.js'
import * as subagents from '../../window/window-subagents.js'
import { claudeClient } from '../client/claude-client.js'

export { windowOf } from '../../window/window-heartbeat.js'

type PresencePart = Partial<WindowPresenceBus>
type Rest<Work> = Work extends (first: never, ...rest: infer Args) => unknown ? Args : never

export const presenceAt = (bus: PresencePart): OpenWindowPresence => windowPresenceAt(bus as WindowPresenceBus)
export const presenceOn = (bus: PresencePart, db: DatabaseSync): WindowPresenceRepository => windowPresenceRepositoryOf(db, bus as WindowPresenceBus)

function withPresence<Args extends unknown[], Answer>(call: (presence: WindowPresenceRepository, ...args: Args) => Answer): (bus: PresencePart, db: DatabaseSync, ...args: Args) => Answer {
  return (bus, db, ...args) => call(presenceOn(bus, db), ...args)
}

export const liveLoop = withPresence(loop.liveLoop)
export const claimLoop = withPresence(loop.claimLoop)
export const recordLoopEnded = withPresence(loop.recordLoopEnded)
export const recordWindowHeartbeat = withPresence(heartbeat.recordWindowHeartbeat)

type BeatRest = Parameters<typeof heartbeat.windowBeat> extends [unknown, unknown, ...infer Args] ? Args : never

export function windowBeat(bus: PresencePart, ...rest: BeatRest): ReturnType<typeof heartbeat.windowBeat> {
  return heartbeat.windowBeat(claudeClient, presenceAt(bus), ...rest)
}

export function busActivitySince(bus: Partial<WindowPresenceFile>, ...rest: Rest<typeof heartbeat.busActivitySince>): ReturnType<typeof heartbeat.busActivitySince> {
  return heartbeat.busActivitySince(windowPresenceReadAt(bus as WindowPresenceFile), ...rest)
}

export function runWindowSubagent(bus: PresencePart, ...rest: Rest<typeof subagents.runWindowSubagent>): number {
  return subagents.runWindowSubagent(presenceAt(bus), ...rest)
}

export function recordWindowSubagent(appendEvent: WindowPresenceBus['appendEvent'], db: DatabaseSync, ...rest: Rest<typeof subagents.recordWindowSubagent>): boolean {
  return subagents.recordWindowSubagent(presenceOn({ appendEvent }, db).append, ...rest)
}
