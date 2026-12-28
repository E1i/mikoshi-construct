import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { ghostJournalAt } from './journal.js'
import { runVerdict } from './verdict.js'

await runVerdict(process.argv.slice(2), ghostJournalAt(defaultBusPath(), BUS_CONTRACT, ghostLinesText))
