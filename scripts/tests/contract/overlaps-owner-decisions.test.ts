import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites, siteLine } from '../../contract/factory/overlaps.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const OWNER_DECISIONS = [CONCEPTS.find(concept => concept.id === 'owner-decisions')!]
const SCAN_TIMEOUT = 180_000

describe('the owner decisions have one home', () => {
  it('leaves no owner-decisions site outside scripts/policy/decisions/', () => {
    expect(findSites(ROOT, OWNER_DECISIONS).map(siteLine)).toEqual([])
  }, SCAN_TIMEOUT)
})
