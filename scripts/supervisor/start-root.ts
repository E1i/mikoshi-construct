import type { BgResult } from './bg.js'
import type { KeepAliveParts } from './launchd/install-process.js'
import type { ServerSpawner } from './start-process.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { KEPT_BOARD_VARIABLE } from '../../src/commands/board/opener.js'
import { busDirOf } from '../core/bus-path.js'
import { asksForHelp } from '../core/consumer-commands.js'
import { machineProcesses } from '../core/machine-sessions.js'
import { MODE_FLAG } from '../core/owner-commands.js'
import { shadowReading } from '../core/report.js'
import { decisionReadsOf } from '../core/repositories/decision-repository.js'
import { windowShardRulesOf } from '../core/repositories/rule-repository.js'
import { supervisorOpenersOf, withOpened } from '../core/repositories/supervisor-repository.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { inForceDecisions } from '../policy/decisions/index.js'
import { decisionsAdderOpeningTheBus } from '../policy/decisions/projection.js'
import { activeWindowShards } from '../policy/shards.js'
import { processPrograms } from '../ports/child-process.js'
import { decisionsDisk } from '../ports/decisions-disk.js'
import { GH_ACCOUNT_FLAG } from '../ports/gh-account.js'
import { OsProcessTable, StoredProcessTable } from '../ports/process-table.js'
import { installedPackage, printBg, psList } from './bg.js'
import { busProjections, cardTransitions, decisionsOfTheBus, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, reviewLaunch, RULE_READS, SUPERVISOR_BUS } from './composition.js'
import { accountChoiceOf, chooseAccount, factoryBusOf, HOLD_FLAG, systemLaunchctl } from './launchd/install-process.js'
import { liveThenStored } from './recorded-worker.js'
import { reviewBgBusOf } from './review-bg-process.js'
import { BoardServerKeeper, bootTime, busDecisionsText, HOURS_FLAG, leftToKeepAlive, LIVE_SWITCH, MIKO_FLAG, raiseByKeepAlive, recordOn, runMode, runStart, serverChildOf, SHADOW_SWITCH, spawnBoardServer, startCommandOf, startThroughMiko, USAGE } from './start-process.js'
import { startBusOn, supervisorProcessBusOf } from './supervisor-process.js'

const ENTRY_FLAGS: readonly string[] = [MIKO_FLAG, HOLD_FLAG, MODE_FLAG, HOURS_FLAG, LIVE_SWITCH, SHADOW_SWITCH, GH_ACCOUNT_FLAG]

const { openBus, defaultBusPath, reviewProcess } = SUPERVISOR_BUS
const OPENERS = supervisorOpenersOf({ ...SUPERVISOR_BUS, shadowProblems: db => shadowReading(db, busProjections(), REVIEW_READS).problems })
const SUPERVISOR_PROCESS_BUS = supervisorProcessBusOf(
  { busPath: defaultBusPath, decisionsInForce: () => withOpened(openBus, defaultBusPath(), db => inForceDecisions(decisionReadsOf(db))), cards: cardTransitions, table: new OsProcessTable() },
  reviewBgBusOf(OPENERS, reviewProcess, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS),
  reviewLaunch,
)

const spawnChildProcess: ServerSpawner = (program, args, { cwd, env }) => serverChildOf(processPrograms.start(program, args, { cwd, env, output: 'dropped', errors: 'dropped' }))

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (asksForHelp(argv)) {
    console.log(USAGE)
    return
  }
  const known = ENTRY_FLAGS.includes(argv[0] ?? '')
  const login = known ? accountChoiceOf(argv) : null
  const command = known && login === null ? startCommandOf(argv) : null
  if (login === null && command === null) {
    console.error(USAGE)
    process.exitCode = 2
    return
  }
  const busDb = factoryBusOf(process.env, os.homedir(), process.cwd())
  const keepAlive: KeepAliveParts = {
    platform: process.platform,
    home: os.homedir(),
    uid: process.getuid?.() ?? 0,
    path: process.env.PATH ?? '',
    busDb,
    busDir: busDirOf(busDb),
    launchctl: systemLaunchctl,
    env: process.env,
  }
  if (command === null) {
    printBg(chooseAccount(realpathSync(process.cwd()), installedPackage(), login!, keepAlive))
    return
  }
  if (command.kind !== 'start') {
    printBg(runMode(command, {
      busDir: busDirOf(busDb),
      channel: ownerChannelOfBus(os.homedir(), busDb),
      now: () => new Date(),
      uuid: randomUUID,
      record: recordOn(OPENERS.openSupervisor, busDb),
      activeWindows: now => withOpened(openBus, busDb, db => activeWindowShards(windowShardRulesOf(db, RULE_READS), now)),
      addDecision: decisionsAdderOpeningTheBus(decisionsDisk, busDb, () => new Date(), (file, work) => withOpened(openBus, file, db => work(decisionsOfTheBus(db)))),
      decisionsText: busDecisionsText(busDb),
    }))
    return
  }
  const busDir = busDirOf(busDb)
  const start = async (): Promise<BgResult> => runStart(realpathSync(process.cwd()), installedPackage(), keepAlive, async () => startBusOn(SUPERVISOR_PROCESS_BUS, busDir, undefined, undefined, undefined, liveThenStored(new OsProcessTable(), new StoredProcessTable(machineProcesses())), process.env))
  if (!command.hold) {
    printBg(await startThroughMiko(busDir, new Date(), async () => leftToKeepAlive(realpathSync(process.cwd()), os.homedir(), process.env) ?? start()))
    return
  }
  const wait = async (ms: number): Promise<void> => {
    await sleep(ms)
  }
  const say = (line: string): void => console.log(line)
  const repository = realpathSync(process.cwd())
  await raiseByKeepAlive(busDir, start, { busDb, processes: psList(new OsProcessTable()), wait, say }, bootTime, printBg, new BoardServerKeeper(() => spawnBoardServer(repository, process.env, KEPT_BOARD_VARIABLE, spawnChildProcess), wait, say))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main()
