import type { ReducerPass } from './reducer-loop.js'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { eventsWakerOf, reducerRecordsOf } from '../core/repositories/bus-run-repository.js'
import { requestToolRecordsOf } from '../core/repositories/window-request-repository.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { decisionWritesOfBus } from '../policy/decisions/projection.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { requestRepositoryOver, WindowRequests } from '../window/window-requests.js'
import { busProjections, composeBus, DECISION_EVENT_READS, SUPERVISOR_BUS, windowRequestBus } from './composition.js'
import { REDUCER_LOOP_BUS_PATH, REDUCER_LOOP_HOME, REDUCER_LOOP_PERIOD, REDUCER_PASS_DONE } from './reducer-loop.js'
import { composeReducerPassOn, QUIET_REDUCED_MS, reducerLoopOn } from './run-process.js'

type BusConnection = ReturnType<typeof SUPERVISOR_BUS.openBus>

function composeReducerPass(db: BusConnection, busPath: string, home: string, log: (line: string) => void): ReducerPass {
  composeBus(db)
  const clock = (): Date => new Date()
  const projections = busProjections()
  const requestBus = windowRequestBus()
  const tools = realRequestTools(requestToolRecordsOf(db, requestBus), decisionWritesOfBus(db, busPath, clock, projections, DECISION_EVENT_READS), busPath, process.cwd(), process.env)
  return composeReducerPassOn({
    records: reducerRecordsOf(db, SUPERVISOR_BUS, projections),
    waker: eventsWakerOf(db, SUPERVISOR_BUS),
    requests: new WindowRequests(requestRepositoryOver(requestBus)(db), clock, tools, ownerChannelOfBus(home, busPath)),
  }, busPath, clock, log, QUIET_REDUCED_MS)
}

export async function runReducerLoop(busPath: string, home: string, periodMs: number, running: () => boolean = () => true, log: (line: string) => void = console.log, passed: () => void = () => parentPort?.postMessage(REDUCER_PASS_DONE)): Promise<void> {
  const db = SUPERVISOR_BUS.openBus(busPath)
  try {
    const loop = reducerLoopOn({ supervisor: SUPERVISOR_BUS }, composeReducerPass(db, busPath, home, log), periodMs)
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

const started = workerData as Record<string, unknown> | null
if (!isMainThread && typeof started?.[REDUCER_LOOP_BUS_PATH] === 'string' && typeof started[REDUCER_LOOP_HOME] === 'string')
  await runReducerLoop(started[REDUCER_LOOP_BUS_PATH], started[REDUCER_LOOP_HOME], Number(started[REDUCER_LOOP_PERIOD]))
