import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const REMAINDER_ON_THE_FAKE = [
  'scripts/tests/supervisor/factory-starts-through-miko.test.ts',
  'scripts/tests/window/owner-answers-apply-themselves.test.ts',
  'scripts/tests/miko/compact-start.test.ts',
  'tests/board/minors.test.ts',
  'tests/contract/factory-bump.test.ts',
  'tests/contract/factory.test.ts',
  'tests/check-acceptance-card.test.ts',
  'tests/delivery-boundary.test.ts',
]
const IMPORTED_PATH = /^\s*(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]/gm

function ownImports(file: string): string[] {
  const text = readFileSync(path.join(ROOT, file), 'utf8')
  return [...text.matchAll(IMPORTED_PATH)].map(([, specifier]) => path.posix.join(path.posix.dirname(file), specifier!.replace(/\.js$/, '.ts')))
}

describe('the remaining remainder tests import the bus only through the fake or a composed port', () => {
  it('each of the 8 remaining remainder tests imports no bus-owned file itself', () => {
    const busOwned = new Set(MODULE_OWNS.bus)
    expect(busOwned.size).toBeGreaterThan(0)
    expect(REMAINDER_ON_THE_FAKE.map(file => ownImports(file).length).every(count => count > 0)).toBe(true)
    expect(REMAINDER_ON_THE_FAKE.map(file => ({ file, busOwned: ownImports(file).filter(imported => busOwned.has(imported)) })))
      .toEqual(REMAINDER_ON_THE_FAKE.map(file => ({ file, busOwned: [] })))
  })
})
