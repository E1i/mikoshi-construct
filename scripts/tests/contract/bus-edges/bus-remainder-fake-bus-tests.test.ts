import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const REMAINDER_ON_THE_FAKE = [
  'scripts/tests/bus/board-bus-panel.test.ts',
  'scripts/tests/bus/board-session-card.test.ts',
  'scripts/tests/bus/card-line-by-size.test.ts',
  'scripts/tests/bus/check-catalog.test.ts',
  'scripts/tests/ghosts/entry-readers.test.ts',
  'scripts/tests/nodes/launch/launch-sees-only-the-open-release.test.ts',
  'scripts/tests/nodes/witness-title-before-push.test.ts',
]
const IMPORTED_PATH = /^\s*(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]/gm

function ownImports(file: string): string[] {
  const text = readFileSync(path.join(ROOT, file), 'utf8')
  return [...text.matchAll(IMPORTED_PATH)].map(([, specifier]) => path.posix.join(path.posix.dirname(file), specifier!.replace(/\.js$/, '.ts')))
}

describe('the remainder bus tests import the bus only through the fake', () => {
  it('each of the 7 remainder bus tests imports no bus-owned file itself', () => {
    const busOwned = new Set(MODULE_OWNS.bus)
    expect(busOwned.size).toBeGreaterThan(0)
    expect(REMAINDER_ON_THE_FAKE.map(file => ({ file, busOwned: ownImports(file).filter(imported => busOwned.has(imported)) })))
      .toEqual(REMAINDER_ON_THE_FAKE.map(file => ({ file, busOwned: [] })))
  })
})
