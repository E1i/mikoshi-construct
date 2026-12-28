import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PACKAGE_SCRIPT_LAUNCHER } from '../scripts/core/layout/built-entry.js'
import { onTheHarnessRoute, packageScripts, reachedByHarness } from './package-scripts.js'

const MANIFEST = path.resolve(import.meta.dirname, '../package.json')
const OUTSIDE_THE_HARNESS = (JSON.parse(readFileSync(MANIFEST, 'utf8')) as { scriptsOutsideTheHarness: Record<string, string> }).scriptsOutsideTheHarness

describe('every gate is reachable from the harness, and anything outside it says why', () => {
  it('reaches a harness chain with more than one script in it, so the partition is not over nothing', () => {
    expect(reachedByHarness().size).toBeGreaterThan(3)
    expect(reachedByHarness()).toContain('quality')
  })

  it('runs the harness steps under scripts/quality/lock.ts, so two quality runs on one machine take turns', () => {
    expect(packageScripts().quality).toBe(`${PACKAGE_SCRIPT_LAUNCHER} scripts/quality/lock.ts ${PACKAGE_SCRIPT_LAUNCHER} scripts/scratch/run.ts pnpm run quality:steps`)
    expect(reachedByHarness()).toContain('quality:steps')
  })

  it('runs the pinned-action input check offline through the harness test step, and keeps its fetching writer outside it', () => {
    expect(reachedByHarness()).toContain('test')
    expect(OUTSIDE_THE_HARNESS['contract:actions']).toContain('scripts/tests/contract/action-inputs.test.ts')
    expect(packageScripts()['contract:actions']).not.toContain('--fetch')
    expect(reachedByHarness()).not.toContain('contract:actions:fetch')
    expect(OUTSIDE_THE_HARNESS).toHaveProperty('contract:actions:fetch')
  })

  it('classifies every script as reached by the harness or declared outside it with a reason', () => {
    const inside = onTheHarnessRoute()
    const unclassified = Object.keys(packageScripts()).filter(name => !inside.has(name) && !(name in OUTSIDE_THE_HARNESS))
    expect(unclassified).toEqual([])
  })

  it('goes red for a gate lifted out of the harness, which is how a correct check ends up off the route', () => {
    const lifted = { ...packageScripts(), 'quality:steps': packageScripts()['quality:steps'].replace(' && pnpm docs:anchors', '') }
    const inside = onTheHarnessRoute(lifted)
    expect(inside.has('docs:anchors')).toBe(false)
    expect(Object.keys(lifted).filter(name => !inside.has(name) && !(name in OUTSIDE_THE_HARNESS))).toContain('docs:anchors')
  })
})
