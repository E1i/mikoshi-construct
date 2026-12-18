import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../ports/bus-shapes.js'

export interface StartBus {
  openBus: (busDb: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
}

export function withBusOn<T>(bus: Pick<StartBus, 'openBus'>, busDb: string, read: (db: DatabaseSync) => T): T {
  const db = bus.openBus(busDb)
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

export function recordOn(bus: StartBus, busDb: string): (event: BusEvent) => void {
  return (event) => {
    withBusOn(bus, busDb, db => bus.appendEvent(db, event))
  }
}
