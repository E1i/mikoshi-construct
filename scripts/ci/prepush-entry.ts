import process from 'node:process'
import { CATALOG_CHECK, fillCatalog, MATRIX_CHECK } from '../cli/check-catalog.js'
import { checkMatrix } from '../cli/check-matrix.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busHistory, ghostLinesText } from '../core/bus-history.js'
import { checkCatalogsOf } from '../core/repositories/check-catalog-repository.js'
import { openDatabase } from '../core/sqlite.js'
import { BUSY_TIMEOUT_MS } from '../ports/bus-shapes.js'
import { heavyStep } from '../quality/lock.js'
import { prepush, processParts } from './prepush.js'

const UNMIGRATED_CATALOGS = checkCatalogsOf({ ...BUS_CONTRACT, open: file => openDatabase(file, { timeout: BUSY_TIMEOUT_MS }) })
const [check, ...args] = process.argv.slice(2)

if (check === CATALOG_CHECK)
  fillCatalog(UNMIGRATED_CATALOGS, { busHistory, ghostLinesText })
else if (check === MATRIX_CHECK)
  await checkMatrix(args, checkCatalogsOf(BUS_CONTRACT))
else
  process.exitCode = await prepush(processParts(heavyStep, UNMIGRATED_CATALOGS))
