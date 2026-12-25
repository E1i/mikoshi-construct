import type { DatabaseSync } from 'node:sqlite'
import type { GitHubPost } from '../core/pr-status.js'
import type { GitHub } from '../ports/github.js'
import type { Poll } from '../ports/netwatch.js'
import type { BgResult, ProcessList } from './bg.js'
import type { BoardThreadDown, CardStanding, ComposedTickOn, ReducerPlacement, RunBus, Tick } from './run-process.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { startBoardTimer } from '../cli/board-page.js'
import { unprovenHolderQuestion } from '../core/bus-questions.js'
import { TICK_MS } from '../core/cadence.js'
import { STATUS_CONTEXT, STATUS_OFF_FILE } from '../core/pr-status.js'
import { pullRequestObservationRepositoryOf } from '../core/repositories/pull-request-observation-repository.js'
import { stalledRoundsOf } from '../core/repositories/round-repository.js'
import { requestToolRecordsOf } from '../core/repositories/window-request-repository.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { decisionWritesOfBus } from '../policy/decisions/projection.js'
import { ghApi, ghApiPost } from '../ports/github.js'
import { NetWatch, pollLine } from '../ports/netwatch.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { requestRepositoryOver, WindowRequests } from '../window/window-requests.js'
import { alive, psList } from './bg.js'
import { busContract, busProjections, cardBusOfTheBus, cardReadsOfTheBus, cardTransitions, clientAdapterOfTheBus, composeBus, deadEndParts, DECISION_EVENT_READS, deriveQueuesOfTheBus, gateRunSpoolPlaces, LEASE_HOLDER_BUS, NETWATCH_BUS, openComposedBus, recordOwnStart, requiredCheckAt, sessionBeatsOfTheBus, STATUS_BUS, SUPERVISOR_BUS, WINDOW_SESSION_BUS, windowRequestBus } from './composition.js'
import { GateRunSpool } from './gate-run-spool.js'
import { REDUCER_PERIOD_MS, startReducerLoop } from './reducer-loop.js'
import { boardThreadDownRecorderOn, boardThreadDownUnrecordedLineOf, bothThreads, BusTickOn, cardStandingsOn, composeBusTickOn, composeReducerPassOn, holdRunLockOn, keepBoardThreadOn, PREFIX, reducerLoopOn, startBoardThreadOn, startBusOn, superviseUntilEnd, tickLinesOn, tickOrLockedOn, tickWhileReducingOn } from './run-process.js'
import { stampLogOutput } from './stamp.js'

export * from './run-process.js'

type Projections = Omit<ReturnType<typeof busProjections>, 'report'>
export type ComposedTick = ComposedTickOn<Projections>

const RUN_BUS: RunBus<Projections> = {
  supervisor: SUPERVISOR_BUS,
  dirOf: busContract().dirOf,
  holders: LEASE_HOLDER_BUS,
  ownerWait: (db, ts, text, command) => busContract().openOwnerWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, busContract().queueActor, { need: 'command', question: unprovenHolderQuestion(text), command, lift: { on: ['owner-answer'] } }),
  cardReads: cardReadsOfTheBus,
  endedCardBus: cardBusOfTheBus,
  compose: composeBus,
  projections: busProjections,
  deriveQueues: deriveQueuesOfTheBus,
  statusBus: STATUS_BUS,
  client: clientAdapterOfTheBus,
  stalledRounds: db => stalledRoundsOf(db, cardTransitions()),
  deadEndParts: db => deadEndParts(db),
  boardThread: busContract().boardTimerProcess,
  boardPeriodMs: WINDOW_SESSION_BUS.BOARD_TIMER_PERIOD_MS,
  netWatchOf: (db, gitHub, clock, name) => new NetWatch(NETWATCH_BUS, pullRequestObservationRepositoryOf(db, NETWATCH_BUS), sessionBeatsOfTheBus(db), gitHub, clock, name, () => requiredCheckAt()),
  pollLine: poll => pollLine(poll as Poll),
  boardTimer: startBoardTimer,
  answersSignal: alive,
  windowRequests: (db, busPath, clock, home, repo, env, projections) => {
    const requestBus = windowRequestBus()
    return new WindowRequests(requestRepositoryOver(requestBus)(db), clock, realRequestTools(requestToolRecordsOf(db, requestBus), decisionWritesOfBus(db, busPath, () => new Date(), projections, DECISION_EVENT_READS), busPath, repo, env), ownerChannelOfBus(home, busPath))
  },
}

type BusTickArgs = ConstructorParameters<typeof BusTickOn<Projections>> extends [unknown, ...infer Rest] ? Rest : never

export class BusTick extends BusTickOn<Projections> {
  constructor(...args: BusTickArgs) {
    super(RUN_BUS, ...args)
  }
}

export const BOARD_THREAD = RUN_BUS.boardThread
export const holdRunLock = (busPath: string, processes: ProcessList, self?: number, nowMs?: number): BgResult => holdRunLockOn(RUN_BUS, busPath, processes, self, nowMs)
export const tickLines = (tick: Tick): string[] => tickLinesOn(RUN_BUS, tick)
export const tickOrLocked = (busTick: BusTickOn<Projections>): string[] => tickOrLockedOn(RUN_BUS, busTick)
export const composeReducerPass = (db: DatabaseSync, busPath: string, clock: () => Date, home: string, repo?: string, env?: NodeJS.ProcessEnv, log?: (line: string) => void, quietMs?: number): ReturnType<typeof composeReducerPassOn<Projections>> => composeReducerPassOn(RUN_BUS, db, busPath, clock, home, repo, env, log, quietMs)
export const openReducerBus = (busPath: string): DatabaseSync => SUPERVISOR_BUS.openBus(busPath)
export const reducerLoopOf = (pass: ReturnType<typeof composeReducerPass>, periodMs: number): ReturnType<typeof reducerLoopOn> => reducerLoopOn(RUN_BUS, pass, periodMs)
export const composeBusTick = (db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string, spools?: () => string[], placement?: ReducerPlacement): ComposedTick => composeBusTickOn(RUN_BUS, db, busPath, gitHub, post, clock, home, spools, placement)
export const startBus = (db: DatabaseSync, clock: () => Date): string[] => startBusOn(RUN_BUS, db, clock)
export const cardStandings = (db: DatabaseSync): CardStanding[] => cardStandingsOn(RUN_BUS, db)
export const boardThreadDownUnrecordedLine = (error: unknown): string => boardThreadDownUnrecordedLineOf(RUN_BUS.boardThread, error)
export const keepBoardThread = (busPath: string, periodMs?: number, spawn?: Parameters<typeof keepBoardThreadOn>[3], down?: (down: BoardThreadDown) => void, now?: () => number): ReturnType<typeof keepBoardThreadOn> => keepBoardThreadOn(RUN_BUS, busPath, periodMs, spawn, down, now)
export const boardThreadDownRecorder = (db: DatabaseSync): ((down: BoardThreadDown) => void) => boardThreadDownRecorderOn(RUN_BUS, db)
export const startBoardThread = (db: DatabaseSync, busPath: string, periodMs: number = RUN_BUS.boardPeriodMs, spawn?: Parameters<typeof startBoardThreadOn>[4]): ReturnType<typeof startBoardThreadOn> => startBoardThreadOn(RUN_BUS, db, busPath, periodMs, spawn)
export const tickWhileReducing = (busTick: Parameters<typeof tickWhileReducingOn>[1], reducer: Parameters<typeof tickWhileReducingOn>[2]): string[] => tickWhileReducingOn(RUN_BUS, busTick, reducer)

async function main(): Promise<number> {
  const busPath = busContract().defaultPath()
  const lock = holdRunLock(busPath, psList())
  if (lock.exitCode !== 0) {
    console.error(lock.stderr.join('\n'))
    return lock.exitCode
  }
  busContract().convertBusAtStart(busPath, { prefix: PREFIX }).forEach(line => console.log(line))
  const db = openComposedBus(busPath)
  recordOwnStart(db, 'run')
  const closed = startBus(db, () => new Date())
  if (closed.length > 0)
    console.log(`${PREFIX}closed the owner waits of ended cards: ${closed.join(', ')}`)
  const spool = new GateRunSpool(SUPERVISOR_BUS, db, gateRunSpoolPlaces(process.env, busPath, process.cwd()), PREFIX)
  const archive = busContract().archiveOf(busPath, { db, standings: cardStandings, now: () => Date.now(), prefix: PREFIX })
  const { busTick } = composeBusTick(db, busPath, ghApi(process.cwd()), ghApiPost(process.cwd()), () => new Date(), os.homedir(), () => [...spool.step(), ...archive.step()], 'own-thread')
  const reducer = startReducerLoop(busPath, os.homedir())
  const board = startBoardThread(db, busPath)
  console.log(`${PREFIX}${busPath}, shadow mode: the reducer with the window requests every ${REDUCER_PERIOD_MS / 1000} s on its own connection in its own thread; NetWatch, the queues and the ${STATUS_CONTEXT} status check on each open PR head unless ${STATUS_OFF_FILE} sits beside it every ${TICK_MS / 1000} s; ${board.file} with ${board.dataFile} every ${RUN_BUS.boardPeriodMs / 1000} s on a read-only connection in its own thread; no workers`)
  return superviseUntilEnd(() => tickWhileReducing(busTick, reducer), bothThreads(reducer, board), () => db.close())
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  process.exitCode = await main()
}
