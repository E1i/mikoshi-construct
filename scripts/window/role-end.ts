import type { OpenWindowRoles } from '../core/repositories/window-presence-repository.js'
import type { WindowEnd } from '../core/session/roles.js'
import { returnEndedRole } from '../nodes/restart/role.js'

export interface WindowBus {
  open: OpenWindowRoles
  busPath: string
  pid: number
  now: () => Date
  err: (line: string) => void
}

export function windowEndObserver(bus: WindowBus): (end: WindowEnd) => void {
  return (end) => {
    try {
      const roles = bus.open(bus.busPath)
      try {
        const returned = returnEndedRole(roles, bus.now().toISOString(), `worker:miko:${bus.pid}`, 'miko', end)
        if (returned !== null)
          bus.err(`the window ended by ${end}: role ${returned.role} returned to the bus`)
      }
      finally {
        roles.close()
      }
    }
    catch (error) {
      bus.err(`role.returned not written to ${bus.busPath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
