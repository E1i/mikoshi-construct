import type { OpenSupervisor, SupervisorOpeners } from '../core/repositories/supervisor-repository.js'
import type { BgResult, DetachedLaunch, ProcessList } from './bg.js'
import type { RecordedStartOptions } from './recorded-worker.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { BUS_FILE } from '../core/layout/bus-path.js'
import { withOpened } from '../core/repositories/supervisor-repository.js'
import { thisBus } from './bg.js'
import { registeredStart } from './bus-heal.js'
import { recordedWorker, recordingStart } from './recorded-worker.js'

export interface ReviewBgBus extends SupervisorOpeners {
  reviewProcess: string
  instanceFile: string
  markers: readonly string[]
}

export function busShadowProblemsOn(open: OpenSupervisor, busPath: string): string[] {
  if (!existsSync(busPath))
    return [`there is no bus.db at ${busPath}; the shadow has not run there`]
  return withOpened(open, busPath, (supervisor) => {
    try {
      return supervisor.shadowProblems()
    }
    catch (error) {
      return [`the shadow report could not be read: ${error instanceof Error ? error.message : String(error)}`]
    }
  })
}

export function startReviewWorkerOn(bus: Omit<ReviewBgBus, 'openSupervisor'>, launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList, options: RecordedStartOptions): BgResult {
  const held = launch.instanceFile === bus.instanceFile
    ? recordedWorker(bus.openBeats, { file: path.join(busDir, bus.instanceFile), node: bus.reviewProcess, markers: bus.markers, bus: thisBus(env) }, processes, options.now())
    : undefined
  if (held !== undefined)
    return { stdout: [], stderr: [`${launch.prefix}${launch.script} is already running as pid ${held.pid} (${held.args}); nothing started`], exitCode: 1, alreadyRunning: held }
  return recordingStart(bus.openWorkers, options)(launch, busDir, env, processes)
}

export function startReviewWorkerByHandOn(bus: Omit<ReviewBgBus, 'openSupervisor'>, launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList, options: RecordedStartOptions): BgResult {
  const busPath = thisBus(env) ?? path.join(path.dirname(busDir), BUS_FILE)
  return registeredStart(busPath, (...asked) => startReviewWorkerOn(bus, ...asked, options))(launch, busDir, env, processes)
}

export function reviewBgBusOf(openers: SupervisorOpeners, reviewProcess: string, instanceFile: string, markers: readonly string[]): ReviewBgBus {
  return { ...openers, reviewProcess, instanceFile, markers }
}
