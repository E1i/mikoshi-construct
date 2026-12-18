import type { BgResult, DetachedLaunch, ProcessList } from './bg.js'
import type { ReviewBgBus } from './review-bg-process.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busDirOf, pinBus } from '../core/bus-path.js'
import { shadowReading } from '../core/report.js'
import { REVIEW_READS } from '../nodes/review/review-worker.js'
import { printBg, psList } from './bg.js'
import { busProjections, reviewBgBusOf, reviewLaunch } from './composition.js'
import { busShadowProblemsOn, startReviewWorkerOn } from './review-bg-process.js'

export const REVIEW_BG_BUS: ReviewBgBus = reviewBgBusOf(db => shadowReading(db, busProjections(), REVIEW_READS).problems)

export function busShadowProblems(busPath: string): string[] {
  return busShadowProblemsOn(REVIEW_BG_BUS, busPath)
}

export function startReviewWorker(launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList): BgResult {
  return startReviewWorkerOn(REVIEW_BG_BUS, launch, busDir, env, processes)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const busPath = pinBus(process.env, os.homedir(), process.cwd())
  const preflight = (): string[] => busShadowProblems(busPath)
  printBg(startReviewWorker(reviewLaunch(preflight), busDirOf(busPath), process.env, psList()))
}
