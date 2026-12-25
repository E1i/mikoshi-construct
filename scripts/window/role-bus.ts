import type { OpenWindowRoles } from '../core/repositories/window-presence-repository.js'
import type { RoleStop } from '../core/roles.js'
import process from 'node:process'
import { defaultBusPath } from '../core/bus-path.js'
import { CHECK_MS } from '../core/cadence.js'
import { observeRoleStop } from '../nodes/restart/role.js'
import { operatorWorkSince } from './operator-work.js'

export interface RoleBus {
  open: OpenWindowRoles
  busPath: string
  pid: number
  now: () => Date
  err: (line: string) => void
}

export interface OperatorWork {
  cursor: () => number
  wait: (cursor: number) => Promise<void>
}

export function roleStopObserver(bus: RoleBus): (stop: RoleStop) => void {
  return (stop) => {
    try {
      const roles = bus.open(bus.busPath)
      try {
        observeRoleStop(roles, bus.now().toISOString(), `worker:${stop.role}:${bus.pid}`, stop)
      }
      finally {
        roles.close()
      }
    }
    catch (error) {
      bus.err(`role.stopped not written to ${bus.busPath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function realRoleStopObserver(open: OpenWindowRoles, err: (line: string) => void): (stop: RoleStop) => void {
  return roleStopObserver({ open, busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err })
}

export interface OperatorReads {
  lastEventId: () => number
  firstOfTypesOrNewHeadSince: (since: number, types: readonly string[], observed: string) => number | null
}

export type OpenOperatorReads = (busPath: string) => OperatorReads & { close: () => void }

export function operatorWork(busPath: string, open: OpenOperatorReads, pause: (ms: number) => Promise<unknown>): OperatorWork {
  const read = <T>(query: (reads: OperatorReads) => T): T => {
    const reads = open(busPath)
    try {
      return query(reads)
    }
    finally {
      reads.close()
    }
  }
  return {
    cursor: () => read(reads => reads.lastEventId()),
    wait: async (cursor) => {
      while (read(reads => operatorWorkSince((from, ...asked) => from.firstOfTypesOrNewHeadSince(...asked), reads, cursor)) === null)
        await pause(CHECK_MS)
    },
  }
}
