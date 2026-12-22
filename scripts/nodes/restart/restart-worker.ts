import type { DatabaseSync } from 'node:sqlite'
import type { ProcessTable } from './chain-process.js'
import type { DeadChain, RestartOutcome } from './restart-executor.js'
import type { RoleReturned, RoleToOwner } from './role.js'
import { switchedOn } from '../../supervisor/workers.js'

export const PREFIX = '[bus:restart] '
export type RestartStep = { kind: 'idle' } | { kind: 'locked' } | { kind: 'dead_chains', chains: DeadChain[] } | ({ kind: 'returned' } & RoleReturned) | ({ kind: 'to_owner' } & RoleToOwner) | RestartOutcome

export interface RestartSelf {
  pid: number
  started: string
}

export interface RestartWorkerParts {
  db: DatabaseSync
  processes: ProcessTable
  launchSwitchedOn: () => boolean
  clock: () => Date
  session: string
  silentMs: number
  self?: RestartSelf
}

export interface RestartRun {
  busPath: string
  processes: ProcessTable
  launchSwitchedOn: () => boolean
  session: string
  pause: (ms: number) => Promise<unknown>
}

export function launchSwitchedOn(busDir: string): boolean {
  return switchedOn(busDir).includes('launch')
}
