import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { readOnlyBusAt } from '../core/bus-readings.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { cardBodiesOn } from '../core/repositories/card-body-repository.js'
import { cardBodyReaderOf } from '../intake/parking-reads.js'
import { ghostJournalAt } from './journal.js'
import { runMorseApprove } from './morse-approve.js'

const busPath = defaultBusPath()

await runMorseApprove(process.argv.slice(2), {
  cardBody: cardBodyReaderOf(cardBodiesOn(readOnlyBusAt(busPath, BUS_CONTRACT.openReadOnly))),
  journal: ghostJournalAt(busPath, BUS_CONTRACT, ghostLinesText),
})
