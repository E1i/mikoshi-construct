import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { vi } from 'vitest'
import { BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE } from '../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../core/layout/session-marks.js'
import { RAISED_VARIABLE } from '../core/session/roles.js'
import { isVariableOfAnyClient } from '../ports/client/index.js'
import { LIMIT_FILE_NAME, MACHINE_DIR_NAME_VARIABLE, machineDirOf } from '../ports/machine-limit-file.js'
import { busWithCardStarted } from '../tests/ghosts/card-started-bus.js'

const LAUNCHING_SESSION_VARIABLES = [CARD_VARIABLE, WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE, RAISED_VARIABLE]

for (const name of [GH_ACCOUNT_VARIABLE, ...LAUNCHING_SESSION_VARIABLES, ...Object.keys(process.env).filter(isVariableOfAnyClient)])
  delete process.env[name]
const ownMachineDir = mkdtempSync(path.join(tmpdir(), 'machine-of-a-test-file-'))
copyFileSync(path.join(machineDirOf(), LIMIT_FILE_NAME), path.join(ownMachineDir, LIMIT_FILE_NAME))
process.env[MACHINE_DIR_NAME_VARIABLE] = ownMachineDir
process.env[BUS_DB_VARIABLE] = busWithCardStarted([]).file
vi.resetModules()
