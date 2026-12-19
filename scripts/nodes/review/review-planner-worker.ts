import type { ReviewPlanner } from './review-depth.js'
import process from 'node:process'
import { cardBodiesAt, REVIEW_BUS } from '../../supervisor/composition.js'
import { busReviewPlanner, planLeaseOnStdin } from './review-worker.js'

function plannerOfTheBus(): ReviewPlanner {
  const busPath = REVIEW_BUS.defaultPath()
  return busReviewPlanner(REVIEW_BUS, cardBodiesAt(busPath), process.cwd(), busPath)
}

process.exitCode = await planLeaseOnStdin(plannerOfTheBus, process.argv.slice(2))
