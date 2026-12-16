import type { DatabaseSync } from 'node:sqlite'
import type { RoleStop } from '../nodes/restart/role.js'
import type { FirstOfTypesOrNewHeadSince } from './operator-work.js'
import process from 'node:process'
import { defaultBusPath } from '../core/bus-path.js'
import { CHECK_MS } from '../core/cadence.js'
import { observeRoleStop } from '../nodes/restart/role.js'
import { operatorWorkSince } from './operator-work.js'

export type OpenRoleBus = (busPath: string) => DatabaseSync

export interface RoleBus {
  open: OpenRoleBus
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
      const db = bus.open(bus.busPath)
      try {
        observeRoleStop(db, bus.now().toISOString(), `worker:${stop.role}:${bus.pid}`, stop)
      }
      finally {
        db.close()
      }
    }
    catch (error) {
      bus.err(`role.stopped not written to ${bus.busPath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function realRoleStopObserver(open: OpenRoleBus, err: (line: string) => void): (stop: RoleStop) => void {
  return roleStopObserver({ open, busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err })
}

export interface OperatorReads {
  open: OpenRoleBus
  lastEventId: (db: DatabaseSync) => number
  firstOfTypesOrNewHeadSince: FirstOfTypesOrNewHeadSince<DatabaseSync>
}

export function operatorWork(busPath: string, reads: OperatorReads, pause: (ms: number) => Promise<unknown>): OperatorWork {
  const read = <T>(query: (db: DatabaseSync) => T): T => {
    const db = reads.open(busPath)
    try {
      return query(db)
    }
    finally {
      db.close()
    }
  }
  return {
    cursor: () => read(reads.lastEventId),
    wait: async (cursor) => {
      while (read(db => operatorWorkSince(reads.firstOfTypesOrNewHeadSince, db, cursor)) === null)
        await pause(CHECK_MS)
    },
  }
}
