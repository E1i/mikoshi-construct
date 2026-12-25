import type { DatabaseSync } from 'node:sqlite'
import type { SessionBeatBus } from '../core/repositories/session-beat-repository.js'
import type { WorkerBus } from '../core/repositories/worker-repository.js'
import type { BgResult, DetachedLaunch, ProcessList } from './bg.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { workersAt } from '../core/repositories/worker-repository.js'
import { thisBus } from './bg.js'
import { recordedWorker, recordingStart } from './recorded-worker.js'

export interface ReviewBgBus {
  openBus: (busPath: string) => DatabaseSync
  shadowProblems: (db: DatabaseSync) => string[]
  holders: WorkerBus & { heartbeats: SessionBeatBus }
  reviewProcess: string
  instanceFile: string
  markers: readonly string[]
}

export function busShadowProblemsOn(bus: Pick<ReviewBgBus, 'openBus' | 'shadowProblems'>, busPath: string): string[] {
  if (!existsSync(busPath))
    return [`there is no bus.db at ${busPath}; the shadow has not run there`]
  const db = bus.openBus(busPath)
  try {
    return bus.shadowProblems(db)
  }
  catch (error) {
    return [`the shadow report could not be read: ${error instanceof Error ? error.message : String(error)}`]
  }
  finally {
    db.close()
  }
}

export function startReviewWorkerOn(bus: Omit<ReviewBgBus, 'openBus' | 'shadowProblems'>, launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList): BgResult {
  const held = launch.instanceFile === bus.instanceFile
    ? recordedWorker(sessionBeatsAt(bus.holders.heartbeats), { file: path.join(busDir, bus.instanceFile), node: bus.reviewProcess, markers: bus.markers, bus: thisBus(env) }, processes)
    : undefined
  if (held !== undefined)
    return { stdout: [], stderr: [`${launch.prefix}${launch.script} is already running as pid ${held.pid} (${held.args}); nothing started`], exitCode: 1, alreadyRunning: held }
  return recordingStart(workersAt(bus.holders))(launch, busDir, env, processes)
}

export function reviewBgBusOf(supervisor: Pick<ReviewBgBus, 'openBus' | 'reviewProcess'>, holders: ReviewBgBus['holders'], instanceFile: string, markers: readonly string[], shadowProblems: ReviewBgBus['shadowProblems']): ReviewBgBus {
  return { openBus: supervisor.openBus, reviewProcess: supervisor.reviewProcess, holders, instanceFile, markers, shadowProblems }
}
