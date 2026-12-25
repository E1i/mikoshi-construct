import type { BgResult } from './bg.js'
import type { KeepAliveParts } from './launchd/install-process.js'
import type { ServerSpawner } from './start-process.js'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { KEPT_BOARD_VARIABLE } from '../../src/commands/board/opener.js'
import { busDirOf } from '../core/bus-path.js'
import { asksForHelp } from '../core/consumer-commands.js'
import { MODE_FLAG } from '../core/owner-commands.js'
import { shadowReading } from '../core/report.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { activeWindowShards } from '../policy/shards.js'
import { GH_ACCOUNT_FLAG } from '../ports/gh-account.js'
import { installedPackage, printBg, psList } from './bg.js'
import { busProjections, cardTransitions, DECISION_EVENT_READS, LEASE_HOLDER_BUS, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, reviewLaunch, RULE_READS, SUPERVISOR_BUS } from './composition.js'
import { accountChoiceOf, chooseAccount, factoryBusOf, HOLD_FLAG, systemLaunchctl } from './launchd/install-process.js'
import { reviewBgBusOf } from './review-bg-process.js'
import { BoardServerKeeper, bootTime, busDecisionsAdder, busDecisionsText, HOURS_FLAG, leftToKeepAlive, LIVE_SWITCH, MIKO_FLAG, raiseByKeepAlive, recordOn, runMode, runStart, SHADOW_SWITCH, spawnBoardServer, startCommandOf, startThroughMiko, USAGE, withBusOn } from './start-process.js'
import { startBusOn, supervisorProcessBusOf } from './supervisor-process.js'

const ENTRY_FLAGS: readonly string[] = [MIKO_FLAG, HOLD_FLAG, MODE_FLAG, HOURS_FLAG, LIVE_SWITCH, SHADOW_SWITCH, GH_ACCOUNT_FLAG]

const SUPERVISOR_PROCESS_BUS = supervisorProcessBusOf(SUPERVISOR_BUS, cardTransitions, reviewBgBusOf(SUPERVISOR_BUS, LEASE_HOLDER_BUS, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, db => shadowReading(db, busProjections(), REVIEW_READS).problems), reviewLaunch)

const spawnChildProcess: ServerSpawner = (program, args, options) => {
  const child = spawn(program, args, options)
  return { once: (event, listener) => child.once(event, listener), kill: () => child.kill() }
}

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
      record: recordOn(SUPERVISOR_BUS, busDb),
      activeWindows: now => withBusOn(SUPERVISOR_BUS, busDb, db => activeWindowShards(db, RULE_READS, now)),
      addDecision: busDecisionsAdder(DECISION_EVENT_READS, busDb, () => new Date()),
      decisionsText: busDecisionsText(busDb),
    }))
    return
  }
  const busDir = busDirOf(busDb)
  const start = async (): Promise<BgResult> => runStart(realpathSync(process.cwd()), installedPackage(), keepAlive, async () => startBusOn(SUPERVISOR_PROCESS_BUS, busDir, undefined, undefined, undefined, undefined, process.env))
  if (!command.hold) {
    printBg(await startThroughMiko(busDir, new Date(), async () => leftToKeepAlive(realpathSync(process.cwd()), os.homedir(), process.env) ?? start()))
    return
  }
  const wait = async (ms: number): Promise<void> => {
    await sleep(ms)
  }
  const say = (line: string): void => console.log(line)
  const repository = realpathSync(process.cwd())
  await raiseByKeepAlive(busDir, start, { busDb, processes: psList(), wait, say }, bootTime, printBg, new BoardServerKeeper(() => spawnBoardServer(repository, process.env, KEPT_BOARD_VARIABLE, spawnChildProcess), wait, say))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main()
