import type { ReviewPlanner } from './review-depth.js'
import process from 'node:process'
import { reviewReaderAt } from '../../core/repositories/review-repository.js'
import { cardBodiesAt, cardTreesAt, PROCESS_ENVIRONMENT, REVIEW_BUS } from '../../supervisor/composition.js'
import { busReviewPlanner, planLeaseOnStdin } from './review-worker.js'

function plannerOfTheBus(): ReviewPlanner {
  const busPath = REVIEW_BUS.defaultPath()
  return busReviewPlanner({ catalog: REVIEW_BUS, read: reviewReaderAt(REVIEW_BUS, busPath), treeOf: cardTreesAt(busPath, PROCESS_ENVIRONMENT) }, cardBodiesAt(busPath), process.cwd())
}

process.exitCode = await planLeaseOnStdin(plannerOfTheBus, process.argv.slice(2))
