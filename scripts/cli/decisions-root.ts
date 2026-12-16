import type { BusCardStates } from '../../src/card/closed.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { busHistory } from '../core/bus-history.js'
import { busCardReads, withReadOnlyBus } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card-reads.js'
import { BUSY_TIMEOUT_MS, defaultBusPath } from '../core/db.js'
import { openDatabase } from '../core/sqlite.js'
import { defaultDecisionsFile, runDecisionsRead, sessionCardOf } from '../policy/decisions/read.js'

function cardStatesOnTheBus(busPath: string): BusCardStates {
  if (!existsSync(busPath))
    return new Map()
  return withReadOnlyBus(
    file => openDatabase(file, { readOnly: true, timeout: BUSY_TIMEOUT_MS }),
    busPath,
    db => new Map(cardReadsOf(db, busCardReads(db)).cardsWithTheirLines().flatMap(card => card.state === null ? [] : [[String(card.id), card.state] as const])),
  )
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = runDecisionsRead(process.argv.slice(2), {
    decisions: defaultDecisionsFile(),
    history: busHistory(defaultBusPath()),
    bus: cardStatesOnTheBus(defaultBusPath()),
    exists: existsSync,
    read: file => readFileSync(file, 'utf8'),
    out: line => console.log(line),
    err: line => console.error(line),
    finding: line => console.error(line),
    card: sessionCardOf(process.env),
  })
}
