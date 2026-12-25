import type { BgResult, DetachedLaunch, ProcessList } from './bg.js'
import type { ReviewBgBus } from './review-bg-process.js'
import { shadowReading } from '../core/report.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { busProjections, LEASE_HOLDER_BUS, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, SUPERVISOR_BUS } from './composition.js'
import { busShadowProblemsOn, reviewBgBusOf, startReviewWorkerOn } from './review-bg-process.js'

export const REVIEW_BG_BUS: ReviewBgBus = reviewBgBusOf(SUPERVISOR_BUS, LEASE_HOLDER_BUS, REVIEW_INSTANCE_FILE, REVIEW_WORKER_MARKERS, db => shadowReading(db, busProjections(), REVIEW_READS).problems)

export function busShadowProblems(busPath: string): string[] {
  return busShadowProblemsOn(REVIEW_BG_BUS, busPath)
}

export function startReviewWorker(launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList): BgResult {
  return startReviewWorkerOn(REVIEW_BG_BUS, launch, busDir, env, processes)
}
