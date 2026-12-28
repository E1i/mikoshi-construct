import type { BusWorkerIdentity } from '../../core/ports/bus-contract.js'
import type { RoleRepository } from '../../core/session/roles.js'
import type { ProcessControl } from './chain-process.js'
import type { DeadChain, Lease, RestartOutcome, RestartParts, RestartTasks } from './restart-executor.js'
import type { RoleReturned, RoleToOwner } from './role.js'
import { switchedOn } from '../../supervisor/workers.js'

export const PREFIX = '[bus:restart] '
export type RestartStep = { kind: 'idle' } | { kind: 'locked' } | { kind: 'dead_chains', chains: DeadChain[] } | ({ kind: 'returned' } & RoleReturned) | ({ kind: 'to_owner' } & RoleToOwner) | RestartOutcome

export interface RestartSelf {
  pid: number
  started: string
}

export interface RestartWorkerTasks extends RestartTasks {
  recordStart: (ts: string, identity: BusWorkerIdentity) => void
  expireLeases: (ts: string) => void
  leaseNext: (ts: string, actor: string) => Lease | null
  isLocked: (error: unknown) => boolean
}

export interface RestartRepositories extends Pick<RestartParts, 'chains' | 'cards'> {
  tasks: RestartWorkerTasks
  roles: RoleRepository
}

export interface RestartWorkerParts extends RestartRepositories {
  processes: ProcessControl
  launchSwitchedOn: () => boolean
  clock: () => Date
  session: string
  self?: RestartSelf
}

export interface RestartRun {
  busPath: string
  processes: ProcessControl
  launchSwitchedOn: () => boolean
  session: string
  pause: (ms: number) => Promise<unknown>
}

export function launchSwitchedOn(busDir: string): boolean {
  return switchedOn(busDir).includes('launch')
}
