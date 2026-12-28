import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { SESSION_BUS } from './composition.js'
import { runHeartbeatOn } from './heartbeat.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runHeartbeatOn(sessionBeatsAt(SESSION_BUS), claudeAdapterWith({ shiftSettings, settingsFlag }), process.env, process.argv[2], defaultBusPath(), () => new Date())
