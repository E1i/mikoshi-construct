import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { windowClientOfTheBus, windowRequestBus } from '../supervisor/composition.js'
import { HELP_FLAGS, invocationOf, printUsage, requestRepositoryOver, requestSession, runRequest } from './window-requests.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  if (argv.some(argument => HELP_FLAGS.includes(argument))) {
    printUsage(line => console.log(line))
  }
  else {
    const client = windowClientOfTheBus()
    if ('kind' in client) {
      console.error(`bus:request: ${client.reason}`)
      process.exit(1)
    }
    const busPath = defaultBusPath()
    const bus = windowRequestBus()
    const db = bus.open(busPath)
    try {
      const invocation = invocationOf(process.env, ownerChannelOfBus(os.homedir(), busPath))
      process.exitCode = runRequest(requestRepositoryOver(bus)(db), argv, new Date(), requestSession(client, process.env), line => console.log(line), invocation)
    }
    finally {
      db.close()
    }
  }
}
