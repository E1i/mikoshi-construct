import type { DatabaseSync } from 'node:sqlite'
import type { BusContract } from '../ports/bus-contract.js'
import type { CheckCatalogRepository, CheckCatalogs } from '../quality/check-catalog-tables.js'
import { existsSync } from 'node:fs'
import { readBodyCard } from '../../../src/card/grammar.js'
import { CARD_BODIES, cardOfBranch } from '../card/card-bodies.js'
import { cardBodyReadsOf } from '../card/card-body-reads.js'
import { GATE_RUN } from '../events/events.js'
import { checkCatalogTablesOf, hasTable } from '../quality/check-catalog-tables.js'

export type { Catalog, CheckCatalogReader, CheckCatalogReads, CheckCatalogRepository, CheckCatalogs, CheckTest, RecordedMutation } from '../quality/check-catalog-tables.js'
export { checkCatalogReadsOf } from '../quality/check-catalog-tables.js'

export type CheckCatalogPort = Pick<BusContract, 'appendEvent' | 'events'>

export interface CheckCatalogBus extends CheckCatalogPort {
  open: (busPath: string) => DatabaseSync
  openReadOnly: (busPath: string) => DatabaseSync
}

function sizeOfText(text: string | null): string | undefined {
  const parsed = text === null ? null : readBodyCard(text)
  return parsed?.kind === 'card' ? parsed.card.size : undefined
}

export function checkCatalogRepositoryOf(db: DatabaseSync, port: CheckCatalogPort): CheckCatalogRepository {
  const bodies = cardBodyReadsOf(db)
  return {
    ...checkCatalogTablesOf(db),
    ...bodies,
    cardOfBranch: branch => hasTable(db, CARD_BODIES) ? cardOfBranch(db, branch) : null,
    sizeOfCard: card => sizeOfText(bodies.textOf(card)),
    gateRunsOf: card => port.events(db, { card, types: [GATE_RUN] }).map(row => row.data),
    append: event => port.appendEvent(db, event),
  }
}

export function checkCatalogsOf(bus: CheckCatalogBus): CheckCatalogs {
  const closedAfter = <T>(db: DatabaseSync, use: (catalog: CheckCatalogRepository) => T): T => {
    try {
      return use(checkCatalogRepositoryOf(db, bus))
    }
    finally {
      db.close()
    }
  }
  return {
    read: (busPath, absent, use) => existsSync(busPath) ? closedAfter(bus.openReadOnly(busPath), use) : absent,
    write: (busPath, use) => closedAfter(bus.open(busPath), use),
  }
}
