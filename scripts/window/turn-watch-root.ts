import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { windowTurnAt } from '../core/repositories/window-watch-repository.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { WINDOW_SESSION_BUS } from '../supervisor/composition.js'
import { realTurnWatchDeps, runTurnWatch } from './turn-watch.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))
  process.exitCode = runTurnWatch(realTurnWatchDeps({ turnAt: windowTurnAt(WINDOW_SESSION_BUS), busWorktreeHome: WINDOW_SESSION_BUS.busWorktreeHome }, claudeAdapterWith({ shiftSettings, settingsFlag }), process.env, Date.now))
