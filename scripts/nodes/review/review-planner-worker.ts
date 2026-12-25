import process from 'node:process'
import { REVIEW_BUS } from '../../supervisor/composition.js'
import { reviewPlannerAt } from './review-root.js'
import { planLeaseOnStdin } from './review-worker.js'

process.exitCode = await planLeaseOnStdin(() => reviewPlannerAt(REVIEW_BUS.defaultPath(), process.cwd()), process.argv.slice(2))
