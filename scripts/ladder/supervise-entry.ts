import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { ghostLinesText } from '../core/bus-history.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { CLIENT_REFUSED } from '../ports/client/index.js'
import { clientAdapterOfTheBus } from '../supervisor/composition.js'
import { ladderBusAt } from './journal.js'
import { runSupervisor } from './supervise.js'

async function superviseOnTheRecordedClient(argv: string[]): Promise<void> {
  const client = clientAdapterOfTheBus('ghost')
  if ('kind' in client) {
    console.error(`[ladder] ${CLIENT_REFUSED}: ${client.reason}`)
    process.exitCode = 1
    return
  }
  await runSupervisor(argv, client, ladderBusAt(defaultBusPath(), BUS_CONTRACT, ghostLinesText))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await superviseOnTheRecordedClient(process.argv.slice(2))
