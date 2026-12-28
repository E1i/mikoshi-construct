import type { Graph } from '../../ci/layers.js'
import type { GateWidth, SessionCard, SessionLists } from '../../ci/prepush.js'
import type { BoardFiles } from '../../cli/board-page.js'
import type { BoardPageRepository } from '../../cli/board-page/bus-port.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { gateSelection } from '../../ci/prepush.js'
import { budgetOf } from '../../ci/select.js'
import { boardProjection } from '../../cli/board-page.js'
import { BoardMemory } from '../../cli/board-page/board-memory.js'
import { CARD_ADMITTED, MACHINE_LIMIT_CHANGED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { MACHINE_LIMIT_FILE } from '../../core/quality/machine-sessions.js'
import { boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const THIS_TEST = 'scripts/tests/cli/board-memory.test.ts'
const BOARD_FOLDER = 'scripts/cli/board-page'
const BOARD_FILES = ['scripts/cli/board-page.ts', 'scripts/cli/board-warnings.ts']
const COLLECTIONS: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap'])
const WRITES: ReadonlySet<string> = new Set(['set', 'add', 'delete', 'clear'])
const TABLES: ReadonlySet<string> = new Set(['OsProcessTable', 'StoredProcessTable'])
const NOW = new Date('2026-12-27T12:00:00.000Z')
const TICK_MS = 10_000
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function nodesOf(root: ts.Node, into: (node: ts.Node) => boolean = () => true): ts.Node[] {
  const found: ts.Node[] = [root]
  if (into(root))
    ts.forEachChild(root, child => void found.push(...nodesOf(child, into)))
  return found
}

function madeName(node: ts.Node): string | null {
  if (!ts.isNewExpression(node))
    return null
  if (ts.isIdentifier(node.expression))
    return node.expression.text
  return ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : null
}

function chainOf(expression: ts.Expression): ts.Node[] {
  if (ts.isPropertyAccessExpression(expression))
    return [expression.name, ...chainOf(expression.expression)]
  return ts.isElementAccessExpression(expression) || ts.isNonNullExpression(expression) || ts.isParenthesizedExpression(expression) ? chainOf(expression.expression) : [expression]
}

function programOf(texts: ReadonlyMap<string, string>): ts.Program {
  const textAt = (file: string): string | undefined => texts.get(file.slice(1))
  const options: ts.CompilerOptions = { noLib: true, types: [], target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler }
  return ts.createProgram([...texts.keys()].map(file => `/${file}`), options, {
    fileExists: file => textAt(file) !== undefined,
    readFile: textAt,
    getSourceFile: (file, language) => {
      const text = textAt(file)
      return text === undefined ? undefined : ts.createSourceFile(file, text, language, true)
    },
    getDefaultLibFileName: () => '/lib.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => '/',
    getCanonicalFileName: file => file,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  })
}

function writtenDeclarations(sources: readonly ts.SourceFile[], checker: ts.TypeChecker): Set<ts.Node> {
  const declarationOf = (node: ts.Node): ts.Node[] => {
    const symbol = checker.getSymbolAtLocation(node)
    if (symbol === undefined)
      return []
    return ((symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol)).declarations ?? []
  }
  return new Set(sources.flatMap(source => nodesOf(source)).flatMap((node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || !WRITES.has(node.expression.name.text))
      return []
    return chainOf(node.expression.expression).flatMap(declarationOf)
  }))
}

function holdsACollection(declaration: ts.VariableDeclaration): boolean {
  return declaration.initializer !== undefined && nodesOf(declaration.initializer, node => !ts.isFunctionLike(node)).some(node => COLLECTIONS.has(madeName(node) ?? ''))
}

function stateIn(source: ts.SourceFile, written: ReadonlySet<ts.Node>): string[] {
  const at = (node: ts.Node): string => `${source.fileName.slice(1)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  const held = source.statements.filter(statement => ts.isVariableStatement(statement)).flatMap(({ declarationList }) => declarationList.declarations.flatMap((declaration) => {
    const name = declaration.name.getText()
    if ((declarationList.flags & ts.NodeFlags.Const) === 0)
      return [`${at(declaration)} let ${name}`]
    return written.has(declaration) && holdsACollection(declaration) ? [`${at(declaration)} written ${name}`] : []
  }))
  const tables = nodesOf(source).flatMap((node) => {
    const made = madeName(node)
    return made !== null && TABLES.has(made) ? [`${at(node)} new ${made}`] : []
  })
  return [...held, ...tables]
}

function boardStateIn(texts: ReadonlyMap<string, string>): string[] {
  const program = programOf(texts)
  const sources = [...texts.keys()].map(file => program.getSourceFile(`/${file}`)!)
  const written = writtenDeclarations(sources, program.getTypeChecker())
  return sources.flatMap(source => stateIn(source, written))
}

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function filesOfTheBoard(): string[] {
  const inFolder = readdirSync(path.join(REPO_ROOT, BOARD_FOLDER), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => path.posix.join(BOARD_FOLDER, file.split(path.sep).join('/')))
  return [...BOARD_FILES, ...inFolder.sort()]
}

function admit(db: DatabaseSync, card: number, at: Date): void {
  const key = `${CARD_ADMITTED}:${card}`
  const text = `card: #${card} task-${card} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts: at.toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: key, payload: {}, legacy: false })
  const { id } = db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(key) as { id: number }
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(card, id, text, 'a'.repeat(40), 'lane-1', 'shift', null, '[]')
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, NULL, NULL, ?)').run(card, id)
}

function changeLimit(db: DatabaseSync, became: number, at: Date): number {
  const key = `${MACHINE_LIMIT_CHANGED}:${became}`
  appendEvent(db, { ts: at.toISOString(), type: MACHINE_LIMIT_CHANGED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: key, payload: { who: 'owner', key: 'sessions', was: became - 1, became }, legacy: false })
  return (db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(key) as { id: number }).id
}

interface BoardReads { board: BoardPageRepository, limitsFrom: (number | undefined)[], overheadsMade: () => number, ledgerSince: (number | undefined)[] }

function countingReads(board: BoardPageRepository): BoardReads {
  const limitsFrom: (number | undefined)[] = []
  const ledgerSince: (number | undefined)[] = []
  let made = 0
  const counted: BoardPageRepository = {
    ...board,
    slices: (where, type, fields, take) => {
      if (type === MACHINE_LIMIT_CHANGED)
        limitsFrom.push(where.from)
      return board.slices(where, type, fields, take)
    },
    overhead: () => {
      made += 1
      const reads = board.overhead()
      return { ...reads, events: (query) => {
        ledgerSince.push(query.since)
        return reads.events(query)
      } }
    },
  }
  return { board: counted, limitsFrom, overheadsMade: () => made, ledgerSince }
}

describe('the board is given its memory', () => {
  it('no file of the board keeps state at the level of a module or makes a process table', () => {
    const files = filesOfTheBoard()
    expect(files).toEqual(expect.arrayContaining([...BOARD_FILES, `${BOARD_FOLDER}/board-memory.ts`, `${BOARD_FOLDER}/config-tree.ts`]))
    expect(boardStateIn(new Map(files.map(file => [file, textOf(file)])))).toEqual([])
  })

  it('a planted let, a planted map that is written to and a table made in place are each found, and a constant table is not', () => {
    const planted = [
      `const NAMES = new Map([['a', 1]])`,
      `export const SEEN: ReadonlySet<string> = new Set(Object.keys({ a: 1 }))`,
      `let last = 0`,
      `const readers = new Map<string, number>()`,
      `const kept = new WeakMap<object, number>()`,
      `export const marks = { shown: new Set<string>() }`,
      `export function read(dir: string): number {`,
      `  let count = NAMES.get(dir) ?? last`,
      `  const local = new Map<string, number>()`,
      `  local.set(dir, count += 1)`,
      `  readers.set(dir, count)`,
      `  kept.delete(marks)`,
      `  marks.shown.add(dir)`,
      `  return new StoredProcessTable(source).snapshot() ?? new ports.OsProcessTable()`,
      `}`,
    ].join('\n')
    expect(boardStateIn(new Map([['planted.ts', planted]]))).toEqual([
      'planted.ts:3 let last',
      'planted.ts:4 written readers',
      'planted.ts:5 written kept',
      'planted.ts:6 written marks',
      'planted.ts:14 new StoredProcessTable',
      'planted.ts:14 new OsProcessTable',
    ])
    const acrossFiles = new Map([
      ['held.ts', [
        `export const SEEN = new Map<string, number>()`,
        `export const RENAMED = new Set<string>()`,
        `export const SPACED = new WeakMap<object, number>()`,
        `export const PASSED_ON = new Set<string>()`,
        `export const CONSTANT = new Map([['a', 1]])`,
      ].join('\n')],
      ['barrel.ts', `export { PASSED_ON as KEPT } from './held.js'`],
      ['folder/writer.ts', [
        `import * as held from '../held.js'`,
        `import { RENAMED as names, SEEN } from '../held.js'`,
        `import { KEPT } from '../barrel.js'`,
        `export function write(key: string): void {`,
        `  const CONSTANT = new Map<string, number>()`,
        `  CONSTANT.set(key, held.CONSTANT.size)`,
        `  SEEN.set(key, 1)`,
        `  names.add(key)`,
        `  held.SPACED.delete({})`,
        `  KEPT.clear()`,
        `}`,
      ].join('\n')],
    ])
    expect(boardStateIn(acrossFiles)).toEqual([
      'held.ts:1 written SEEN',
      'held.ts:2 written RENAMED',
      'held.ts:3 written SPACED',
      'held.ts:4 written PASSED_ON',
    ])
  })

  it('a second tick of one projection reads only the changes after the first', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'board-memory-'))
    roots.push(root)
    writeFileSync(path.join(root, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3 }))
    const busPath = path.join(root, 'bus.db')
    const texts = new Map<string, string>()
    const files: BoardFiles = {
      write: (file, text) => void texts.set(file, text),
      rename: (from, to) => {
        texts.set(to, texts.get(from)!)
        texts.delete(from)
      },
      remove: file => void texts.delete(file),
      list: () => [],
    }
    const db = openBus(busPath)
    try {
      const reads = countingReads(boardOnTheFake(db))
      const memory = new BoardMemory({ snapshot: () => ({ readable: false, reason: 'no table in this test' }) }, root)
      const projection = boardProjection(reads.board, memory, busPath, TICK_MS, files, path.join(root, 'handoff.md'))
      const shown = (): string => [...texts.values()].join('\n')
      const firstChange = changeLimit(db, 3, NOW)
      admit(db, 4100, NOW)
      projection.project(NOW)
      expect(shown()).toContain('sessions 2 → 3')
      expect(reads.ledgerSince.filter(since => since !== undefined)).toEqual([0])
      const readOnTheFirstTick = reads.ledgerSince.length

      const later = new Date(NOW.getTime() + TICK_MS)
      changeLimit(db, 4, later)
      admit(db, 4101, later)
      projection.project(later)
      expect(shown()).toMatch(/sessions 3 → 4.*sessions 2 → 3/)
      expect(reads.limitsFrom).toEqual([1, firstChange + 1])
      expect(reads.overheadsMade()).toBe(1)
      expect(reads.ledgerSince.slice(readOnTheFirstTick).filter(since => since !== undefined)).toEqual([firstChange + 1])
    }
    finally {
      db.close()
    }
  })

  it('the gate holds this test as a seal', () => {
    const graph: Graph = new Map([[THIS_TEST, []], ['src/version.ts', []]])
    const map: LayerMap = { files: {}, folders: {} }
    const card: SessionCard = { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [], size: 'XS' }
    const listsAt = (seconds: number): SessionLists => ({ failing: [], slow: [THIS_TEST], weights: () => ({ [THIS_TEST]: seconds }) })
    const gateAt = (seconds: number, width: GateWidth): ReturnType<typeof gateSelection> => gateSelection(['src/version.ts'], graph, card, textOf, map, listsAt(seconds), NO_BASE, width)
    const widths: readonly GateWidth[] = ['narrow', 'tier', 'closure']
    expect(SEAL_TESTS).not.toContain(THIS_TEST)
    expect([...repositoryTests(graph, textOf).keys()]).toEqual([THIS_TEST])
    for (const width of widths)
      expect(gateAt(budgetOf(card.size), width).run.tests, width).toContain(THIS_TEST)
    for (const width of ['narrow', 'tier'] as const)
      expect(gateAt(budgetOf(card.size) + 1, width).skipped?.budget?.trimmed, width).toEqual([THIS_TEST])
  })
})
