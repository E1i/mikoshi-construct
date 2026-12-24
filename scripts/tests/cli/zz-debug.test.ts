import { DatabaseSync } from 'node:sqlite'
import { it } from 'vitest'
import { Rejection } from '../../core/stored-event.js'
import { BOARD_BUS } from '../bus/board-on-fake.js'
import { busOnFakeStore, openBusWaitOnFakeStore } from '../bus/bus-fake.js'
import { mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'

it('debug', () => {
  const bench = mergeBench()
  const id = openBusWaitOnFakeStore(Rejection)(bench.db, [], '2026-12-24T09:00:00.000Z', 'policy', { need: 'decision', text: 'x', card: 1900 })
  const reduced = busOnFakeStore(DatabaseSync, Rejection).reduce(bench.db, 'pending', projectionsOnTheFake())
  const other = new DatabaseSync(bench.busPath, { readOnly: true })
  throw new Error(JSON.stringify([id, reduced, bench.db.isTransaction, bench.db.location(), bench.busPath, bench.db.prepare('SELECT * FROM owner_waits').all(), other.prepare('SELECT * FROM owner_waits').all(), other.prepare('SELECT payload FROM events WHERE id > 6').all(), BOARD_BUS.lastReducedOwnerWaits(bench.db)], null, 1))
})
