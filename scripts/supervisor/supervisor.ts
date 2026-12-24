import type { ProcessTable } from '../ports/process-table.js'
import type { BgResult, DetachedLaunch } from './bg.js'
import { appendFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { snapshotPathOf } from '../core/bus-path.js'
import { CHECK_MS } from '../core/cadence.js'
import { shadowReading } from '../core/report.js'
import { sessionBeatRepositoryOf } from '../core/repositories/session-beat-repository.js'
import { workerRepositoryOf } from '../core/repositories/worker-repository.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { inForceDecisions } from '../policy/decisions/index.js'
import { WindowSessionEnds } from '../window/window-session-end.js'
import { recordWindowSubagent } from '../window/window-subagents.js'
import { checkoutBuildOf, instancesOf, PREFIX, printBg, provenOnBus, thisBus } from './bg.js'
import { BusHealer, CorruptionWatch, RecordedNodes, reduceInProcess } from './bus-heal.js'
import { BusSnapshot } from './bus-snapshot.js'
import { busProjections, cardTransitions, LEASE_HOLDER_BUS, orderAndShardTermTicks, recordOwnStart, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, reviewLaunch, SUPERVISOR_BUS, WINDOW_SESSION_BUS } from './composition.js'
import { freeLeasesOf } from './executor-lease.js'
import { DRAIN_WHY, GenerationHandover } from './generation-handover.js'
import { HOST_VITALS, ownStart, retiredRowsLines } from './heartbeat.js'
import { expectedRunning, LivenessJudge } from './liveness-judge.js'
import { installedGeneration, ownPackage } from './package-generation.js'
import { groupedPsList, livesIn, psStartOf } from './process-groups.js'
import { generationEnv, handedGeneration, identifiedProcesses, readableRows, recordedPidLives, sampledEveryTick, sampledMachineTable } from './recorded-worker.js'
import { reviewBgBusOf } from './review-bg-process.js'
import { RESTART_WHY, signal, signalLog } from './signal-sent.js'
import { stampLogOutput } from './stamp.js'
import { builtStartsOn, busDrainOn, BusSupervisor, decisionsInForceOn, detectionCommand, foreignBusLines, gitCode, keeperHeldOn, lastMainAdvanceOn, LOCAL_MAIN_REF, mainAdvancedSinceOn, pinnedBusDir, recordRestartMissedOn, recordStartedOn, startBusOn, startingBaselineOn, superviseUntilReplacedOn, SUPERVISOR_JOURNAL, supervisorProcessBusOf, switchCommand, withoutRetiringOn } from './supervisor-process.js'
import { WindowSubagentTick } from './window-subagent-tick.js'
import { recordWorkerDown, restartSilent, stopInstance, SUPERVISE_FLAG, SUPERVISOR_LAUNCH, WorkerKeeper } from './worker-keeper.js'
import { busLaunches, endedTermOf, wantedLaunches } from './workers.js'

export { freeLeasesOf } from './executor-lease.js'
export { DRAIN_LIMIT_MS } from './generation-handover.js'
export { groupedPsList, livesIn, lstartToIso, outsideGroup, outsideOwnGroup, psStartOf } from './process-groups.js'
export type { GroupedProcess } from './process-groups.js'
export * from './supervisor-process.js'
export { backoffMs, FAILURES_REPORTED, KEEP_BASE_MS, KEEP_MAX_MS, recordWorkerDown, restartSilent, restartSilentSupervisor, stopInstance, SUPERVISE_FLAG, SUPERVISOR_INSTANCE_FILE, SUPERVISOR_LAUNCH, WorkerKeeper } from './worker-keeper.js'
export type { KeeperParts, SupervisorWatch, SwitchControl, WorkerDown } from './worker-keeper.js'

export const ON_FLAG = '--on'
export const OFF_FLAG = '--off'
export const LIVE_ON_FLAG = '--live'
export const LIVE_OFF_FLAG = '--shadow'

export type BgCommand
  = | { kind: 'start' }
    | { kind: 'supervise' }
    | { kind: 'switch', worker: string, on: boolean }
    | { kind: 'detection', worker: string, live: boolean }

export function bgCommand(argv: string[]): BgCommand {
  if (argv.includes(SUPERVISE_FLAG))
    return { kind: 'supervise' }
  for (const [flag, on] of [[ON_FLAG, true], [OFF_FLAG, false]] as const) {
    const index = argv.indexOf(flag)
    if (index !== -1)
      return { kind: 'switch', worker: argv[index + 1] ?? '', on }
  }
  for (const [flag, live] of [[LIVE_ON_FLAG, true], [LIVE_OFF_FLAG, false]] as const) {
    const index = argv.indexOf(flag)
    if (index !== -1)
      return { kind: 'detection', worker: argv[index + 1] ?? '', live }
  }
  return { kind: 'start' }
}

type Rest<F> = F extends (bus: never, ...rest: infer R) => unknown ? R : never

const SUPERVISOR_PROCESS_BUS = supervisorProcessBusOf(SUPERVISOR_BUS, cardTransitions, reviewBgBusOf(SUPERVISOR_BUS, LEASE_HOLDER_BUS, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, db => shadowReading(db, busProjections(), REVIEW_READS).problems), reviewLaunch)
const reviewOfTheBus: DetachedLaunch = SUPERVISOR_PROCESS_BUS.review

export const lastMainAdvance = (...args: Rest<typeof lastMainAdvanceOn>): ReturnType<typeof lastMainAdvanceOn> => lastMainAdvanceOn(SUPERVISOR_BUS, ...args)
export const mainAdvancedSince = (...args: Rest<typeof mainAdvancedSinceOn>): ReturnType<typeof mainAdvancedSinceOn> => mainAdvancedSinceOn(SUPERVISOR_BUS, ...args)
export const builtStarts = (...args: Rest<typeof builtStartsOn>): ReturnType<typeof builtStartsOn> => builtStartsOn(SUPERVISOR_PROCESS_BUS, ...args)
export const recordRestartMissed = (...args: Rest<typeof recordRestartMissedOn>): void => recordRestartMissedOn(SUPERVISOR_BUS, ...args)
export const recordStarted = (...args: Rest<typeof recordStartedOn>): void => recordStartedOn(SUPERVISOR_PROCESS_BUS, ...args)
export const startingBaseline = (...args: Rest<typeof startingBaselineOn>): number => startingBaselineOn(SUPERVISOR_BUS, ...args)
export const withoutRetiring = (...args: Rest<typeof withoutRetiringOn>): ReturnType<typeof withoutRetiringOn> => withoutRetiringOn(SUPERVISOR_BUS, ...args)
export const busDrain = (...args: Rest<typeof busDrainOn>): ReturnType<typeof busDrainOn> => busDrainOn(SUPERVISOR_PROCESS_BUS, ...args)
export const superviseUntilReplaced = async (...args: Rest<typeof superviseUntilReplacedOn>): Promise<void> => superviseUntilReplacedOn(SUPERVISOR_PROCESS_BUS, ...args)
export const keeperHeld = (...args: Rest<typeof keeperHeldOn>): ReturnType<typeof keeperHeldOn> => keeperHeldOn(SUPERVISOR_BUS, ...args)
export const startBus = async (...args: Rest<typeof startBusOn>): ReturnType<typeof startBusOn> => startBusOn(SUPERVISOR_PROCESS_BUS, ...args)

const decisionsInForce = (): ReturnType<typeof decisionsInForceOn> => decisionsInForceOn(SUPERVISOR_BUS)

async function supervise(busDir: string, cwd: string, reviewOfTheBus: DetachedLaunch, table: ProcessTable = sampledMachineTable()): Promise<number> {
  const busPath = SUPERVISOR_BUS.defaultBusPath()
  const db = SUPERVISOR_BUS.openBus(busPath)
  const workers = workerRepositoryOf(db, SUPERVISOR_BUS)
  const beats = sessionBeatRepositoryOf(db, SUPERVISOR_BUS.heartbeats)
  const everyProcess = identifiedProcesses(workers, table, { bus: busPath, markers: [SUPERVISOR_LAUNCH, ...busLaunches(reviewOfTheBus)].map(each => each.markers) })
  const journal = (entry: Record<string, unknown>): void => appendFileSync(path.join(busDir, SUPERVISOR_JOURNAL), `${JSON.stringify(entry)}\n`)
  const code = gitCode(cwd)
  const starts = builtStarts(checkoutBuildOf(cwd))
  const generation = installedGeneration() ?? code
  const known = busLaunches(reviewOfTheBus)
  const nodes = new RecordedNodes(busPath, {
    signal,
    runsNodeOfThisBus: (pid, script) => known.some(launch => launch.script === script && instancesOf(everyProcess(), launch.markers).some(each => each.pid === pid && provenOnBus(each, thisBus()))),
    runningOnThisBus: () => known.flatMap(launch => instancesOf(everyProcess(), launch.markers).map(each => `${launch.script} (pid ${each.pid})`)),
    pause: sleep,
    now: () => new Date(),
  })
  const processes = withoutRetiring(everyProcess, db, () => nodes.held())
  const start = (launch: DetachedLaunch): BgResult => nodes.started(launch, starts.node(launch, busDir, generationEnv(generation), processes))
  const wanted = (): DetachedLaunch[] => nodes.held() ? [] : wantedLaunches(busDir, reviewOfTheBus, inForceDecisions(db))
  recordOwnStart(db, 'supervisor')
  foreignBusLines(groupedPsList(table)(), ownPackage()).concat(retiredRowsLines(PREFIX, SUPERVISOR_BUS.retirePreviousGeneration(db, ownStart().started, new Date().toISOString(), pid => !recordedPidLives(pid)))).forEach(line => console.log(line))
  recordStarted(db, new Date().toISOString(), code, line => console.log(line))
  const supervisor = new BusSupervisor({
    known: busLaunches(reviewOfTheBus),
    wanted,
    start,
    stop: running => stopInstance(running, processes, sleep, signalLog(workers, beats, RESTART_WHY)),
    freeLeases: stopped => freeLeasesOf(workers, cardTransitions(), new Date().toISOString(), stopped),
    drain: busDrain(db, () => new Date().toISOString(), pid => psStartOf(pid, table)),
    processes,
    mainSince: afterId => mainAdvancedSince(db, afterId),
    code,
    journal,
    missed: (sha, waitedMs) => recordRestartMissed(db, new Date().toISOString(), sha, waitedMs),
    now: () => Date.now(),
  }, startingBaseline(db, code))
  const keeper = new WorkerKeeper({
    wanted,
    start,
    processes,
    reduce: () => reduceInProcess(SUPERVISOR_BUS, db, busProjections(), PREFIX),
    journal,
    down: down => recordWorkerDown(workers, new Date().toISOString(), down),
    held: keeperHeld(db, generation, table),
    now: () => Date.now(),
  })
  console.log(`${PREFIX}supervising the bus processes over ${busPath}: a main.advanced or a move of the local ${LOCAL_MAIN_REF} restarts, once ${cwd} holds it, each bus process whose code it changed, and this supervisor when its own code changed, and each tick starts a switched-on worker that is not running and stops a switched-off one that is`)
  try {
    await superviseUntilReplaced({
      supervisor,
      keeper,
      judge: new LivenessJudge(workers, beats, () => Date.now(), () => expectedRunning(workers, wanted()), (name: string): Promise<string[]> => restartSilent(name, wanted(), { processes, start, stop: running => stopInstance(running, processes, sleep, signalLog(workers, beats, RESTART_WHY)) }), { startOf: pid => psStartOf(pid, table), cards: cardTransitions() }, HOST_VITALS),
      windowEnds: new WindowSessionEnds(WINDOW_SESSION_BUS, db, cwd, () => Date.now(), PREFIX),
      windowSubagents: new WindowSubagentTick((subagent, at) => recordWindowSubagent(SUPERVISOR_BUS.appendEvent, db, subagent, at, cwd), cwd, () => Date.now(), PREFIX),
      order: orderAndShardTermTicks(db, cwd, () => endedTermOf(busDir)),
      handover: new GenerationHandover(workers, livesIn(table), () => Date.now(), running => stopInstance(running, readableRows(table), sleep, signalLog(workers, beats, DRAIN_WHY)), handedGeneration(generation)),
      heal: new BusHealer({ bus: SUPERVISOR_BUS, busPath, nodes, now: () => new Date(), projections: busProjections(), watch: new CorruptionWatch(busLaunches(reviewOfTheBus).map(launch => path.join(busDir, launch.log))) }),
      snapshot: new BusSnapshot({ bus: SUPERVISOR_BUS, db, busPath, file: snapshotPathOf(busPath), now: () => Date.now(), paused: () => nodes.held() }),
      relaunch: { busDir, generation: installedGeneration(), start: starts.supervisor },
      print: line => console.log(line),
      pause: sampledEveryTick(table, async () => sleep(CHECK_MS)),
    })
    return 0
  }
  finally {
    db.close()
  }
}

async function main(): Promise<void> {
  const busDir = pinnedBusDir()
  const command = bgCommand(process.argv.slice(2))
  if (command.kind === 'supervise') {
    process.exitCode = await supervise(busDir, process.cwd(), reviewOfTheBus)
    return
  }
  if (command.kind === 'switch') {
    printBg(switchCommand(busDir, command.worker, command.on))
    return
  }
  if (command.kind === 'detection') {
    printBg(detectionCommand(busDir, command.worker, command.live, command.live ? decisionsInForce() : []))
    return
  }
  printBg(await startBus(busDir))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput()
  await main()
}
