import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const CUT_FILES = [
  'scripts/ci/prepush.ts',
  'scripts/ci/card-runs.ts',
  'scripts/cli/check-catalog.ts',
  'scripts/cli/check-matrix.ts',
  'scripts/quality/witness-records.ts',
]
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const BINDINGS: Readonly<Record<string, readonly RegExp[]>> = {
  'scripts/ci/prepush-entry.ts': [
    /UNMIGRATED_CATALOGS = checkCatalogsOf\(\{ \.\.\.BUS_CONTRACT, open: file => openDatabase\(file, /,
    /fillCatalog\(UNMIGRATED_CATALOGS, \{ busHistory, ghostLinesText \}\)/,
    /checkMatrix\(args, checkCatalogsOf\(BUS_CONTRACT\)\)/,
    /processParts\(heavyStep, UNMIGRATED_CATALOGS\)/,
  ],
  'scripts/nodes/answer/answer-root.ts': [
    /catalogs = checkCatalogsOf\(ANSWER_BUS\)/,
    /greenGateOfCard\(card\.worktree, cardId, catalogs, busPath\)/,
    /busCheckCatalog\(catalogs, busPath\)/,
  ],
  'scripts/nodes/launch/launch-root.ts': [
    /greenGate: \(card, start\) => greenGateOfCard\(card\.worktree, start\.cardId, checkCatalogsOf\(LAUNCH_BUS\), run\.busPath\)/,
  ],
  'scripts/nodes/launch/tree-pr-cli.ts': [
    /CATALOGS = checkCatalogsOf\(LAUNCH_BUS\)/,
    /greenGateOfCard\(worktree, cardId, CATALOGS, REAL_BUS\.busPath\)/,
    /busCheckCatalog\(CATALOGS, REAL_BUS\.busPath\)/,
  ],
  'scripts/nodes/review/depth-sources.ts': [
    /catalogs = checkCatalogsOf\(bus\)/,
    /busCheckCatalog\(catalogs\)/,
  ],
}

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

describe('the quality readers take the bus as a port', () => {
  it('the reader sees a type-only import, a re-export and a value import of a bus-owned file', () => {
    const sample = [
      `import type { BusEvent } from '../core/db.js'`,
      `export { openDatabase } from '../core/sqlite.js'`,
      `import {\n  busHistory,\n} from '../core/bus-history.js'`,
      `import { GATE_RUN } from '../core/events/events.js'`,
    ].join('\n')
    expect(busImportsOf('scripts/ci/sample.ts', sample, busOwnedPaths())).toEqual(['scripts/core/bus-history.ts', 'scripts/core/db.ts', 'scripts/core/sqlite.ts'])
  })

  it('the quality readers import no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(CUT_FILES.map(file => ({ file, busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(CUT_FILES.map(file => ({ file, busCore: [] })))
  })

  it.each(Object.keys(BINDINGS))('%s binds the port where it starts', (file) => {
    const source = textOf(file)
    expect(BINDINGS[file]!.filter(binding => !binding.test(source))).toEqual([])
  })
})
