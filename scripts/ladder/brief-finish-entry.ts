import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { readOnlyBusAt } from '../core/bus-readings.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { cardBodiesOn } from '../core/repositories/card-body-repository.js'
import { cardBodyReaderOf } from '../intake/parking-reads.js'
import { REAL_DEPS, runBriefFinish } from './brief-finish-cli.js'

process.exitCode = runBriefFinish(process.argv.slice(2), REAL_DEPS, line => process.stdout.write(`${line}\n`), cardBodyReaderOf(cardBodiesOn(readOnlyBusAt(defaultBusPath(), BUS_CONTRACT.openReadOnly))))
