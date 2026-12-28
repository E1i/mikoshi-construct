import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { ladderBusAt } from './journal.js'
import { runWatch } from './watch.js'

await runWatch(process.argv.slice(2), claudeAdapterWith({ shiftSettings, settingsFlag }).processes, ladderBusAt(defaultBusPath(), BUS_CONTRACT, ghostLinesText))
