import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOUNDARY_PREFIX, boundaryNumbers, boundaryReport, violationLine } from '../../contract/module-graph/boundary.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const REPO_SCAN_TIMEOUT = 180_000

const CARD_UPWARD_ROWS = ['intake', 'plan', 'quality'].map(to => `${BOUNDARY_PREFIX}card->${to}`)

function recordedRatchet(): Record<string, number> {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/ratchet.json'), 'utf8')) as Record<string, number>
}

describe('every module reaches another only through its contract', () => {
  it('the tree has no boundary violation and the ratchet holds no boundary row', () => {
    expect(Object.keys(recordedRatchet()).filter(row => row.startsWith(BOUNDARY_PREFIX))).toEqual([])
    expect(boundaryReport(REPO_ROOT).violations.map(violationLine)).toEqual([])
  }, REPO_SCAN_TIMEOUT)

  it('card is the lowest domain module: the graph counts no import from card into intake, plan or quality', () => {
    const numbers = boundaryNumbers(boundaryReport(REPO_ROOT).violations)
    for (const row of CARD_UPWARD_ROWS)
      expect(numbers[row] ?? 0, row).toBe(0)
  }, REPO_SCAN_TIMEOUT)
})
