import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { adapterSuiteBreaks, adapterSuiteOf } from '../../../contract/ratchet.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS_SUBJECT_REMAINDER = [
  'scripts/tests/contract/queue-contour.test.ts',
  'scripts/tests/contract/reducer-contour.test.ts',
  'scripts/tests/contract/plan-folds-contour.test.ts',
  'scripts/tests/contract/bus-cut/lease-task-must-wait.test.ts',
  'scripts/tests/contract/bus-cut/node-task-must-wait.test.ts',
  'scripts/tests/ports/bus-read-seal.test.ts',
  'scripts/tests/core/known-site-ratchet-one-home.test.ts',
  'scripts/tests/core/last-event-id-one-home.test.ts',
  'scripts/tests/core/payload-parse-one-home.test.ts',
  'scripts/tests/core/core-runs-no-git.test.ts',
  'scripts/tests/bus/projection-writes.test.ts',
]
const MOVED_TO_PURE_HOMES = [
  'scripts/tests/ghosts/entry.test.ts',
  'scripts/tests/ghosts/every.test.ts',
]

describe('the bus-subject remainder of gate:bus lives in the adapter suite', () => {
  it('each of the 13 bus-subject remainder tests is in the adapter suite, or no longer reaches the bus core', () => {
    const suite = adapterSuiteOf(ROOT)
    expect(BUS_SUBJECT_REMAINDER.filter(file => !suite.includes(file))).toEqual([])
    expect(MOVED_TO_PURE_HOMES.filter(file => suite.includes(file))).toEqual([])
  })

  it('the adapter suite stays sorted and every member reaches the bus core', () => {
    const suite = adapterSuiteOf(ROOT)
    expect(suite).toEqual([...suite].sort())
    expect(adapterSuiteBreaks(ROOT)).toEqual([])
  }, 120_000)
})
