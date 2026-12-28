import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { STATUS_CONTEXT, STATUS_OFF_FILE } from '../core/pr/pr-status.js'
import { TICK_MS } from '../core/session/cadence.js'
import { ghApi, ghApiPost } from '../ports/github.js'
import { OsProcessTable } from '../ports/process-table.js'
import { psList } from './bg.js'
import { busContract, gateRunSpoolPlaces, openComposedBus, recordOwnStart, WINDOW_SESSION_BUS } from './composition.js'
import { GateRunSpool } from './gate-run-spool.js'
import { ownIdentity } from './recorded-worker.js'
import { REDUCER_PERIOD_MS, startReducerLoop } from './reducer-loop.js'
import { bothThreads, busRunRepository, cardStandings, composeBusTick, holdRunLock, PREFIX, startBoardThread, startBus, superviseUntilEnd, tickWhileReducing } from './run.js'
import { stampLogOutput } from './stamp.js'

async function main(): Promise<number> {
  const busPath = busContract().defaultPath()
  const table = new OsProcessTable()
  const lock = holdRunLock(busPath, psList(table))
  if (lock.exitCode !== 0) {
    console.error(lock.stderr.join('\n'))
    return lock.exitCode
  }
  busContract().convertBusAtStart(busPath, { prefix: PREFIX }).forEach(line => console.log(line))
  const db = openComposedBus(busPath)
  recordOwnStart(db, 'run', process.env, () => ownIdentity(table))
  const closed = startBus(db, () => new Date())
  if (closed.length > 0)
    console.log(`${PREFIX}closed the owner waits of ended cards: ${closed.join(', ')}`)
  const spool = new GateRunSpool(busRunRepository(db), gateRunSpoolPlaces(process.env, busPath, process.cwd()), PREFIX)
  const archive = busContract().archiveOf(busPath, { db, standings: cardStandings, now: () => Date.now(), prefix: PREFIX })
  const { busTick } = composeBusTick(db, busPath, ghApi(process.cwd()), ghApiPost(process.cwd()), () => new Date(), os.homedir(), process.env, () => [...spool.step(), ...archive.step()], 'own-thread')
  const reducer = startReducerLoop(busPath, os.homedir())
  const board = startBoardThread(db, busPath)
  console.log(`${PREFIX}${busPath}, shadow mode: the reducer with the window requests every ${REDUCER_PERIOD_MS / 1000} s on its own connection in its own thread; NetWatch, the queues and the ${STATUS_CONTEXT} status check on each open PR head unless ${STATUS_OFF_FILE} sits beside it every ${TICK_MS / 1000} s; ${board.file} with ${board.dataFile} every ${WINDOW_SESSION_BUS.BOARD_TIMER_PERIOD_MS / 1000} s on a read-only connection in its own thread; no workers`)
  return superviseUntilEnd(() => tickWhileReducing(busTick, reducer), bothThreads(reducer, board), () => db.close())
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  process.exitCode = await main()
}
