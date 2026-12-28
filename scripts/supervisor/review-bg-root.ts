import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busDirOf, pinBus } from '../core/layout/bus-path.js'
import { OsProcessTable } from '../ports/process-table.js'
import { printBg, psList } from './bg.js'
import { reviewLaunch } from './composition.js'
import { busShadowProblems, startReviewWorker } from './review-bg.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const busPath = pinBus(process.env, os.homedir(), process.cwd())
  const preflight = (): string[] => busShadowProblems(busPath)
  const table = new OsProcessTable()
  printBg(startReviewWorker(reviewLaunch(preflight), busDirOf(busPath), process.env, psList(table), table, Date.now))
}
