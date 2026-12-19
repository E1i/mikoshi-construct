import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/bus-path.js'
import { SESSION_BUS } from '../supervisor/composition.js'
import { backfillWitnessFields } from './witness-fields-backfill.js'

const PREFIX = '[bus:witness-backfill] '

function main(): number {
  const db = SESSION_BUS.openBus(defaultBusPath())
  try {
    const { recorded, backfill } = backfillWitnessFields(SESSION_BUS, db, new Date().toISOString())
    console.log(`${PREFIX}${recorded ? 'recorded' : 'already recorded'}: ${Object.keys(backfill.cards).length} cards with fields, ${backfill.unparsed.length} lines did not parse and stay on the prose path`)
    for (const { card, line } of backfill.unparsed)
      console.log(`${PREFIX}#${card}: ${line}`)
    return 0
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main()
