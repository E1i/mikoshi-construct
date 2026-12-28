import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { repositoryReport } from '../../../contract/module-graph/report.js'
import { FACTORY_WORKERS } from '../../../core/layout/factory-paths.js'
import { SWITCH_FLAG } from '../../../ports/bus-process-flags.js'
import { busLaunches, wantedLaunches, workerLaunches } from '../../../supervisor/workers.js'
import { fakeReviewLaunch, REVIEW_INSTANCE_FILE } from '../../bus/bus-fake.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const WORKERS = 'scripts/supervisor/workers.ts'
const REVIEW_BG = 'scripts/supervisor/review-bg.ts'
const SUPERVISOR = 'scripts/supervisor/supervisor.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const NOWHERE = '/nonexistent-bus-dir'
const ROOT_REVIEW_LAUNCH = /export function reviewLaunch\(preflight: \(\) => string\[\]\): DetachedLaunch \{\n {2}return \{[^\n]*\binstanceFile: REVIEW_INSTANCE_FILE,[^\n]*\bpreflight \}\n\}/

describe('the worker registry takes the review launch from its root', () => {
  it('repositoryReport() holds no import scripts/supervisor/workers.ts -> scripts/supervisor/review-bg.ts', () => {
    const { graph } = repositoryReport()
    expect(graph.imports.filter(({ from, to }) => from === WORKERS && to === REVIEW_BG)).toEqual([])
    expect(graph.imports.filter(({ from, to }) => from === WORKERS && to === COMPOSITION)).toEqual([])
    expect(graph.imports.some(({ from, to }) => from === SUPERVISOR && to === COMPOSITION)).toBe(true)
    expect(graph.imports.some(({ from, to }) => from === REVIEW_BG && to === COMPOSITION)).toBe(true)
  })

  it('the review launch the registry hands out is the one its caller gave', () => {
    const review = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG, () => ['a problem'])
    expect(workerLaunches(review).review).toBe(review)
    expect(busLaunches(review)).toContain(review)
    expect(review.instanceFile).toBe(REVIEW_INSTANCE_FILE)
    expect(review.preflight?.()).toEqual(['a problem'])
    expect(wantedLaunches(NOWHERE, review, [], new Date()).map(launch => launch.script)).not.toContain(review.script)
    const composition = readFileSync(path.join(ROOT, COMPOSITION), 'utf8')
    expect(composition).toContain(`export const REVIEW_INSTANCE_FILE = '${REVIEW_INSTANCE_FILE}'`)
    expect(composition).toMatch(ROOT_REVIEW_LAUNCH)
  })
})
