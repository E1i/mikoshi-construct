import type { GitHubPost } from '../core/pr-status.js'
import type { BusRunPort, BusRunRepository } from '../core/repositories/bus-run-repository.js'
import type { GitHub } from '../ports/github.js'
import type { Poll } from '../ports/netwatch.js'
import type { BgResult, ProcessList } from './bg.js'
import type { BoardThreadDown, CardStanding, ComposedTickOn, NetWatchReading, ReducerPlacement, RunBus, Tick } from './run-process.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { startBoardTimer } from '../cli/board-page.js'
import { unprovenHolderQuestion } from '../core/bus-questions.js'
import { TICK_MS } from '../core/cadence.js'
import { all as pullRequests } from '../core/pr-readings.js'
import { setStepStatuses, STATUS_CONTEXT, STATUS_OFF_FILE } from '../core/pr-status.js'
import { busRunRepositoryOf, cardStandingsOf, eventsWakerOf, reducerRecordsOf } from '../core/repositories/bus-run-repository.js'
import { pullRequestObservationRepositoryOf } from '../core/repositories/pull-request-observation-repository.js'
import { stalledRoundsOf } from '../core/repositories/round-repository.js'
import { sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { requestToolRecordsOf } from '../core/repositories/window-request-repository.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { decisionWritesOfBus } from '../policy/decisions/projection.js'
import { ghApi, ghApiPost } from '../ports/github.js'
import { NetWatch, pollLine } from '../ports/netwatch.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { requestRepositoryOver, WindowRequests } from '../window/window-requests.js'
import { alive, psList, RUN_SCRIPT } from './bg.js'
import { closeWaitsOfEndedCardsOn } from './card-waits.js'
import { busContract, busProjections, cardBusOfTheBus, cardReadsOfTheBus, cardTransitions, clientAdapterOfTheBus, composeBus, deadEndParts, DECISION_EVENT_READS, deriveQueuesOfTheBus, gateRunSpoolPlaces, LEASE_HOLDER_BUS, NETWATCH_BUS, openComposedBus, recordOwnStart, requiredCheckAt, sessionBeatsOfTheBus, STATUS_BUS, SUPERVISOR_BUS, WINDOW_SESSION_BUS, windowRequestBus } from './composition.js'
import { GateRunSpool } from './gate-run-spool.js'
import { REDUCER_PERIOD_MS, ReducerPass, startReducerLoop } from './reducer-loop.js'
import { boardThreadDownRecorderOn, boardThreadDownUnrecordedLineOf, bothThreads, BusTickOn, composeBusTickOn, composeReducerPassOn, holdRunLockOn, keepBoardThreadOn, PREFIX, QUIET_REDUCED_MS, reducerLoopOn, startBoardThreadOn, startBusOn, superviseUntilEnd, tickLinesOn, tickOrLockedOn, tickWhileReducingOn } from './run-process.js'
import { stampLogOutput } from './stamp.js'

export * from './run-process.js'

type BusConnection = ReturnType<typeof SUPERVISOR_BUS.openBus>
type Projections = Omit<ReturnType<typeof busProjections>, 'report'>
export type ComposedTick = ComposedTickOn

const RUN_BUS: RunBus = {
  supervisor: SUPERVISOR_BUS,
  dirOf: busContract().dirOf,
  openBeats: sessionBeatsAt(LEASE_HOLDER_BUS.heartbeats),
  ownerWait: (busPath, ts, text, command) => {
    const db = SUPERVISOR_BUS.openBus(busPath)
    try {
      return busContract().openOwnerWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, busContract().queueActor, { need: 'command', question: unprovenHolderQuestion(text), command, lift: { on: ['owner-answer'] } })
    }
    finally {
      db.close()
    }
  },
  boardThread: busContract().boardTimerProcess,
  boardPeriodMs: WINDOW_SESSION_BUS.BOARD_TIMER_PERIOD_MS,
  pollLine: poll => pollLine(poll as Poll),
  boardTimer: startBoardTimer,
  answersSignal: alive,
}

const BUS_RUN_PORT: BusRunPort = {
  ...SUPERVISOR_BUS,
  cardTransitions,
  cardReads: cardReadsOfTheBus,
  pullRequests,
  closeWaitsOfEndedCards: (db, ts) => closeWaitsOfEndedCardsOn(cardBusOfTheBus(db), ts),
}

const busRunRepository = (db: BusConnection): BusRunRepository => busRunRepositoryOf(db, BUS_RUN_PORT)

type TickSteps = ConstructorParameters<typeof BusTickOn> extends [unknown, unknown, unknown, unknown, ...infer Steps] ? Steps : never

export class BusTick extends BusTickOn {
  constructor(db: BusConnection, reducedInline: Projections | null, netWatch: NetWatchReading, clock: () => Date, requests: () => void = () => {}, ...steps: TickSteps) {
    composeBus(db)
    super(ts => deriveQueuesOfTheBus(db, ts), reducedInline === null ? null : new ReducerPass(reducerRecordsOf(db, SUPERVISOR_BUS, reducedInline), clock, requests), netWatch, clock, ...steps)
  }
}

export const BOARD_THREAD = RUN_BUS.boardThread
export const holdRunLock = (busPath: string, processes: ProcessList, self?: number, nowMs?: number): BgResult => holdRunLockOn(RUN_BUS, busPath, processes, self, nowMs)
export const tickLines = (tick: Tick): string[] => tickLinesOn(RUN_BUS, tick)
export const tickOrLocked = (busTick: BusTickOn): string[] => tickOrLockedOn(RUN_BUS, busTick)
export const openReducerBus = (busPath: string): BusConnection => SUPERVISOR_BUS.openBus(busPath)
export const reducerLoopOf = (pass: ReducerPass, periodMs: number): ReturnType<typeof reducerLoopOn> => reducerLoopOn(RUN_BUS, pass, periodMs)
export const startBus = (db: BusConnection, clock: () => Date): string[] => startBusOn(busRunRepository(db), clock)
export const cardStandings = (db: BusConnection): CardStanding[] => cardStandingsOf(db, BUS_RUN_PORT)
export const boardThreadDownUnrecordedLine = (error: unknown): string => boardThreadDownUnrecordedLineOf(RUN_BUS.boardThread, error)
export const keepBoardThread = (busPath: string, periodMs?: number, spawn?: Parameters<typeof keepBoardThreadOn>[3], down?: (down: BoardThreadDown) => void, now?: () => number): ReturnType<typeof keepBoardThreadOn> => keepBoardThreadOn(RUN_BUS, busPath, periodMs, spawn, down, now)
export const boardThreadDownRecorder = (db: BusConnection): ((down: BoardThreadDown) => void) => boardThreadDownRecorderOn(busRunRepository(db))
export const startBoardThread = (db: BusConnection, busPath: string, periodMs: number = RUN_BUS.boardPeriodMs, spawn?: Parameters<typeof startBoardThreadOn>[4]): ReturnType<typeof startBoardThreadOn> => startBoardThreadOn(RUN_BUS, busRunRepository(db), busPath, periodMs, spawn)
export const tickWhileReducing = (busTick: Parameters<typeof tickWhileReducingOn>[1], reducer: Parameters<typeof tickWhileReducingOn>[2]): string[] => tickWhileReducingOn(RUN_BUS, busTick, reducer)

export function composeReducerPass(db: BusConnection, busPath: string, clock: () => Date, home: string, repo: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = console.log, quietMs: number = QUIET_REDUCED_MS): ReducerPass {
  composeBus(db)
  const projections = busProjections()
  const requestBus = windowRequestBus()
  const tools = realRequestTools(requestToolRecordsOf(db, requestBus), decisionWritesOfBus(db, busPath, () => new Date(), projections, DECISION_EVENT_READS), busPath, repo, env)
  return composeReducerPassOn({
    records: reducerRecordsOf(db, SUPERVISOR_BUS, projections),
    waker: eventsWakerOf(db, SUPERVISOR_BUS),
    requests: new WindowRequests(requestRepositoryOver(requestBus)(db), clock, tools, ownerChannelOfBus(home, busPath)),
  }, busPath, clock, log, quietMs)
}

export function composeBusTick(db: BusConnection, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string, spools: () => string[] = () => [], placement: ReducerPlacement = 'inline'): ComposedTick {
  composeBus(db)
  return composeBusTickOn({
    reducer: placement === 'inline' ? composeReducerPass(db, busPath, clock, home, process.cwd(), process.env, console.log, 0) : null,
    netWatch: new NetWatch(NETWATCH_BUS, pullRequestObservationRepositoryOf(db, NETWATCH_BUS), sessionBeatsOfTheBus(db), gitHub, clock, RUN_SCRIPT, () => requiredCheckAt()),
    deriveQueues: ts => deriveQueuesOfTheBus(db, ts),
    setStatuses: () => setStepStatuses(STATUS_BUS, db, post, clock),
    client: clientAdapterOfTheBus(),
    stalledRounds: stalledRoundsOf(db, cardTransitions()),
    deadEnds: deadEndParts(db),
    spools,
  }, busPath, clock)
}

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
  const spool = new GateRunSpool(busRunRepository(db), gateRunSpoolPlaces(process.env, busPath, process.cwd()), PREFIX)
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
