import process from 'node:process'
import { isMainThread, workerData } from 'node:worker_threads'
import { REDUCER_LOOP_BUS_PATH, REDUCER_LOOP_HOME, REDUCER_LOOP_PERIOD } from './reducer-loop.js'
import { runReducerLoop } from './reducer-thread.js'

const started = workerData as Record<string, unknown> | null
if (!isMainThread && typeof started?.[REDUCER_LOOP_BUS_PATH] === 'string' && typeof started[REDUCER_LOOP_HOME] === 'string')
  await runReducerLoop(started[REDUCER_LOOP_BUS_PATH], started[REDUCER_LOOP_HOME], Number(started[REDUCER_LOOP_PERIOD]), process.env)
