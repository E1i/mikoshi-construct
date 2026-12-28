import type { ReducerPass } from './reducer-loop.js'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { parentPort } from 'node:worker_threads'
import { eventsWakerOf, reducerRecordsOf } from '../core/repositories/bus-run-repository.js'
import { requestToolRecordsOf } from '../core/repositories/window-request-repository.js'
import { realProcesses } from '../nodes/restart/chain-process.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { decisionWritesOfBus } from '../policy/decisions/projection.js'
import { decisionsDisk } from '../ports/decisions-disk.js'
import { OsProcessTable } from '../ports/process-table.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { requestRepositoryOver, WindowRequestRunner } from '../window/window-requests.js'
import { busProjections, composeBus, decisionsOfTheBus, SUPERVISOR_BUS, windowRequestBus } from './composition.js'
import { REDUCER_PASS_DONE } from './reducer-loop.js'
import { composeReducerPassOn, QUIET_REDUCED_MS, reducerLoopOn } from './run-process.js'

type BusConnection = ReturnType<typeof SUPERVISOR_BUS.openBus>

function composeReducerPass(db: BusConnection, busPath: string, home: string, env: NodeJS.ProcessEnv, log: (line: string) => void): ReducerPass {
  composeBus(db)
  const clock = (): Date => new Date()
  const projections = busProjections()
  const requestBus = windowRequestBus()
  const tools = realRequestTools(requestToolRecordsOf(db, requestBus), decisionWritesOfBus(decisionsOfTheBus(db), decisionsDisk, busPath, clock, projections), busPath, process.cwd(), env, clock, realProcesses(new OsProcessTable()))
  return composeReducerPassOn({
    records: reducerRecordsOf(db, SUPERVISOR_BUS, projections),
    waker: eventsWakerOf(db, SUPERVISOR_BUS),
    requests: new WindowRequestRunner(requestRepositoryOver(requestBus)(db), clock, tools, ownerChannelOfBus(home, busPath)),
  }, busPath, clock, log, QUIET_REDUCED_MS)
}

export async function runReducerLoop(busPath: string, home: string, periodMs: number, env: NodeJS.ProcessEnv, running: () => boolean = () => true, log: (line: string) => void = console.log, passed: () => void = () => parentPort?.postMessage(REDUCER_PASS_DONE)): Promise<void> {
  const db = SUPERVISOR_BUS.openBus(busPath)
  try {
    const loop = reducerLoopOn({ supervisor: SUPERVISOR_BUS }, composeReducerPass(db, busPath, home, env, log), periodMs)
    while (running()) {
      const lines = loop.step()
      if (lines.length > 0)
        log(lines.join('\n'))
      passed()
      await sleep(periodMs)
    }
  }
  finally {
    db.close()
  }
}
