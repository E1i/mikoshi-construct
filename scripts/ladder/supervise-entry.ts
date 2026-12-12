import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/bus-path.js'
import { ladderBusAt } from '../core/journal.js'
import { runSupervisor } from './supervise.js'

await runSupervisor(process.argv.slice(2), ladderBusAt(defaultBusPath(), BUS_CONTRACT, ghostLinesText))
