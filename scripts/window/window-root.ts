import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { windowCountsAt } from '../core/repositories/window-board-repository.js'
import { WINDOW_SESSION_BUS } from '../supervisor/composition.js'
import { main } from './window.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(windowCountsAt(WINDOW_SESSION_BUS), process.argv.slice(2), defaultBusPath())
