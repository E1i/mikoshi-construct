import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites, siteLine } from '../../contract/factory/overlaps.js'
import { markedSessionRuns } from '../../ports/session-liveness.js'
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

  it('never counts a session alive for a client with no session marker, even over a command that reads null', () => {
    const noMarker = { sessionMarker: () => null }
    const row = { pid: 4242, ppid: 1, pgid: 4242, started: 'Sat Dec 12 10:00:00 2026', command: 'node worker.js --session null' }
    expect(markedSessionRuns(noMarker, 's-1', [row])).toBe(false)
  })

  it('counts a session alive when a process command carries its marker', () => {
    const marked = { sessionMarker: (id: string) => `session=${id}` }
    const row = { pid: 4242, ppid: 1, pgid: 4242, started: 'Sat Dec 12 10:00:00 2026', command: 'agent-client session=s-1' }
    expect(markedSessionRuns(marked, 's-1', [row])).toBe(true)
  })
})
