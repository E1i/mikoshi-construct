import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites, siteLine } from '../../contract/factory/overlaps.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const HANDOFF_STATUS = [CONCEPTS.find(concept => concept.id === 'handoff-status')!]
const SCAN_TIMEOUT = 180_000

describe('the handoff STATUS line has one reader', () => {
  it('leaves no handoff-status site outside scripts/core/session/handoff-status.ts', () => {
    expect(findSites(ROOT, HANDOFF_STATUS).map(siteLine)).toEqual([])
  }, SCAN_TIMEOUT)
})
