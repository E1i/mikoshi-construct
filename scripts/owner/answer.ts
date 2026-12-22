import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ownerAnswerReads, requestFromWindow, SESSION_VARIABLE } from '../window/window-door.js'
import { ownerAnswerProcess } from './answer-process.js'
import { invokerOf } from './say.js'
import { withOwnerShellBus } from './shell-bus.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = ownerAnswerProcess(process.argv.slice(2), {
    invoker: invokerOf(process.env, process.env[SESSION_VARIABLE]),
    withBus: withOwnerShellBus,
    toWindow: requestFromWindow,
    readsOf: ownerAnswerReads,
    now: () => new Date(),
    out: line => console.log(line),
    err: line => console.error(line),
  })
}
