import process from 'node:process'
import { vi } from 'vitest'
import { ENTRYPOINT_VARIABLE } from '../../.claude/hooks/tab-window.mjs'
import { BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE } from '../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../core/layout/session-marks.js'
import { RAISED_VARIABLE } from '../core/session/roles.js'
import { SESSION_VARIABLE } from '../ports/client/claude/adapter.js'
import { busWithCardStarted } from '../tests/ghosts/card-started-bus.js'

const LAUNCHING_SESSION_VARIABLES = [CARD_VARIABLE, WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE, ENTRYPOINT_VARIABLE, SESSION_VARIABLE, RAISED_VARIABLE]

for (const name of [GH_ACCOUNT_VARIABLE, ...LAUNCHING_SESSION_VARIABLES])
  delete process.env[name]
process.env[BUS_DB_VARIABLE] = busWithCardStarted([]).file
vi.resetModules()
