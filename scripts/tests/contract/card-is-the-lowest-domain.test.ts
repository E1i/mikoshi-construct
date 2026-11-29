import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { boundaryNumbers, boundaryReport } from '../../contract/module-graph/boundary.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const REPO_SCAN_TIMEOUT = 180_000

const UPWARD_ROWS = ['intake', 'plan', 'quality'].map(to => `boundary:card->${to}`)

describe('card is the lowest domain module: it imports nothing from intake, plan or quality', () => {
  it('the recorded ratchet holds no card row into intake, plan or quality', () => {
    const recorded = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/ratchet.json'), 'utf8')) as Record<string, number>
    for (const row of UPWARD_ROWS)
      expect(recorded[row] ?? 0, row).toBe(0)
  })

  it('the boundary graph counts no import from card into intake, plan or quality', () => {
    const numbers = boundaryNumbers(boundaryReport(REPO_ROOT).violations)
    for (const row of UPWARD_ROWS)
      expect(numbers[row] ?? 0, row).toBe(0)
  }, REPO_SCAN_TIMEOUT)
})
