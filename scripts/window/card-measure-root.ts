import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { boardJournalAt } from '../core/repositories/window-board-repository.js'
import { busContract } from '../supervisor/composition.js'
import { runCardMeasure } from './card-measure.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))
  process.exitCode = runCardMeasure(boardJournalAt(busContract()), process.argv.slice(2), defaultBusPath(), line => process.stdout.write(`${line}\n`))
