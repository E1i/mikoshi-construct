import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const PROGRAM = 'src/program.ts'
const BOARD_ROOT = 'scripts/cli/board-root.ts'
const BOARD_PAGE = 'scripts/cli/board-page.ts'
const BUS_DB = 'scripts/core/db.ts'
const PACKAGE = 'package.json'
const CUT_FILES = [
  'scripts/cli/board-page.ts',
  'scripts/cli/board-page/bus-panel.ts',
  'scripts/cli/board-page/sections.ts',
  'scripts/cli/board-page/bench.ts',
  'scripts/cli/board-page/timer.ts',
  'scripts/cli/board-warnings.ts',
  'src/commands/board/index.ts',
  'src/commands/board/drain.ts',
  'src/commands/board/heal.ts',
  'src/commands/board/bus-panel.ts',
  'src/commands/board/goal.ts',
  'src/commands/board/bus.ts',
  'src/commands/board/screens.ts',
  'src/commands/board/view.ts',
  'src/commands/board/table.ts',
]
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const BOARD_BUS_BOUND_AT_THE_ROOT = /export const BOARD_BUS = boardBusOf\(BOARD_BUS_CORE\)/
const PAGE_BUS_BOUND_AT_THE_ROOT = /export const BOARD_PAGE_BUS: BoardPageBus = \{\s*board: BOARD_BUS,/
const ROOT_IS_THE_ENTRY = /if \(process\.argv\[1\] !== undefined && realpathSync\(process\.argv\[1\]\) === import\.meta\.filename\)\s*process\.exitCode = runBoardCli\(\)/
const BOARD_SCRIPT = /"board": "[^"]*scripts\/cli\/board-root\.ts"/
const TIMER_PERIOD = /export const BOARD_TIMER_PERIOD_MS = ([\d_]+)/
const PAGE_PERIOD = /export const BOARD_PERIOD_MS = ([\d_]+)/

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

function periodIn(file: string, pattern: RegExp): number {
  return Number((pattern.exec(textOf(file))?.[1] ?? 'NaN').replaceAll('_', ''))
}

describe('the board reads the bus through a port its roots bind', () => {
  it('the reader sees a type-only import, a re-export and a value import of a bus-owned file', () => {
    const sample = [
      `import type { BusCardReads } from '../../core/bus-readings.js'`,
      `export { openBus } from '../../core/db.js'`,
      `import {\n  BusRead,\n} from '../../ports/bus-read.js'`,
      `import { CARD_HELD } from '../../core/events.js'`,
    ].join('\n')
    expect(busImportsOf('scripts/cli/board-page/sample.ts', sample, busOwnedPaths())).toEqual(['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/ports/bus-read.ts'])
  })

  it('the bus section of the module ownership names the files the board used to import', () => {
    expect(busOwnedPaths()).toEqual(expect.arrayContaining(['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/sqlite.ts', 'scripts/ports/bus-read.ts', 'scripts/core/bus-adapter.ts', 'scripts/core/events-query.ts', 'scripts/core/every.ts', 'scripts/core/bus-version.ts']))
  })

  it('the board imports no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(CUT_FILES.map(file => ({ file, busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(CUT_FILES.map(file => ({ file, busCore: [] })))
  })

  it('the program binds the board bus port at its root', () => {
    expect(BOARD_BUS_BOUND_AT_THE_ROOT.test(textOf(PROGRAM))).toBe(true)
  })

  it('the board root binds the page bus port and is the entry of pnpm board', () => {
    const root = textOf(BOARD_ROOT)
    expect(PAGE_BUS_BOUND_AT_THE_ROOT.test(root)).toBe(true)
    expect(ROOT_IS_THE_ENTRY.test(root)).toBe(true)
    expect(BOARD_SCRIPT.test(textOf(PACKAGE))).toBe(true)
  })

  it('the board timer period the page starts with is the one the bus watches the beat by', () => {
    expect(periodIn(BOARD_PAGE, PAGE_PERIOD)).toBe(periodIn(BUS_DB, TIMER_PERIOD))
    expect(periodIn(BOARD_PAGE, PAGE_PERIOD)).toBeGreaterThan(0)
  })
})
