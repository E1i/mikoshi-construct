import type { GitHubPost } from '../core/pr/pr-status.js'
import type { BusRunPort, BusRunRepository } from '../core/repositories/bus-run-repository.js'
import type { GitHub } from '../ports/github.js'
import type { Poll } from '../ports/netwatch.js'
import type { BgResult, ProcessList } from './bg.js'
import type { BoardThreadDown, CardStanding, ComposedTickOn, NetWatchReading, ReducerPlacement, RunBus, Tick } from './run-process.js'
import process from 'node:process'
import { startBoardTimer } from '../cli/board-page.js'
import { unprovenHolderQuestion } from '../core/ports/bus-questions.js'
import { all as pullRequests } from '../core/pr/pr-readings.js'
import { setStepStatuses } from '../core/pr/pr-status.js'
import { busRunRepositoryOf, cardStandingsOf, eventsWakerOf, reducerRecordsOf } from '../core/repositories/bus-run-repository.js'
import { pullRequestObservationRepositoryOf } from '../core/repositories/pull-request-observation-repository.js'
import { stalledRoundsOf } from '../core/repositories/round-repository.js'
import { sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { requestToolRecordsOf } from '../core/repositories/window-request-repository.js'
import { realProcesses } from '../nodes/restart/chain-process.js'
import { ownerChannelOfBus, unreadWordsOf } from '../owner/channel.js'
import { decisionWritesOfBus } from '../policy/decisions/projection.js'
import { decisionsDisk } from '../ports/decisions-disk.js'
import { NetWatch, pollLine } from '../ports/netwatch.js'
import { OsProcessTable } from '../ports/process-table.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { requestRepositoryOver, WindowRequestRunner } from '../window/window-requests.js'
import { alive, RUN_SCRIPT } from './bg.js'
import { closeWaitsOfEndedCardsOn } from './card-waits.js'
import { busContract, busProjections, cardBusOfTheBus, cardReadsOfTheBus, cardTransitions, clientProcessesOfTheBus, composeBus, deadEndParts, decisionsOfTheBus, deriveQueuesOfTheBus, LEASE_HOLDER_BUS, NETWATCH_BUS, requiredCheckAt, sessionBeatsOfTheBus, STATUS_BUS, SUPERVISOR_BUS, WINDOW_SESSION_BUS, windowRequestBus } from './composition.js'
import { tickTables } from './machine-table.js'
import { ReducerPass } from './reducer-loop.js'
import { boardThreadDownRecorderOn, boardThreadDownUnrecordedLineOf, BusTickOn, composeBusTickOn, composeReducerPassOn, holdRunLockOn, keepBoardThreadOn, QUIET_REDUCED_MS, reducerLoopOn, startBoardThreadOn, startBusOn, tickLinesOn, tickOrLockedOn, tickWhileReducingOn } from './run-process.js'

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

export const busRunRepository = (db: BusConnection): BusRunRepository => busRunRepositoryOf(db, BUS_RUN_PORT)

type TickSteps = ConstructorParameters<typeof BusTickOn> extends [unknown, unknown, unknown, unknown, ...infer Steps] ? Steps : never

export class BusTick extends BusTickOn {
  constructor(db: BusConnection, reducedInline: Projections | null, netWatch: NetWatchReading, clock: () => Date, requests: () => void = () => {}, ...steps: TickSteps) {
    composeBus(db)
    super(ts => deriveQueuesOfTheBus(db, ts), reducedInline === null ? null : new ReducerPass(reducerRecordsOf(db, SUPERVISOR_BUS, reducedInline), clock, requests), netWatch, clock, ...steps)
  }
}

export const BOARD_THREAD = RUN_BUS.boardThread
export const holdRunLock = (busPath: string, processes: ProcessList, self: number = process.pid, nowMs: number = Date.now()): BgResult => holdRunLockOn(RUN_BUS, busPath, processes, self, nowMs)
export const tickLines = (tick: Tick): string[] => tickLinesOn(RUN_BUS, tick)
export const tickOrLocked = (busTick: BusTickOn): string[] => tickOrLockedOn(RUN_BUS, busTick)
export const openReducerBus = (busPath: string): BusConnection => SUPERVISOR_BUS.openBus(busPath)
export const reducerLoopOf = (pass: ReducerPass, periodMs: number): ReturnType<typeof reducerLoopOn> => reducerLoopOn(RUN_BUS, pass, periodMs)
export const startBus = (db: BusConnection, clock: () => Date): string[] => startBusOn(busRunRepository(db), clock)
export const cardStandings = (db: BusConnection): CardStanding[] => cardStandingsOf(db, BUS_RUN_PORT)
export const boardThreadDownUnrecordedLine = (error: unknown): string => boardThreadDownUnrecordedLineOf(RUN_BUS.boardThread, error)
export const keepBoardThread = (busPath: string, periodMs: number = RUN_BUS.boardPeriodMs, spawn?: Parameters<typeof keepBoardThreadOn>[3], down: (down: BoardThreadDown) => void = () => {}, now: () => number = Date.now): ReturnType<typeof keepBoardThreadOn> => keepBoardThreadOn(RUN_BUS, busPath, periodMs, spawn, down, now)
export const boardThreadDownRecorder = (db: BusConnection): ((down: BoardThreadDown) => void) => boardThreadDownRecorderOn(busRunRepository(db), Date.now)
export const startBoardThread = (db: BusConnection, busPath: string, periodMs: number = RUN_BUS.boardPeriodMs, spawn?: Parameters<typeof startBoardThreadOn>[4]): ReturnType<typeof startBoardThreadOn> => startBoardThreadOn(RUN_BUS, busRunRepository(db), busPath, periodMs, spawn, Date.now)
export const tickWhileReducing = (busTick: Parameters<typeof tickWhileReducingOn>[1], reducer: Parameters<typeof tickWhileReducingOn>[2]): string[] => tickWhileReducingOn(RUN_BUS, busTick, reducer)

export function composeReducerPass(db: BusConnection, busPath: string, clock: () => Date, home: string, repo: string, env: NodeJS.ProcessEnv, log: (line: string) => void = console.log, quietMs: number = QUIET_REDUCED_MS): ReducerPass {
  composeBus(db)
  const projections = busProjections()
  const requestBus = windowRequestBus()
  const tools = realRequestTools(requestToolRecordsOf(db, requestBus), decisionWritesOfBus(decisionsOfTheBus(db), decisionsDisk, busPath, () => new Date(), projections), busPath, repo, env, () => new Date(), realProcesses(new OsProcessTable()))
  return composeReducerPassOn({
    records: reducerRecordsOf(db, SUPERVISOR_BUS, projections),
    waker: eventsWakerOf(db, SUPERVISOR_BUS),
    requests: new WindowRequestRunner(requestRepositoryOver(requestBus)(db), clock, tools, ownerChannelOfBus(home, busPath)),
  }, busPath, clock, log, quietMs)
}

export const tablesOfTheTick = (): ReturnType<typeof tickTables> => tickTables({ processes: clientProcessesOfTheBus() })

export function composeBusTick(db: BusConnection, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string, env: NodeJS.ProcessEnv, spools: () => string[] = () => [], placement: ReducerPlacement = 'inline'): ComposedTick {
  composeBus(db)
  return composeBusTickOn({
    reducer: placement === 'inline' ? composeReducerPass(db, busPath, clock, home, process.cwd(), env, console.log, 0) : null,
    netWatch: new NetWatch(NETWATCH_BUS, pullRequestObservationRepositoryOf(db, NETWATCH_BUS), sessionBeatsOfTheBus(db), gitHub, clock, RUN_SCRIPT, () => requiredCheckAt()),
    deriveQueues: ts => deriveQueuesOfTheBus(db, ts),
    setStatuses: () => setStepStatuses(STATUS_BUS, db, post, clock),
    ...tablesOfTheTick(),
    stalledRounds: stalledRoundsOf(db, cardTransitions()),
    deadEnds: deadEndParts(db),
    spools,
    unreadWords: now => unreadWordsOf(ownerChannelOfBus(home, busPath), now),
  }, busPath, clock)
}
