import { realpathSync } from 'node:fs'
import process from 'node:process'
import { DECISIONS_DROP_REQUEST, pnpmCommand, REASON_FLAG, YES_FLAG } from '../core/command-registry/owner-commands.js'
import { sayToOwnerChannel } from '../owner/channel.js'
import { dropBeforeTheBus } from '../owner/drop-door.js'
import { invokerOf } from '../owner/say.js'
import { withOwnerShellBus } from '../owner/shell-bus.js'
import { requestDropFromOwnerShell } from '../policy/decisions-drop.js'
import { OWNER_SHELL_PORTS, runRequest, sessionOfAnyClient } from '../window/window-door.js'

const USAGE = `usage: ${pnpmCommand(DECISIONS_DROP_REQUEST)} D-N [D-M ...] [${REASON_FLAG} "<why>"] [${YES_FLAG}]`

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  process.exitCode = dropBeforeTheBus(process.argv.slice(2), USAGE, invokerOf(process.env, sessionOfAnyClient(process.env)), line => console.log(line), line => console.error(line))
    ?? withOwnerShellBus(OWNER_SHELL_PORTS, ({ requests }, channel) => {
      const now = new Date()
      return requestDropFromOwnerShell(process.argv.slice(2), USAGE, text => sayToOwnerChannel(channel, text, now), requests, now, line => console.log(line), line => console.error(line), runRequest)
    })
}
