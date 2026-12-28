import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { windowPresenceAt } from '../core/repositories/window-presence-repository.js'
import { WINDOW_SESSION_BUS } from '../supervisor/composition.js'
import { runWindowSubagent } from './window-subagents.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runWindowSubagent(windowPresenceAt(WINDOW_SESSION_BUS), process.argv.slice(2), defaultBusPath(), () => new Date())
