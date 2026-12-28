import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { runCleanup } from './cleanup.js'
import { ladderBusAt } from './journal.js'

await runCleanup(process.argv.slice(2), ladderBusAt(defaultBusPath(), BUS_CONTRACT, ghostLinesText))
