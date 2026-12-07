import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites, siteLine } from '../../contract/factory/overlaps.js'
import { SESSION_LIVENESS } from '../../supervisor/liveness-sites.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const conceptNamed = (id: string) => [CONCEPTS.find(concept => concept.id === id)!]
const SCAN_TIMEOUT = 180_000

describe('whether a session is alive is judged in one leaf', () => {
  it('names scripts/ports/session-liveness.ts the owner of the live-session concept', () => {
    expect(conceptNamed('live-session')[0]!.owner).toBe(SESSION_LIVENESS)
  })

  it('leaves no live-session site outside the leaf', () => {
    expect(findSites(ROOT, conceptNamed('live-session')).map(siteLine)).toEqual([])
  }, SCAN_TIMEOUT)

  it('leaves no answer-duties site in the answer executor or the answerer', () => {
    expect(findSites(ROOT, conceptNamed('answer-duties')).map(siteLine)).toEqual([])
  }, SCAN_TIMEOUT)
})
