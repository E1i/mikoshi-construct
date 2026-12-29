import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { optionSaid, OWNER_SHELL_PORTS, requestFromWindow, sessionOfAnyClient } from '../window/window-door.js'
import { ownerAnswerProcess } from './answer-process.js'
import { invokerOf } from './say.js'
import { withOwnerShellBus } from './shell-bus.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = ownerAnswerProcess(process.argv.slice(2), {
    invoker: invokerOf(process.env, sessionOfAnyClient(process.env)),
    withBus: run => withOwnerShellBus(OWNER_SHELL_PORTS, ({ answers, requests }, channel) => run({
      answers,
      toWindow: (ts, session, request) => requestFromWindow(requests, ts, session, request),
      optionSaid: (id, option, comment) => optionSaid(requests, id, option, comment),
    }, channel)),
    now: () => new Date(),
    out: line => console.log(line),
    err: line => console.error(line),
  })
}
