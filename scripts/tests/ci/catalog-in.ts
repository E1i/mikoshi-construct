import type { DatabaseSync } from 'node:sqlite'
import type { CheckCatalogPort, CheckCatalogRepository } from '../../core/repositories/check-catalog-repository.js'
import { checkCatalogRepositoryOf } from '../../core/repositories/check-catalog-repository.js'

const NO_EVENTS: CheckCatalogPort = { appendEvent: () => false, events: () => [] }

export function catalogIn(db: DatabaseSync): CheckCatalogRepository {
  return checkCatalogRepositoryOf(db, NO_EVENTS)
}
