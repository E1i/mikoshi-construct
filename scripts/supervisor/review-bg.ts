import type { ProcessTable } from '../ports/process-table.js'
import type { BgResult, DetachedLaunch, ProcessList } from './bg.js'
import type { ReviewBgBus } from './review-bg-process.js'
import { supervisorOpenersOf } from '../core/repositories/supervisor-repository.js'
import { shadowReading } from '../core/session/report.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { busProjections, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, SUPERVISOR_BUS } from './composition.js'
import { busShadowProblemsOn, reviewBgBusOf, startReviewWorkerByHandOn } from './review-bg-process.js'

const OPENERS = supervisorOpenersOf({ ...SUPERVISOR_BUS, shadowProblems: db => shadowReading(db, busProjections(), REVIEW_READS).problems })
export const REVIEW_BG_BUS: ReviewBgBus = reviewBgBusOf(OPENERS, SUPERVISOR_BUS.reviewProcess, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS)

export function busShadowProblems(busPath: string): string[] {
  return busShadowProblemsOn(REVIEW_BG_BUS.openSupervisor, busPath)
}

export function startReviewWorker(launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList, table: ProcessTable, now: () => number): BgResult {
  return startReviewWorkerByHandOn(REVIEW_BG_BUS, launch, busDir, env, processes, { table, now })
}
