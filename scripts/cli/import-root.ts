import { realpathSync } from 'node:fs'
import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { intakeOpenedBy } from '../intake/bus-intake.js'
import { importLegacy } from '../intake/import.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = importLegacy(intakeOpenedBy(BUS_CONTRACT))
