import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { ladderBusAt } from './journal.js'
import { runSupervisor } from './supervise.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await runSupervisor(process.argv.slice(2), claudeAdapterWith({ shiftSettings, settingsFlag }), ladderBusAt(defaultBusPath(), BUS_CONTRACT, ghostLinesText))
