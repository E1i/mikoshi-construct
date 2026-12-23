import type { DatabaseSync } from 'node:sqlite'
import type { RolePort, WindowEnd } from '../core/roles.js'
import { roleRepositoryOf } from '../core/roles.js'
import { returnEndedRole } from '../nodes/restart/role.js'

export interface WindowBus {
  writes: RolePort
  open: (busPath: string) => DatabaseSync
  busPath: string
  pid: number
  now: () => Date
  err: (line: string) => void
}

export function windowEndObserver(bus: WindowBus): (end: WindowEnd) => void {
  return (end) => {
    try {
      const db = bus.open(bus.busPath)
      try {
        const returned = returnEndedRole(roleRepositoryOf(db, bus.writes), bus.now().toISOString(), `worker:miko:${bus.pid}`, 'miko', end)
        if (returned !== null)
          bus.err(`the window ended by ${end}: role ${returned.role} returned to the bus`)
      }
      finally {
        db.close()
      }
    }
    catch (error) {
      bus.err(`role.returned not written to ${bus.busPath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
