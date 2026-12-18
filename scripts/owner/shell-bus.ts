import type { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { defaultBusPath } from '../core/bus-path.js'
import { ownerChannelOfBus } from './channel.js'

export function withOwnerShellBus(run: (db: DatabaseSync, channel: string) => number): number {
  const busPath = defaultBusPath()
  const db = BUS_CONTRACT.open(busPath)
  try {
    return run(db, ownerChannelOfBus(os.homedir(), busPath))
  }
  finally {
    db.close()
  }
}
