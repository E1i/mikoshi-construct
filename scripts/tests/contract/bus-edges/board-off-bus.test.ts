import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const PROGRAM = 'src/program.ts'
const BOARD_ROOT = 'scripts/cli/board-root.ts'
const BOARD_PORT = 'scripts/cli/board-page/board-bus.ts'
const BOARD_PAGE = 'scripts/cli/board-page.ts'
const BUS_RUN = 'scripts/supervisor/run.ts'
const BINDING = 'src/commands/board/bus-binding.ts'
const PACKAGE = 'package.json'
const CUT_FILES = [
  'scripts/cli/board-page.ts',
  'scripts/cli/board-page/board-memory.ts',
  'scripts/cli/board-page/bus-panel.ts',
  'scripts/cli/board-page/sections.ts',
  'scripts/cli/board-page/bench.ts',
  'scripts/cli/board-page/timer.ts',
  'scripts/cli/board-warnings.ts',
  'src/commands/board/index.ts',
  'src/commands/board/drain.ts',
  'src/commands/board/heal.ts',
  'src/commands/board/filler.ts',
  'src/commands/board/bus-panel.ts',
  'src/commands/board/goal.ts',
  'src/commands/board/bus.ts',
  'src/commands/board/bus-sessions.ts',
  'src/commands/board/bus-lanes.ts',
  'src/commands/board/screens.ts',
  'src/commands/board/view.ts',
  'src/commands/board/table.ts',
]
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const SOURCE = 'src'
const TYPESCRIPT = /\.ts$/
const BUS_READINGS = 'scripts/core/bus-readings.ts'
const EXPORTED_NAME = /^export\s+(?:declare\s+)?(?:const|let|function|class|interface|type|enum)\s+(\w+)|^export\s*\{([^}]*)\}/gm
const ROOT_BINDS_THE_BOARD_BUS = /export const BOARD_BUS = boardBusBindingOf\(busReadings\)/
const ROOT_TAKES_THE_READINGS = /import \* as busReadings from '[./]*(?:scripts\/)?core\/bus-readings\.js'/
const ROOT_TAKES_THE_BINDING = /import \{ boardBusBindingOf \} from '[./]*(?:src\/)?commands\/board\/bus-binding\.js'/
const PAGE_BUS_BOUND_AT_THE_PORT = /export const BOARD_PAGE_BUS: BoardPageBus = \{\s*board: BOARD_BUS,/
const ROOT_TAKES_THE_PAGE_BUS = /import \{ BOARD_PAGE_BUS, boardOf \} from '\.\/board-page\/board-bus\.js'/
const BINDS_THE_CORE = /boardBusOf\(|readLastReduced\(|function lastReducedAsLine/
const BOARD_ROOTS = [PROGRAM, BOARD_ROOT, BOARD_PORT, BINDING]
const BINDERS = [PROGRAM, BOARD_PORT]
const ROOT_IS_THE_ENTRY = /if \(process\.argv\[1\] !== undefined && realpathSync\(process\.argv\[1\]\) === import\.meta\.filename\)\s*process\.exitCode = runBoardCli\(\)/
const BOARD_SCRIPT = /"board": "[^"]*scripts\/cli\/board-root\.ts"/
const PAGE_PERIOD = /BOARD_PERIOD_MS|BOARD_TIMER_PERIOD_MS|\b10_000\b/
const TIMER_TAKES_THE_PERIOD = /export function startBoardTimer\(busPath: string, periodMs: number,/
const BUS_PASSES_THE_PORT_PERIOD = /startBoardThread = \(db: BusConnection, busPath: string, periodMs: number = RUN_BUS\.boardPeriodMs/
const BUS_PORT_PERIOD = /boardPeriodMs: WINDOW_SESSION_BUS\.BOARD_TIMER_PERIOD_MS,/
const WINDOW_SESSION_BUS_PERIOD = /export const WINDOW_SESSION_BUS = \{[^\n]*\bBOARD_TIMER_PERIOD_MS\b/
const COMPOSITION = 'scripts/supervisor/composition.ts'
const PORT_PERIOD = /periodMs: BOARD_TIMER_PERIOD_MS,/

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

function sourceFiles(): string[] {
  return readdirSync(path.join(ROOT, SOURCE), { recursive: true, encoding: 'utf8' })
    .filter(file => TYPESCRIPT.test(file))
    .map(file => path.posix.join(SOURCE, file.split(path.sep).join('/')))
    .sort()
}

function exportedNames(source: string): string[] {
  return [...source.matchAll(EXPORTED_NAME)]
    .flatMap(match => match[1] === undefined ? match[2]!.split(',').map(name => name.trim()).filter(Boolean) : [match[1]])
    .sort()
}

describe('the board reads the bus through a port its roots bind', () => {
  it('the reader sees a type-only import, a re-export and a value import of a bus-owned file', () => {
    const sample = [
      `import type { BusCardReads } from '../../core/bus-readings.js'`,
      `export { openBus } from '../../core/db.js'`,
      `import {\n  BusRead,\n} from '../../core/bus-read/index.js'`,
      `import { CARD_HELD } from '../../core/events/events.js'`,
    ].join('\n')
    expect(busImportsOf('scripts/cli/board-page/sample.ts', sample, busOwnedPaths())).toEqual(['scripts/core/bus-read/index.ts', 'scripts/core/bus-readings.ts', 'scripts/core/db.ts'])
  })

  it('the bus section of the module ownership names the files the board used to import', () => {
    expect(busOwnedPaths()).toEqual(expect.arrayContaining(['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/sqlite.ts', 'scripts/core/bus-read/index.ts', 'scripts/core/bus-adapter.ts', 'scripts/core/events-query.ts', 'scripts/core/every.ts', 'scripts/core/bus-version.ts']))
  })

  it('the board imports no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(CUT_FILES.map(file => ({ file, busCore: busImportsOf(file, textOf(file), owned) })))
      .toEqual(CUT_FILES.map(file => ({ file, busCore: [] })))
  })

  it('the binding takes the bus readings as a port and exports only boardBusBindingOf; the program and the board port each bind BOARD_BUS with the real readings', () => {
    expect(BOARD_ROOTS.filter(file => BINDS_THE_CORE.test(textOf(file)))).toEqual([BINDING])
    expect(busImportsOf(BINDING, textOf(BINDING), busOwnedPaths())).toEqual([])
    expect(exportedNames(textOf(BINDING))).toEqual(['boardBusBindingOf'])
    expect(BINDERS.map(file => ({ file, binds: [ROOT_BINDS_THE_BOARD_BUS, ROOT_TAKES_THE_READINGS, ROOT_TAKES_THE_BINDING].every(rule => rule.test(textOf(file))) })))
      .toEqual(BINDERS.map(file => ({ file, binds: true })))
  })

  it('the program is the only file under src that imports a bus-owned file, and it reaches only the bus readings the binding reached before', () => {
    const owned = busOwnedPaths()
    const importers = sourceFiles().flatMap(file => busImportsOf(file, textOf(file), owned).length === 0 ? [] : [file])
    expect(importers).toEqual([PROGRAM])
    expect(busImportsOf(PROGRAM, textOf(PROGRAM), owned)).toEqual([BUS_READINGS])
  })

  it('the board port binds the page bus; the board root takes it from there and is the entry of pnpm board', () => {
    const root = textOf(BOARD_ROOT)
    expect(PAGE_BUS_BOUND_AT_THE_PORT.test(textOf(BOARD_PORT))).toBe(true)
    expect(ROOT_TAKES_THE_PAGE_BUS.test(root)).toBe(true)
    expect(ROOT_IS_THE_ENTRY.test(root)).toBe(true)
    expect(BOARD_SCRIPT.test(textOf(PACKAGE))).toBe(true)
  })

  it('the page restates no board timer period: it comes through the page port the bus starts the timer with', () => {
    const page = textOf(BOARD_PAGE)
    expect(PAGE_PERIOD.test(page)).toBe(false)
    expect(TIMER_TAKES_THE_PERIOD.test(page)).toBe(true)
    expect(PORT_PERIOD.test(textOf(BOARD_PORT))).toBe(true)
    expect(BUS_PASSES_THE_PORT_PERIOD.test(textOf(BUS_RUN))).toBe(true)
    expect(BUS_PORT_PERIOD.test(textOf(BUS_RUN))).toBe(true)
    expect(WINDOW_SESSION_BUS_PERIOD.test(textOf(COMPOSITION))).toBe(true)
  })
})
