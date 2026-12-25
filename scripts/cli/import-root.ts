import type { OpenedIntake } from '../intake/bus-intake.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { importLegacy } from '../intake/import.js'

function openIntake(busPath: string): OpenedIntake {
  const db = BUS_CONTRACT.open(busPath)
  return {
    append: event => BUS_CONTRACT.appendEvent(db, event),
    inTransaction: work => BUS_CONTRACT.inTransaction(db, work),
    close: () => db.close(),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = importLegacy(openIntake)
