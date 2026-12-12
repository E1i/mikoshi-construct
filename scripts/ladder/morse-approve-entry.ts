import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/bus-path.js'
import { readOnlyBusAt } from '../core/bus-readings.js'
import { ghostJournalAt } from '../core/journal.js'
import { cardBodyReaderOf } from '../intake/parking-reads.js'
import { runMorseApprove } from './morse-approve.js'

const busPath = defaultBusPath()

await runMorseApprove(process.argv.slice(2), {
  cardBody: cardBodyReaderOf(readOnlyBusAt(busPath, BUS_CONTRACT.openReadOnly)),
  journal: ghostJournalAt(busPath, BUS_CONTRACT, ghostLinesText),
})
