import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { windowTurnAt } from '../core/repositories/window-watch-repository.js'
import { WINDOW_SESSION_BUS, windowClientOfTheBus } from '../supervisor/composition.js'
import { PREFIX } from './loop.js'
import { realTurnWatchDeps, runTurnWatch } from './turn-watch.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const client = windowClientOfTheBus()
  if ('kind' in client)
    console.error(`${PREFIX}turn-watch: ${client.reason}`)
  else
    process.exitCode = runTurnWatch(realTurnWatchDeps({ turnAt: windowTurnAt(WINDOW_SESSION_BUS), busWorktreeHome: WINDOW_SESSION_BUS.busWorktreeHome }, client, process.env, Date.now))
}
