import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { PREFIX } from '../core/reducer.js'
import { busProjections, SUPERVISOR_BUS } from './composition.js'

function main(): number {
  const busPath = SUPERVISOR_BUS.defaultBusPath()
  const db = SUPERVISOR_BUS.openBus(busPath)
  try {
    const count = SUPERVISOR_BUS.reduce(db, 'rebuild', busProjections())
    console.log(`${PREFIX}${busPath}: applied ${count.applied}, rejected ${count.rejected}`)
    return 0
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main()
