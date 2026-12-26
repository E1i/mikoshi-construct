import type { CardDropBus } from '../../src/commands/board/card-drop.js'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { cardDropsOn } from '../../src/commands/board/card-drop.js'
import { exitOnceYielded, runLiveBoard, serveLiveBoard } from '../../src/commands/board/index.js'
import { inAWindowOrCardSession } from '../../src/commands/board/server.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'
import { REQUEST_DONE, REQUEST_REFUSED, WINDOW_REQUEST } from '../core/events.js'
import { constructCommand } from '../core/owner-commands.js'
import { ownerDropAsked } from '../owner/answer-process.js'
import { invokerOf, OWNER_CHANNEL_HOME, refuseWithoutOwnerIdentity } from '../owner/channel.js'
import { withOwnerShellBus } from '../owner/shell-bus.js'
import { OWNER_SHELL_PORTS, requestFromWindow } from '../window/window-door.js'
import { BOARD_BUS } from './board-page/board-bus.js'

const DROPS_OF_THE_BUS: CardDropBus = {
  ask: (busPath, card, reason) => withOwnerShellBus(OWNER_SHELL_PORTS, ({ requests }, channel) => ownerDropAsked((ts, session, request) => requestFromWindow(requests, ts, session, request), channel, new Date(), card, reason), busPath),
  answerTo: (busPath, request) => BOARD_BUS.readOnly(busPath, (db) => {
    const answered = BOARD_BUS.latest(db, { types: [REQUEST_DONE, REQUEST_REFUSED], keys: [`${WINDOW_REQUEST}:${request}:answered`] })
    return answered === null ? null : { done: answered.type === REQUEST_DONE, detail: String(answered.data?.detail ?? answered.type) }
  }),
}

async function main(): Promise<void> {
  const ui = createUi(resolveTheme({}))
  const drops = cardDropsOn(homedir(), DROPS_OF_THE_BUS)
  const opening = await runLiveBoard(ui, process.env, path.join(homedir(), OWNER_CHANNEL_HOME), inAWindowOrCardSession(env => invokerOf(env, null)), (env, ownerDirectory, inSession) => serveLiveBoard(env, ownerDirectory, inSession, undefined, undefined, undefined, drops))
  if (opening.status === 'refused')
    return refuseWithoutOwnerIdentity(constructCommand('board'), invokerOf(process.env, null))
  await exitOnceYielded(ui, opening)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  await main()
