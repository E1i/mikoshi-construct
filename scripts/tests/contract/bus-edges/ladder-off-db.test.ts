import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const CUT_FILES = [
  'scripts/ladder/approve.ts',
  'scripts/ladder/brief-finish-cli.ts',
  'scripts/ladder/hash.ts',
  'scripts/ladder/cleanup.ts',
  'scripts/ladder/morse-approve.ts',
  'scripts/ladder/ledger.ts',
  'scripts/ladder/handoff.ts',
  'scripts/ladder/launch.ts',
  'scripts/ladder/supervise.ts',
  'scripts/ladder/status.ts',
  'scripts/ladder/watch.ts',
  'scripts/ladder/journal.ts',
  'scripts/done/check.ts',
]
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

describe('the ladder is off the bus core', () => {
  it('the reader sees a type-only import, a re-export and a value import of a bus-owned file', () => {
    const sample = [
      `import type { DatabaseSync } from '../core/db.js'`,
      `export { BUS_CONTRACT } from '../core/bus-adapter.js'`,
      `import {\n  ghostLinesText,\n} from '../core/bus-history.js'`,
      `import { GHOST_LINE } from '../core/events/events.js'`,
    ].join('\n')
    expect(busImportsOf('scripts/ladder/sample.ts', sample, busOwnedPaths())).toEqual(['scripts/core/bus-adapter.ts', 'scripts/core/bus-history.ts', 'scripts/core/db.ts'])
  })

  it('the bus section of the module ownership names db, the adapter and the history', () => {
    expect(busOwnedPaths()).toEqual(expect.arrayContaining(['scripts/core/db.ts', 'scripts/core/bus-adapter.ts', 'scripts/core/bus-history.ts']))
  })

  it('the ladder imports no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(CUT_FILES.map(file => ({ file, busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(CUT_FILES.map(file => ({ file, busCore: [] })))
  })

  it('handoff.ts takes startedEntryOf from core/events/entry-line.ts and declares no copy of its own', () => {
    const handoff = textOf('scripts/ladder/handoff.ts')
    expect(handoff).not.toMatch(/function startedEntryOf\b/)
    expect(handoff).toMatch(/import \{[^}]*\bstartedEntryOf\b[^}]*\} from '\.\.\/core\/events\/entry-line\.js'/)
    expect(textOf('scripts/core/events/entry-line.ts')).toMatch(/export function startedEntryOf\b/)
  })
})
