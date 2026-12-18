import type { busProjections } from './composition.js'
import type { RunBus } from './run-process.js'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { ownerChannelOfBus } from '../owner/channel.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { WindowRequests } from '../window/window-requests.js'
import { DECISION_EVENT_READS, runBusParts, SUPERVISOR_BUS, windowRequestBus } from './composition.js'
import { REDUCER_LOOP_BUS_PATH, REDUCER_LOOP_HOME, REDUCER_LOOP_PERIOD, REDUCER_PASS_DONE } from './reducer-loop.js'
import { composeReducerPassOn, reducerLoopOn } from './run-process.js'

const REDUCER_BUS: RunBus<ReturnType<typeof busProjections>> = {
  ...runBusParts(),
  windowRequests: (db, busPath, clock, home, repo, env, projections) => {
    const requestBus = windowRequestBus()
    return new WindowRequests(db, clock, realRequestTools(requestBus, db, busPath, repo, env, projections, DECISION_EVENT_READS), ownerChannelOfBus(home, busPath), undefined, undefined, undefined, requestBus)
  },
}

export async function runReducerLoop(busPath: string, home: string, periodMs: number, running: () => boolean = () => true, log: (line: string) => void = console.log, passed: () => void = () => parentPort?.postMessage(REDUCER_PASS_DONE)): Promise<void> {
  const db = SUPERVISOR_BUS.openBus(busPath)
  try {
    const loop = reducerLoopOn(REDUCER_BUS, composeReducerPassOn(REDUCER_BUS, db, busPath, () => new Date(), home, process.cwd(), process.env, log), periodMs)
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
