import type { WriteSite } from '../../core/projection-writes.js'
import type { LivenessSite } from '../../supervisor/liveness-sites.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { knownSiteRatchet } from '../../core/layout/known-sites.js'
import { sortedSites, staleSites, unrecordedSites } from '../../core/projection-writes.js'
import { sortedLivenessSites, staleLivenessSites, unrecordedLivenessSites } from '../../supervisor/liveness-sites.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const FORMER_COPIES = ['scripts/core/projection-writes.ts', 'scripts/supervisor/liveness-sites.ts']

const write = (unit: string): WriteSite => ({ file: 'scripts/core/queue.ts', unit, table: 'tasks', operation: 'update' })
const liveness = (file: string): LivenessSite => ({ file, kind: 'kill' })

describe('one known-site ratchet serves both checks', () => {
  it('an unrecorded site is reported by both known-site checks', () => {
    expect(unrecordedSites([write('known'), write('sneak')], [write('known')])).toEqual([write('sneak')])
    expect(unrecordedLivenessSites([liveness('a.ts'), liveness('b.ts')], [liveness('a.ts')])).toEqual([liveness('b.ts')])
  })

  it('a recorded site that is no longer found is stale in both checks', () => {
    expect(staleSites([write('known')], [write('known'), write('gone')])).toEqual([write('gone')])
    expect(staleLivenessSites([liveness('a.ts')], [liveness('a.ts'), liveness('gone.ts')])).toEqual([liveness('gone.ts')])
  })

  it('sorts by the key and keeps one site per key', () => {
    expect(sortedSites([write('b'), write('a'), write('b')])).toEqual([write('a'), write('b')])
    expect(sortedLivenessSites([liveness('z.ts'), liveness('a.ts'), liveness('a.ts')])).toEqual([liveness('a.ts'), liveness('z.ts')])
  })

  it('compares sites by the key it is given, not by identity', () => {
    const byFile = knownSiteRatchet<{ file: string, note: string }>(site => site.file)
    expect(byFile.unrecorded([{ file: 'a', note: 'new' }], [{ file: 'a', note: 'old' }])).toEqual([])
  })

  it.each(FORMER_COPIES)('%s keeps no copy of the ratchet', (file) => {
    expect(readFileSync(path.join(ROOT, file), 'utf8')).not.toMatch(/new Set\(known\.map/)
  })
})
