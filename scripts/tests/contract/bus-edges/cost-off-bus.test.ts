import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const PROGRAM = 'src/program.ts'
const CUT_FILES = [
  'src/commands/cost/bus.ts',
  'src/commands/cost/ledger.ts',
  'src/commands/liveness.ts',
  'src/commands/doctor/factory.ts',
]
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const SQL_IN_LIVENESS = /sqlite_master|SELECT\s/i
const COST_BUS_BOUND_AT_THE_ROOT = /costReport\(path\.resolve\(args\.dir\), \{ bus: BOARD_BUS \}\)/
const LIVENESS_BUS_BOUND_AT_THE_ROOT = /factoryChecklist\(path\.resolve\(args\.dir\), LIVENESS_BUS\)/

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

describe('cost and liveness import no bus-owned file', () => {
  it('the reader sees a type-only import, a re-export and a value import of a bus-owned file', () => {
    const sample = [
      `import type { ReadOnlyBus } from '../../../scripts/core/bus-readings.js'`,
      `export { openBus } from '../../../scripts/core/db.js'`,
      `import {\n  latestOfEachType,\n} from '../../scripts/core/bus-readings.js'`,
      `import { CARD_CLOSED } from '../../../scripts/core/events.js'`,
    ].join('\n')
    const owned = busOwnedPaths()
    expect(busImportsOf('src/commands/cost/sample.ts', sample, owned)).toEqual(['scripts/core/bus-readings.ts', 'scripts/core/db.ts'])
  })

  it('the bus section of the module ownership names the bus readings', () => {
    expect(busOwnedPaths()).toContain('scripts/core/bus-readings.ts')
  })

  it('the cost, ledger, liveness and doctor factory files import nothing the bus owns', () => {
    const owned = busOwnedPaths()
    expect(CUT_FILES.map(file => ({ file, busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(CUT_FILES.map(file => ({ file, busCore: [] })))
  })

  it('liveness holds no SQL of its own', () => {
    expect(SQL_IN_LIVENESS.test(textOf('src/commands/liveness.ts'))).toBe(false)
  })

  it('the program binds the cost and liveness bus ports at its root', () => {
    const program = textOf(PROGRAM)
    expect(COST_BUS_BOUND_AT_THE_ROOT.test(program)).toBe(true)
    expect(LIVENESS_BUS_BOUND_AT_THE_ROOT.test(program)).toBe(true)
  })
})
