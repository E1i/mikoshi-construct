import type { SupervisorPort } from '../core/repositories/supervisor-repository.js'
import type { ProcessTable } from '../ports/process-table.js'
import type { BgResult, DetachedLaunch } from './bg.js'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { snapshotPathOf } from '../core/bus-path.js'
import { CHECK_MS } from '../core/cadence.js'
import { machineProcesses } from '../core/machine-sessions.js'
import { shadowReading } from '../core/report.js'
import { decisionReadsOf } from '../core/repositories/decision-repository.js'
import { sessionBeatRepositoryOf } from '../core/repositories/session-beat-repository.js'
import { busFileOf, supervisorOpenersOf, supervisorRepositoryOf, withOpened } from '../core/repositories/supervisor-repository.js'
import { sessionEndRepositoryOf } from '../core/repositories/window-request-repository.js'
import { workerRepositoryOf } from '../core/repositories/worker-repository.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { inForceDecisions } from '../policy/decisions/index.js'
import { OsProcessTable, StoredProcessTable } from '../ports/process-table.js'
import { WindowSessionEnds } from '../window/window-session-end.js'
import { recordWindowSubagent } from '../window/window-subagents.js'
import { checkoutBuildOf, instancesOf, PREFIX, printBg, provenOnBus, servingBus, thisBus } from './bg.js'
import { BusHealer, CorruptionWatch, RecordedNodes, reduceInProcess, registeredStart } from './bus-heal.js'
import { BusSnapshot, shellCopying } from './bus-snapshot.js'
import { busProjections, cardTransitions, orderAndShardTermTicks, recordOwnStart, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, reviewLaunch, SUPERVISOR_BUS, WINDOW_SESSION_BUS } from './composition.js'
import { freeLeasesOf } from './executor-lease.js'
import { DRAIN_WHY, GenerationHandover } from './generation-handover.js'
import { HOST_VITALS, ownStart, retiredRowsLines } from './heartbeat.js'
import { expectedRunning, LivenessJudge } from './liveness-judge.js'
import { installedGeneration, ownPackage } from './package-generation.js'
import { groupedPsList, livesIn, psStartOf } from './process-groups.js'
import { generationEnv, handedGeneration, identifiedProcesses, liveThenStored, ownIdentity, readableRows, recordedPidLives, sampledEveryTick, sampledMachineTable } from './recorded-worker.js'
import { reviewBgBusOf } from './review-bg-process.js'
import { RESTART_WHY, signal, signalLog } from './signal-sent.js'
import { builtStartsOn, busDrainOn, BusSupervisor, detectionCommand, foreignBusLines, gitCode, keeperHeldOn, LOCAL_MAIN_REF, pinnedBusDir, recordRestartMissedOn, recordStartedOn, startBusOn, startingBaselineOn, superviseUntilReplacedOn, SUPERVISOR_JOURNAL, supervisorProcessBusOf, switchCommand, withoutRetiringOn } from './supervisor-process.js'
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

const { openBus, defaultBusPath, reviewProcess } = SUPERVISOR_BUS
const SUPERVISOR_PORT: SupervisorPort = { ...SUPERVISOR_BUS, shadowProblems: db => shadowReading(db, busProjections(), REVIEW_READS).problems }
const SUPERVISOR_PROCESS_BUS = supervisorProcessBusOf(
  { busPath: defaultBusPath, decisionsInForce: () => withOpened(openBus, defaultBusPath(), db => inForceDecisions(decisionReadsOf(db))), cards: cardTransitions, table: new OsProcessTable() },
  reviewBgBusOf(supervisorOpenersOf({ ...SUPERVISOR_BUS, ...SUPERVISOR_PORT }), reviewProcess, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS),
  reviewLaunch,
)
const reviewOfTheBus: DetachedLaunch = SUPERVISOR_PROCESS_BUS.review

export const builtStarts = (...args: Rest<typeof builtStartsOn>): ReturnType<typeof builtStartsOn> => builtStartsOn(SUPERVISOR_PROCESS_BUS, ...args)

async function supervise(busDir: string, cwd: string, reviewOfTheBus: DetachedLaunch, env: NodeJS.ProcessEnv, table: ProcessTable): Promise<number> {
  const busPath = defaultBusPath()
  const db = openBus(busPath)
  const records = supervisorRepositoryOf(db, SUPERVISOR_PORT)
  const busFile = busFileOf(busPath, { ...SUPERVISOR_BUS, ...SUPERVISOR_PORT }, shellCopying(SUPERVISOR_BUS))
  const workers = workerRepositoryOf(db, SUPERVISOR_BUS)
  const beats = sessionBeatRepositoryOf(db, SUPERVISOR_BUS.heartbeats)
  const everyProcess = servingBus(identifiedProcesses(workers, table, { bus: busPath, markers: [SUPERVISOR_LAUNCH, ...busLaunches(reviewOfTheBus)].map(each => each.markers) }), thisBus(env))
  const journal = (entry: Record<string, unknown>): void => appendFileSync(path.join(busDir, SUPERVISOR_JOURNAL), `${JSON.stringify(entry)}\n`)
  const code = gitCode(cwd)
  const starts = builtStarts(checkoutBuildOf(cwd))
  const generation = installedGeneration() ?? code
  const known = busLaunches(reviewOfTheBus)
  const nodes = new RecordedNodes(busPath, {
    signal,
    runsNodeOfThisBus: (pid, script) => known.some(launch => launch.script === script && instancesOf(everyProcess(), launch.markers).some(each => each.pid === pid && provenOnBus(each, thisBus(env)))),
    runningOnThisBus: () => known.flatMap(launch => instancesOf(everyProcess(), launch.markers).map(each => `${launch.script} (pid ${each.pid})`)),
    pause: sleep,
    now: () => new Date(),
  }, SUPERVISOR_LAUNCH.script)
  const processes = withoutRetiringOn(records, everyProcess, () => nodes.held())
  const start = (launch: DetachedLaunch): BgResult => registeredStart(busPath, starts.node)(launch, busDir, generationEnv(generation, env), processes)
  const wanted = (): DetachedLaunch[] => nodes.held() ? [] : wantedLaunches(busDir, reviewOfTheBus, inForceDecisions(decisionReadsOf(db)))
  recordOwnStart(db, 'supervisor', env, () => ownIdentity(new OsProcessTable()))
  foreignBusLines(groupedPsList(table)(), ownPackage()).concat(retiredRowsLines(PREFIX, SUPERVISOR_BUS.retirePreviousGeneration(db, ownStart().started, new Date().toISOString(), pid => !recordedPidLives(pid)))).forEach(line => console.log(line))
  recordStartedOn(records, new Date().toISOString(), code, line => console.log(line))
  const supervisor = new BusSupervisor({
    known: busLaunches(reviewOfTheBus),
    wanted,
    start,
    stop: running => stopInstance(running, processes, sleep, signalLog(workers, beats, RESTART_WHY)),
    freeLeases: stopped => freeLeasesOf(workers, cardTransitions(), new Date().toISOString(), stopped),
    drain: busDrainOn({ supervisor: records, workers, cards: cardTransitions }, () => new Date().toISOString(), pid => psStartOf(pid, table)),
    processes,
    mainSince: records.mainAdvancedSince,
    code,
    journal,
    missed: (sha, waitedMs) => recordRestartMissedOn(records, new Date().toISOString(), sha, waitedMs),
    now: () => Date.now(),
  }, startingBaselineOn(records, code))
  const keeper = new WorkerKeeper({
    wanted,
    start,
    processes,
    reduce: () => reduceInProcess(records, PREFIX),
    journal,
    down: down => recordWorkerDown(workers, new Date().toISOString(), down),
    held: keeperHeldOn(records, generation, table),
    now: () => Date.now(),
  })
  console.log(`${PREFIX}supervising the bus processes over ${busPath}: a main.advanced or a move of the local ${LOCAL_MAIN_REF} restarts, once ${cwd} holds it, each bus process whose code it changed, and this supervisor when its own code changed, and each tick starts a switched-on worker that is not running and stops a switched-off one that is`)
  try {
    await superviseUntilReplacedOn(SUPERVISOR_PROCESS_BUS, {
      supervisor,
      keeper,
      judge: new LivenessJudge(workers, beats, () => Date.now(), () => expectedRunning(workers, wanted()), (name: string): Promise<string[]> => restartSilent(name, wanted(), { processes, start, stop: running => stopInstance(running, processes, sleep, signalLog(workers, beats, RESTART_WHY)) }), { startOf: pid => psStartOf(pid, table), cards: cardTransitions() }, HOST_VITALS),
      windowEnds: new WindowSessionEnds(sessionEndRepositoryOf(db, WINDOW_SESSION_BUS), cwd, () => Date.now(), PREFIX),
      windowSubagents: new WindowSubagentTick((subagent, at) => recordWindowSubagent(beats.append, subagent, at, cwd), cwd, () => Date.now(), PREFIX),
      order: orderAndShardTermTicks(db, cwd, () => endedTermOf(busDir)),
      handover: new GenerationHandover(workers, livesIn(table), () => Date.now(), running => stopInstance(running, readableRows(table), sleep, signalLog(workers, beats, DRAIN_WHY)), handedGeneration(generation)),
      heal: new BusHealer({ file: busFile, nodes, now: () => new Date(), watch: new CorruptionWatch(busLaunches(reviewOfTheBus).map(launch => path.join(busDir, launch.log))) }),
      snapshot: new BusSnapshot({ records, bus: busFile, file: snapshotPathOf(busPath), now: () => Date.now(), paused: () => nodes.held() }),
      relaunch: { busDir, env, generation: installedGeneration(), start: starts.supervisor },
      print: line => console.log(line),
      pause: sampledEveryTick(table, async () => sleep(CHECK_MS)),
    })
    return 0
  }
  finally {
    db.close()
  }
}

export async function runBgCommand(argv: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const busDir = pinnedBusDir(env)
  const command = bgCommand(argv)
  if (command.kind === 'supervise') {
    process.exitCode = await supervise(busDir, process.cwd(), reviewOfTheBus, env, sampledMachineTable(new OsProcessTable()))
    return
  }
  if (command.kind === 'switch') {
    printBg(switchCommand(busDir, command.worker, command.on))
    return
  }
  if (command.kind === 'detection') {
    printBg(detectionCommand(busDir, command.worker, command.live, command.live ? SUPERVISOR_PROCESS_BUS.decisionsInForce() : []))
    return
  }
  printBg(await startBusOn(SUPERVISOR_PROCESS_BUS, busDir, undefined, undefined, undefined, liveThenStored(new OsProcessTable(), new StoredProcessTable(machineProcesses())), env))
}
