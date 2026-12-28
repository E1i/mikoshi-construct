import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FAKE_NOW_TESTS = [
  'scripts/tests/bus/card-line-by-size.test.ts',
  'scripts/tests/bus/check-catalog.test.ts',
  'tests/check-acceptance-card.test.ts',
  'tests/delivery-boundary.test.ts',
  'scripts/tests/ghosts/entry.test.ts',
  'scripts/tests/ghosts/every.test.ts',
  'scripts/tests/ghosts/entry-readers.test.ts',
  'scripts/tests/ghosts/entry-versions.test.ts',
]
const PURE_HOMES = ['scripts/core/events/entry-line.ts', 'scripts/core/session/cadence.ts']
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(): string[] {
  const section = BUS_SECTION.exec(textOf(MODULE_OWNS))?.[1] ?? ''
  return [...section.matchAll(OWNED_PATH)].map(match => match[1] === undefined ? match[2]! : `scripts/${match[1]}`)
}

function busImportsOf(file: string, source: string, owned: readonly string[]): string[] {
  const targets = [...source.matchAll(SPECIFIER)].flatMap((match) => {
    const specifier = match[1] ?? match[2] ?? match[3] ?? ''
    return specifier.startsWith('.') ? [resolved(file, specifier)] : []
  })
  return [...new Set(targets.filter(target => owned.includes(target)))].sort()
}

describe('the fake-now tests reach their constants through non-bus homes', () => {
  it('the reader sees a type-only import, a value import and a re-export of a bus-owned file', () => {
    const sample = [
      `import type { Lease } from '../../core/lease.js'`,
      `import { ENTRY_RESULT } from '../../core/entry.js'`,
      `export { parseEverySeconds } from '../../core/every.js'`,
      `import { BusLease } from '../../core/ports/bus-contract.js'`,
    ].join('\n')
    expect(busImportsOf('scripts/tests/ghosts/sample.test.ts', sample, busOwnedPaths()))
      .toEqual(['scripts/core/entry.ts', 'scripts/core/every.ts', 'scripts/core/lease.ts'])
  })

  it('the fake-now tests import no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(FAKE_NOW_TESTS.map(file => ({ file, busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(FAKE_NOW_TESTS.map(file => ({ file, busCore: [] })))
  })

  it('the new homes of the entry line and the cadence parser are pure and import nothing the bus owns', () => {
    const owned = busOwnedPaths()
    expect(PURE_HOMES.map(file => ({ file, owned: owned.includes(file), busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(PURE_HOMES.map(file => ({ file, owned: false, busCore: [] })))
  })
})
