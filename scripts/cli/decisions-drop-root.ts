import { realpathSync } from 'node:fs'
import process from 'node:process'
import { DECISIONS_DROP_REQUEST, pnpmCommand, REASON_FLAG, YES_FLAG } from '../core/owner-commands.js'
import { invokerOf } from '../owner/say.js'
import { withOwnerShellBus } from '../owner/shell-bus.js'
import { dropBeforeTheBus, requestDropFromOwnerShell } from '../policy/decisions-drop.js'
import { OWNER_SHELL_PORTS, runRequest, SESSION_VARIABLE } from '../window/window-door.js'

const USAGE = `usage: ${pnpmCommand(DECISIONS_DROP_REQUEST)} D-N [D-M ...] [${REASON_FLAG} "<why>"] [${YES_FLAG}]`

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = dropBeforeTheBus(process.argv.slice(2), USAGE, invokerOf(process.env, process.env[SESSION_VARIABLE]), line => console.log(line), line => console.error(line))
    ?? withOwnerShellBus(OWNER_SHELL_PORTS, ({ requests }, channel) => requestDropFromOwnerShell(process.argv.slice(2), USAGE, channel, requests, new Date(), line => console.log(line), line => console.error(line), runRequest))
}
