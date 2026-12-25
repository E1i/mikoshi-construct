import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { requestToolRecordsOf } from '../core/repositories/window-request-repository.js'
import { ownerChannelOfBus } from '../owner/channel.js'
import { decisionWritesOfBus } from '../policy/decisions/projection.js'
import { realRequestTools } from '../window/window-request-tools.js'
import { requestRepositoryOver, WindowRequests } from '../window/window-requests.js'
import { busProjections, composeBus, DECISION_EVENT_READS, SUPERVISOR_BUS, windowRequestBus } from './composition.js'
import { REDUCER_LOOP_BUS_PATH, REDUCER_LOOP_HOME, REDUCER_LOOP_PERIOD, REDUCER_PASS_DONE } from './reducer-loop.js'
import { composeReducerPassOn, reducerLoopOn } from './run-process.js'

const REDUCER_BUS: Parameters<typeof composeReducerPassOn<ReturnType<typeof busProjections>>>[0] = {
  supervisor: SUPERVISOR_BUS,
  compose: composeBus,
  projections: busProjections,
  windowRequests: (db, busPath, clock, home, repo, env, projections) => {
    const requestBus = windowRequestBus()
    return new WindowRequests(requestRepositoryOver(requestBus)(db), clock, realRequestTools(requestToolRecordsOf(db, requestBus), decisionWritesOfBus(db, busPath, () => new Date(), projections, DECISION_EVENT_READS), busPath, repo, env), ownerChannelOfBus(home, busPath))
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
