import type { WatchedBus } from '../ports/netwatch.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { pullRequestObservationRepositoryOf } from '../core/repositories/pull-request-observation-repository.js'
import { watchTheNetwork } from '../ports/netwatch.js'
import { NETWATCH_BUS, requiredCheckAt, SESSION_BUS, sessionBeatsOfTheBus } from './composition.js'

export function standaloneRequiredCheck(): string {
  return requiredCheckAt()
}

function watchedBusAt(busPath: string): WatchedBus {
  const db = SESSION_BUS.openBus(busPath)
  return { pullRequests: pullRequestObservationRepositoryOf(db, NETWATCH_BUS), beats: sessionBeatsOfTheBus(db), close: () => db.close() }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await watchTheNetwork(NETWATCH_BUS, watchedBusAt, standaloneRequiredCheck, process.argv.includes('--once'))
