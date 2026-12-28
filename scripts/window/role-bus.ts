import type { OpenWindowRoles } from '../core/repositories/window-presence-repository.js'
import type { RoleStop } from '../core/session/roles.js'
import process from 'node:process'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { observeRoleStop } from '../nodes/restart/role.js'

export interface RoleBus {
  open: OpenWindowRoles
  busPath: string
  pid: number
  now: () => Date
  err: (line: string) => void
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

export function realRoleStopObserver(open: OpenWindowRoles, now: () => Date, err: (line: string) => void): (stop: RoleStop) => void {
  return roleStopObserver({ open, busPath: defaultBusPath(), pid: process.pid, now, err })
}
