import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites, siteLine } from '../../contract/factory/overlaps.js'
import { isAlive as lockAlive } from '../../quality/lock.js'
import { PID_ALIVE, pidAlive } from '../../quality/pid-alive.js'
import { isAlive as runRootAlive } from '../../scratch/run-root.js'
import { alive as bgAlive } from '../../supervisor/bg.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const SCAN_TIMEOUT = 180_000
const PID_LIVENESS = CONCEPTS.find(concept => concept.id === 'pid-liveness')!
const ROUTED_SITES = ['scripts/ladder/cleanup.ts', 'scripts/quality/lock.ts', 'scripts/scratch/run-root.ts', 'scripts/supervisor/bg.ts'] as const
const PID_PROBE = /process\.kill\(\s*\w+\s*,\s*0\s*\)/
const NO_SUCH_PID = 2 ** 22 + 1

describe('whether a pid is alive is probed only by its one owner', () => {
  it('names scripts/quality/pid-alive.ts the owner of pid-liveness', () => {
    expect(PID_LIVENESS.owner).toBe(PID_ALIVE)
  })

  it('leaves no pid-liveness site outside the owner', () => {
    expect(findSites(ROOT, [PID_LIVENESS]).map(siteLine)).toEqual([])
  }, SCAN_TIMEOUT)

  it.each(ROUTED_SITES)('%s probes a pid only through the owner', (file) => {
    const text = readFileSync(path.join(ROOT, file), 'utf8')
    expect(text).not.toMatch(PID_PROBE)
    expect(text).toMatch(/import \{ pidAlive \} from '[./]+(?:quality\/)?pid-alive\.js'/)
  })

  it('the probes the sites export are the owner\'s', () => {
    expect([lockAlive, runRootAlive, bgAlive]).toEqual([pidAlive, pidAlive, pidAlive])
  })

  it('answers alive for this process and dead for a pid past the table', () => {
    expect(pidAlive(process.pid)).toBe(true)
    expect(pidAlive(NO_SUCH_PID)).toBe(false)
  })
})
