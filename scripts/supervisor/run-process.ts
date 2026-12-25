import type { DatabaseSync } from 'node:sqlite'
import type { BusDerived, BusReduceCount, BusSupervisorDb } from '../core/bus-contract.js'
import type { GitHubPost } from '../core/pr-status.js'
import type { StalledRounds } from '../core/repositories/round-repository.js'
import type { SessionBeatBus } from '../core/repositories/session-beat-repository.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { GitHub } from '../ports/github.js'
import type { BgResult, ProcessList } from './bg.js'
import type { StartedReducerLoop } from './reducer-loop.js'
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { CHECK_MS, TICK_MS } from '../core/cadence.js'
import { WINDOW_REQUEST, WORKER_DOWN } from '../core/events.js'
import * as prs from '../core/pr-readings.js'
import { setStepStatuses, statusesSwitchedOff, statusFailureLine, statusLine } from '../core/pr-status.js'
import { sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { OsProcessTable } from '../ports/process-table.js'
import { BUS_RUN_MARKERS, instancesOf, RUN_SCRIPT } from './bg.js'
import { closeWaitsOfEndedCardsOn } from './card-waits.js'
import { DeadEnds } from './dead-ends.js'
import { processBeatsOn, sessionLifeIn } from './recorded-worker.js'
import { eventsNotifier, REDUCER_PREFIX, ReducerLoop, ReducerPass } from './reducer-loop.js'
import { StalledSessions } from './stalled-sessions.js'

export const PREFIX = '[bus:run] '
export const RUN_LOCK = 'bus-run.lock'

export interface PollReading {
  kind: string
}

export interface NetWatchReading {
  poll: () => PollReading | null
}

export interface StartedBoardTimer {
  file: string
  dataFile: string
  stop: () => Promise<void>
}

export type BoardTimerSpawn = (entry: URL, workerData: Record<string, unknown>) => { on: ((event: 'error', listener: (error: Error) => void) => unknown) & ((event: 'exit', listener: (code: number) => void) => unknown), terminate: () => Promise<unknown> }

export interface CardStanding {
  card: number
  state: string
  prs: number[]
  openPr: boolean
  openWait: boolean
}

export interface RunCardReads {
  openOwnerWaits: () => readonly { card: number | null }[]
  cardsWithAState: () => ReadonlyMap<number, string>
}

export interface WindowRequestRun {
  run: () => readonly { request: string | number, kind: string, detail: string }[]
}

export interface RunBus<P> {
  supervisor: BusSupervisorDb<P>
  dirOf: (busPath: string) => string
  holders: { heartbeats: SessionBeatBus }
  answersSignal: (pid: number) => boolean
  ownerWait: (db: DatabaseSync, ts: string, text: string, command: string) => string | null
  cardReads: (db: DatabaseSync) => RunCardReads
  endedCardBus: (db: DatabaseSync) => Parameters<typeof closeWaitsOfEndedCardsOn>[0]
  compose: (db: DatabaseSync) => DatabaseSync
  projections: () => P
  deriveQueues: (db: DatabaseSync, ts: string) => BusDerived
  windowRequests: (db: DatabaseSync, busPath: string, clock: () => Date, home: string, repo: string, env: NodeJS.ProcessEnv, projections: P) => WindowRequestRun
  statusBus: Parameters<typeof setStepStatuses>[0]
  client: () => Pick<ClientAdapter, 'processes'>
  stalledRounds: (db: DatabaseSync) => StalledRounds
  deadEndParts: (db: DatabaseSync) => ConstructorParameters<typeof DeadEnds>[1]
  netWatchOf: (db: DatabaseSync, gitHub: GitHub, clock: () => Date, name: string) => NetWatchReading
  pollLine: (poll: PollReading) => string
  boardTimer: (busPath: string, periodMs: number, spawn: BoardTimerSpawn | undefined, ended: (cause: string) => void) => StartedBoardTimer
  boardThread: string
  boardPeriodMs: number
}

function lockHolder(lock: string): number | null {
  try {
    const holder = Number(readFileSync(lock, 'utf8').trim())
    return Number.isInteger(holder) && holder > 0 ? holder : null
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return null
    throw error
  }
}

type HolderReading = { kind: 'serves' } | { kind: 'gone' } | { kind: 'beats', why: string } | { kind: 'unproven', question: string }

function holderReading(bus: Pick<RunBus<unknown>, 'holders' | 'answersSignal'>, lock: string, holder: number, processes: ProcessList, busPath: string, nowMs: number): HolderReading {
  let listed: ReturnType<ProcessList>
  try {
    listed = processes()
  }
  catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    return processBeatsOn(sessionBeatsAt(bus.holders.heartbeats), busPath, RUN_SCRIPT, nowMs) ? { kind: 'beats', why } : { kind: 'unproven', question: unprovenHolderQuestion(lock, holder, busPath, why, bus.answersSignal(holder)) }
  }
  return instancesOf(listed, BUS_RUN_MARKERS, busPath).some(candidate => candidate.pid === holder) ? { kind: 'serves' } : { kind: 'gone' }
}

function unprovenHolderQuestion(lock: string, holder: number, busPath: string, why: string, answered: boolean): string {
  return `pid ${holder} holds ${lock} for ${busPath}; the process table could not be read (${why}) and no bus:run heartbeat on this bus is recent, so nothing proves the holder gone (a signal 0 to pid ${holder} ${answered ? 'is answered' : 'finds no process'}). A second bus:run on one bus.db is not allowed: remove ${lock} only once pid ${holder} is no bus:run`
}

function askOwnerOfUnprovenHolder<P>(bus: RunBus<P>, busPath: string, question: string, lock: string, nowMs: number): string | null {
  if (!existsSync(busPath))
    return null
  const db = bus.supervisor.openBus(busPath)
  try {
    return bus.ownerWait(db, new Date(nowMs).toISOString(), question, `rm ${lock}`)
  }
  finally {
    db.close()
  }
}

function refusedRun(line: string): BgResult {
  return { stdout: [], stderr: [`${PREFIX}${line}`], exitCode: 1 }
}

function isErrorCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException).code === code
}

function linkLock(lock: string, self: number): boolean {
  const written = `${lock}.${self}`
  writeFileSync(written, `${self}\n`)
  try {
    linkSync(written, lock)
    return true
  }
  catch (error) {
    if (!isErrorCode(error, 'EEXIST'))
      throw error
    return false
  }
  finally {
    rmSync(written, { force: true })
  }
}

export function lockBreakerOf(lock: string): string {
  return `${lock}.break`
}

function removeStaleLock(lock: string, staleHolder: number | null, self: number): BgResult | null {
  const breaker = lockBreakerOf(lock)
  try {
    writeFileSync(breaker, `${self}\n`, { flag: 'wx' })
  }
  catch (error) {
    if (!isErrorCode(error, 'EEXIST'))
      throw error
    return refusedRun(`${breaker} is held: another bus:run is removing a stale ${RUN_LOCK}, so this one exits and starts nothing; remove ${breaker} if no bus:run is starting`)
  }
  try {
    if (lockHolder(lock) === staleHolder)
      rmSync(lock, { force: true })
    return null
  }
  finally {
    rmSync(breaker, { force: true })
  }
}

export function holdRunLockOn<P>(bus: RunBus<P>, busPath: string, processes: ProcessList, self: number = process.pid, nowMs: number = Date.now()): BgResult {
  const busDir = bus.dirOf(busPath)
  const lock = path.join(busDir, RUN_LOCK)
  mkdirSync(busDir, { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    if (linkLock(lock, self))
      return { stdout: [], stderr: [], exitCode: 0 }
    const holder = lockHolder(lock)
    const reading = holder === null || holder === self ? null : holderReading(bus, lock, holder, processes, busPath, nowMs)
    if (reading?.kind === 'serves')
      return refusedRun(`another bus:run, pid ${holder}, holds ${lock} for ${busPath}; one bus:run serves one bus, so this one exits and starts nothing`)
    if (reading?.kind === 'beats')
      return refusedRun(`pid ${holder} holds ${lock} for ${busPath}, the process table could not be read (${reading.why}) and a bus:run heartbeat on this bus is recent; this one exits and starts nothing`)
    if (reading?.kind === 'unproven') {
      const wait = askOwnerOfUnprovenHolder(bus, busPath, reading.question, lock, nowMs)
      return refusedRun(`${reading.question}; this one exits, takes no lock and starts nothing${wait === null ? '' : `, owner wait ${wait}`}`)
    }
    const refused = removeStaleLock(lock, holder, self)
    if (refused !== null)
      return refused
  }
  return refusedRun(`${lock} was taken again while this bus:run removed a stale one; this one exits and starts nothing`)
}

export const TICK_STEPS = ['NetWatch.poll', 'deriveQueues', 'setStepStatuses', 'StalledSessions', 'GateRunSpool', 'DeadEnds'] as const

export const INLINE_REDUCER_STEP = 'reducer pass'

export type TickStep = typeof TICK_STEPS[number] | typeof INLINE_REDUCER_STEP

export interface StepTiming {
  step: TickStep
  ms: number
}

export interface Tick {
  poll: PollReading
  reduced: BusReduceCount | null
  derived: BusDerived | null
  spooled: string[]
  steps: StepTiming[]
}

export class BusTickOn<P> {
  lastSteps: readonly StepTiming[] = []
  private readonly inlineReducer: ReducerPass<P> | null

  constructor(private readonly bus: Pick<RunBus<P>, 'supervisor' | 'compose' | 'deriveQueues'>, private readonly db: DatabaseSync, reducedInline: P | ReducerPass<P> | null, private readonly netWatch: NetWatchReading, private readonly clock: () => Date, requests: () => void = () => {}, private readonly statuses: () => void = () => {}, private readonly stalled: () => void = () => {}, private readonly spools: () => string[] = () => [], private readonly elapsedMs: () => number = () => performance.now(), private readonly deadEnds: () => void = () => {}) {
    bus.compose(db)
    this.inlineReducer = reducedInline === null ? null : reducedInline instanceof ReducerPass ? reducedInline as ReducerPass<P> : new ReducerPass<P>(bus.supervisor, db, reducedInline, clock, requests)
  }

  run(): Tick | null {
    const steps: StepTiming[] = []
    this.lastSteps = steps
    const timed = <T>(step: TickStep, work: () => T): T => {
      const started = this.elapsedMs()
      try {
        return work()
      }
      finally {
        steps.push({ step, ms: this.elapsedMs() - started })
      }
    }
    const poll = timed('NetWatch.poll', () => this.netWatch.poll())
    if (poll === null)
      return null
    if (poll.kind !== 'ticked')
      return { poll, reduced: null, derived: null, spooled: [], steps }
    const inline = this.inlineReducer
    const reduced = inline === null ? null : timed(INLINE_REDUCER_STEP, () => inline.run())
    const ts = this.clock().toISOString()
    const derived = timed('deriveQueues', () => this.bus.deriveQueues(this.db, ts))
    timed('setStepStatuses', this.statuses)
    timed('StalledSessions', this.stalled)
    const spooled = timed('GateRunSpool', this.spools)
    timed('DeadEnds', this.deadEnds)
    return { poll, reduced, derived, spooled, steps }
  }
}

export function stepTimingLine(steps: readonly StepTiming[]): string {
  return `${PREFIX}tick steps: ${steps.map(each => `${each.step} ${(each.ms / 1000).toFixed(2)} s`).join(', ')}`
}

export function tickLinesOn(bus: Pick<RunBus<unknown>, 'pollLine'>, tick: Tick): string[] {
  const lines = [bus.pollLine(tick.poll), stepTimingLine(tick.steps)]
  if (tick.reduced !== null)
    lines.push(`${PREFIX}reduced: applied ${tick.reduced.applied}, rejected ${tick.reduced.rejected}`)
  if (tick.derived !== null && tick.derived.superseded.length + tick.derived.queued.length > 0)
    lines.push(`${PREFIX}queues: superseded ${tick.derived.superseded.join(', ') || '—'}; queued ${tick.derived.queued.join(', ') || '—'}`)
  return [...lines, ...tick.spooled]
}

export function tickOrLockedOn(bus: Pick<RunBus<unknown>, 'pollLine'> & { supervisor: Pick<BusSupervisorDb<unknown>, 'isLocked' | 'lockedText'> }, busTick: { run: () => Tick | null, lastSteps: readonly StepTiming[] }): string[] {
  try {
    const tick = busTick.run()
    return tick === null ? [] : tickLinesOn(bus, tick)
  }
  catch (error) {
    if (!bus.supervisor.isLocked(error))
      throw error
    return [`${PREFIX}the tick hit ${bus.supervisor.lockedText}; it is retried in ${CHECK_MS / 1000} s, and bus:run stays up`, stepTimingLine(busTick.lastSteps)]
  }
}

export interface ComposedTickOn<P> {
  busTick: BusTickOn<P>
}

export const QUIET_REDUCED_MS = TICK_MS

export function composeReducerPassOn<P>(bus: Pick<RunBus<P>, 'supervisor' | 'compose' | 'projections' | 'windowRequests'>, db: DatabaseSync, busPath: string, clock: () => Date, home: string, repo: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = console.log, quietMs: number = QUIET_REDUCED_MS): ReducerPass<P> {
  bus.compose(db)
  const projections = bus.projections()
  const requests = bus.windowRequests(db, busPath, clock, home, repo, env, projections)
  const answer = (): void => {
    for (const outcome of requests.run())
      log(`${REDUCER_PREFIX}${WINDOW_REQUEST} ${outcome.request} ${outcome.kind}: ${outcome.detail}`)
  }
  return new ReducerPass(bus.supervisor, db, projections, clock, answer, quietMs, eventsNotifier(bus.supervisor, db, busPath, log))
}

export function reducerLoopOn<P>(bus: Pick<RunBus<P>, 'supervisor'>, pass: ReducerPass<P>, periodMs: number): ReducerLoop {
  return new ReducerLoop(bus.supervisor, pass, periodMs)
}

export type ReducerPlacement = 'inline' | 'own-thread'

export function busProcessTable(client: Pick<ClientAdapter, 'processes'>): OsProcessTable {
  return new OsProcessTable(client.processes)
}

export function composeBusTickOn<P>(bus: RunBus<P>, db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string, spools: () => string[] = () => [], placement: ReducerPlacement = 'inline'): ComposedTickOn<P> {
  const reducer = placement === 'inline' ? composeReducerPassOn(bus, db, busPath, clock, home, process.cwd(), process.env, console.log, 0) : null
  const statuses = (): void => {
    if (statusesSwitchedOff(busPath))
      return
    try {
      for (const status of setStepStatuses(bus.statusBus, db, post, clock))
        console.log(statusLine(status))
    }
    catch (error) {
      console.log(statusFailureLine(error))
    }
  }
  const table = busProcessTable(bus.client())
  const silent = new StalledSessions(clock, { rounds: bus.stalledRounds(db), lifeOf: sessionLifeIn(table), prefix: PREFIX, trees: table })
  const stalled = (): void => {
    for (const line of silent.step())
      console.log(line)
  }
  const ends = new DeadEnds(clock, bus.deadEndParts(db))
  const deadEnds = (): void => {
    for (const line of ends.step())
      console.log(`${PREFIX}${line}`)
  }
  return { busTick: new BusTickOn(bus, db, reducer, bus.netWatchOf(db, gitHub, clock, RUN_SCRIPT), clock, () => {}, statuses, stalled, spools, () => performance.now(), deadEnds) }
}

export function startBusOn<P>(bus: Pick<RunBus<P>, 'supervisor' | 'endedCardBus'>, db: DatabaseSync, clock: () => Date): string[] {
  return bus.supervisor.inTransaction(db, () => closeWaitsOfEndedCardsOn(bus.endedCardBus(db), clock().toISOString()))
}

export function cardStandingsOn<P>(bus: Pick<RunBus<P>, 'cardReads'>, db: DatabaseSync): CardStanding[] {
  const cards = bus.cardReads(db)
  const [waiting, pulls] = [new Set(cards.openOwnerWaits().flatMap(wait => wait.card ?? [])), prs.all(db)]
  return [...cards.cardsWithAState()].map(([card, state]) => {
    const own = pulls.filter(pull => pull.card_id === card)
    return { card, state, prs: own.map(pull => pull.pr), openPr: own.some(pull => pull.state === 'open'), openWait: waiting.has(card) }
  })
}

export const BOARD_RESTART_CAP_MS = 300_000
const PERIODS_THAT_CLEAR_THE_FAILURES = 2

export interface BoardThreadDown {
  worker: string
  cause: string
  failures: number
  nextAttemptAt: Date
}

export function restartDelayMs(periodMs: number, failures: number): number {
  return Math.min(periodMs * 2 ** Math.max(0, failures - 1), Math.max(periodMs, BOARD_RESTART_CAP_MS))
}

export function boardThreadEndedLine(cause: string, restartInMs: number): string {
  return `${PREFIX}the board thread ended (${cause}), so the board page stops being written; bus:run records worker.down and starts the thread again in ${(restartInMs / 1000).toFixed(1)} s`
}

export function boardThreadDownUnrecordedLineOf(boardThread: string, error: unknown): string {
  return `${PREFIX}recording worker.down for ${boardThread} failed: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}; the thread is started again all the same`
}

class KeptBoardThread {
  private thread: StartedBoardTimer | null = null
  private failures = 0
  private startedMs = 0
  private restart: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly boardTimer: RunBus<unknown>['boardTimer'], private readonly boardThread: string, private readonly busPath: string, private readonly periodMs: number, private readonly spawn: BoardTimerSpawn | undefined, private readonly down: (down: BoardThreadDown) => void, private readonly now: () => number) {}

  start(): StartedBoardTimer {
    this.startedMs = this.now()
    const thread: StartedBoardTimer = this.boardTimer(this.busPath, this.periodMs, this.spawn, cause => this.ended(thread, cause))
    this.thread = thread
    return thread
  }

  async stop(): Promise<void> {
    if (this.restart !== null)
      clearTimeout(this.restart)
    this.restart = null
    const thread = this.thread
    this.thread = null
    if (thread !== null)
      await thread.stop()
  }

  private ended(thread: StartedBoardTimer, cause: string): void {
    if (thread !== this.thread)
      return
    this.thread = null
    this.failures = this.now() - this.startedMs >= this.periodMs * PERIODS_THAT_CLEAR_THE_FAILURES ? 1 : this.failures + 1
    const delay = restartDelayMs(this.periodMs, this.failures)
    console.error(boardThreadEndedLine(cause, delay))
    try {
      this.down({ worker: this.boardThread, cause, failures: this.failures, nextAttemptAt: new Date(this.now() + delay) })
    }
    catch (error) {
      console.error(boardThreadDownUnrecordedLineOf(this.boardThread, error))
    }
    this.restart = setTimeout(() => {
      this.restart = null
      this.start()
    }, delay)
  }
}

export function keepBoardThreadOn<P>(bus: Pick<RunBus<P>, 'boardTimer' | 'boardThread' | 'boardPeriodMs'>, busPath: string, periodMs: number = bus.boardPeriodMs, spawn?: BoardTimerSpawn, down: (down: BoardThreadDown) => void = () => {}, now: () => number = Date.now): StartedBoardTimer {
  const kept = new KeptBoardThread(bus.boardTimer, bus.boardThread, busPath, periodMs, spawn, down, now)
  const first = kept.start()
  return { file: first.file, dataFile: first.dataFile, stop: async () => kept.stop() }
}

export function boardThreadDownRecorderOn<P>(bus: Pick<RunBus<P>, 'supervisor'>, db: DatabaseSync): (down: BoardThreadDown) => void {
  return (down) => {
    const ts = new Date().toISOString()
    bus.supervisor.appendEvent(db, { ts, type: WORKER_DOWN, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: `${WORKER_DOWN}:${down.worker}:${ts}`, payload: { worker: down.worker, failures: down.failures, cause: down.cause, next_attempt_at: down.nextAttemptAt.toISOString() }, legacy: false })
  }
}

export function startBoardThreadOn<P>(bus: Pick<RunBus<P>, 'supervisor' | 'boardTimer' | 'boardThread' | 'boardPeriodMs'>, db: DatabaseSync, busPath: string, periodMs: number = bus.boardPeriodMs, spawn?: BoardTimerSpawn): StartedBoardTimer {
  return keepBoardThreadOn(bus, busPath, periodMs, spawn, boardThreadDownRecorderOn(bus, db))
}

export function tickWhileReducingOn(bus: Parameters<typeof tickOrLockedOn>[0], busTick: Parameters<typeof tickOrLockedOn>[1], reducer: Pick<StartedReducerLoop, 'failure'>): string[] {
  const failed = reducer.failure()
  if (failed !== null)
    throw new Error(`${PREFIX}the reducer thread ended (${failed.message.split('\n')[0]}), so bus:run ends with it`)
  return tickOrLockedOn(bus, busTick)
}

export function bothThreads(reducer: StartedReducerLoop, board: { stop: () => Promise<void> }): { stop: () => Promise<void> } {
  return {
    stop: async () => {
      await reducer.stop()
      await board.stop()
    },
  }
}

export async function superviseUntilEnd(tick: () => string[], board: { stop: () => Promise<void> }, close: () => void, pause: () => Promise<unknown> = async () => sleep(CHECK_MS)): Promise<never> {
  try {
    for (;;) {
      const lines = tick()
      if (lines.length > 0)
        console.log(lines.join('\n'))
      await pause()
    }
  }
  finally {
    await board.stop()
    close()
  }
}
