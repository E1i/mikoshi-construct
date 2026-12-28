import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { windowRequestBus } from '../supervisor/composition.js'
import { HELP_FLAGS, invocationOf, printUsage, requestRepositoryOver, requestSession, runRequest } from './window-requests.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  if (argv.some(argument => HELP_FLAGS.includes(argument))) {
    printUsage(line => console.log(line))
  }
  else {
    const busPath = defaultBusPath()
    const bus = windowRequestBus()
    const db = bus.open(busPath)
    try {
      const client = claudeAdapterWith({ shiftSettings, settingsFlag })
      const invocation = invocationOf(client, process.env, ownerChannelOfBus(os.homedir(), busPath))
      process.exitCode = runRequest(requestRepositoryOver(bus)(db), argv, new Date(), requestSession(client, process.env), line => console.log(line), invocation)
    }
    finally {
      db.close()
    }
  }
}
