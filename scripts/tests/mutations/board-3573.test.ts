/* eslint-disable test/prefer-lowercase-title -- card #3573 asks each title to be the id of its mutation */
import type { BoardPage } from '../../cli/board-page.js'
import type { BoardMutations } from '../../cli/board-page/bus-port.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { blindSpotParts, blindSpotRows, blindSpotsSlot } from '../../cli/board-page/blind-spots.js'
import { sectionHash } from '../../cli/board-page/sections.js'
import { DECISION_RECORDED } from '../../core/events/events.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BENCH = pathToFileURL(path.join(REPO_ROOT, 'scripts/cli/board-page/bench.ts')).href
const BOARD_BUS = pathToFileURL(path.join(REPO_ROOT, 'scripts/cli/board-page/board-bus.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const AT = '2026-12-30T10:00:00.000Z'
const EARLY_PACK = 900
const LATE_PACK = 1200
const RUNS = 3
const FRESH_DECISIONS = { stale: null, rows: [], at: 0 }
const STALE_DECISIONS = { stale: `decisions is stale: reduced through event 0, behind ${DECISION_RECORDED} 1` }
const roots: string[] = []

afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })))

function newBusPath(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-3573-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

function printedByAProcessOfItsOwn(script: string): unknown {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', script], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  return status === 0 ? JSON.parse(stdout) : `${stdout}${stderr}`
}

function regressionsAtTheAllowedGrowth(): unknown {
  return printedByAProcessOfItsOwn(`
    const { ALLOWED_GROWTH, regressions } = await import(${JSON.stringify(BENCH)})
    const runOf = p95 => ({ full: { p50: 1, p95, runs: 1 }, cards: { p50: 1, p95, runs: 1 } })
    console.log(JSON.stringify(regressions(runOf(100 * (1 + ALLOWED_GROWTH)), runOf(100))))
  `)
}

function touchesOfTheBench(): unknown {
  const source = newBusPath()
  const db = new DatabaseSync(source)
  db.exec('PRAGMA user_version = 1')
  db.close()
  return printedByAProcessOfItsOwn(`
    const { measureBoard } = await import(${JSON.stringify(BENCH)})
    const { BENCH_BUS } = await import(${JSON.stringify(BOARD_BUS)})
    let touches = 0
    const open = (busPath) => {
      const bus = BENCH_BUS.open(busPath)
      return { ...bus, touch: (event) => { touches += 1; bus.touch(event) } }
    }
    measureBoard(${JSON.stringify(source)}, ${RUNS}, { open })
    console.log(JSON.stringify(touches))
  `)
}

function decisionsOfTheBoard({ unreduced }: { unreduced: boolean }): unknown {
  const busPath = JSON.stringify(newBusPath())
  const event = { ts: AT, type: DECISION_RECORDED, actor: 'policy', card: 1, dedupeKey: `${DECISION_RECORDED}:1`, payload: {} }
  return printedByAProcessOfItsOwn(`
    const { BENCH_BUS, BOARD_PAGE_BUS } = await import(${JSON.stringify(BOARD_BUS)})
    const bus = BENCH_BUS.open(${busPath})
    if (${unreduced})
      bus.touch(${JSON.stringify(event)})
    const db = BOARD_PAGE_BUS.openReadOnly(${busPath})
    console.log(JSON.stringify(BOARD_PAGE_BUS.views(db).decisions()))
    db.close()
    bus.close()
  `)
}

function recordOf(changes: Partial<MutationRecord> = {}): MutationRecord {
  return { contract: 2, file: 'src/api/a.ts', line: 3, operator: 'code:===', source: 'left === right', replacement: 'left !== right', card: 7, pr: 70, release: null, module: 'api', state: 'open', reason: null, ...changes }
}

function mutationsOf(open: MutationRecord[], closed: ReturnType<BoardMutations['closedCounts']> = []): BoardMutations {
  return { openRecords: () => open, uncheckedRecords: () => [], closedCounts: () => closed }
}

function pageOf(mutations: BoardMutations | undefined, packs: ReadonlyMap<number, MutationRecord> = new Map()): BoardPage {
  return {
    facts: { cards: [...packs.keys()].map(id => ({ id, stage: 'planned', closed: false })) },
    details: new Map([...packs].map(([id, record]) => [id, { contract: { prose: `M${mutationIdOf(record)} | x` } }])),
    modules: [],
    mutations,
  } as unknown as BoardPage
}

function contoursInOrder(modules: readonly string[]): string[] {
  const mutations = mutationsOf(modules.map(module => recordOf({ module })))
  return blindSpotRows(mutations, pageOf(mutations)).map(({ contour }) => contour)
}

function packCellOfALatePackMetFirst(): string | undefined {
  const [first, second] = [recordOf({ source: 'first' }), recordOf({ source: 'second' })]
  const page = pageOf(mutationsOf([first, second]), new Map([[LATE_PACK, first], [EARLY_PACK, second]]))
  return /data-col="pack" data-value="([^"]*)"/.exec(blindSpotsSlot(page))?.[1]
}

it('M9beaba83a6f1e6fb71d4953b33641a26506e1461b8d9405462d28609836775e2', { timeout: TEST_LIMIT_MS }, () => {
  expect(regressionsAtTheAllowedGrowth()).toEqual([])
})

it('M961ee57f091f3cb8077fbcec6e6a80a7b28b434c66afe9e332ad16a01cfd5a4a', { timeout: TEST_LIMIT_MS }, () => {
  expect(touchesOfTheBench()).toBe(RUNS)
})

it('Ma8db86caf4623eece6c9b5ff3c7ac363ec0cc0f18e20c24c7b5c2a63635c5dc4', () => {
  const record = recordOf()
  const mutations = mutationsOf([record])
  const [row] = blindSpotRows(mutations, pageOf(mutations, new Map([[EARLY_PACK, record]])))
  expect(row?.open).toEqual([{ record, pack: EARLY_PACK }])
})

it('Mcfdfeb503b3e5ca2acca60c27da063c4af357bc26cfe1dccec5d58bbd377d53b', () => {
  let cardReads = 0
  const mutations = mutationsOf([], [{ module: 'api', file: 'src/api/a.ts', closed: 2 }])
  const page = pageOf(mutations)
  Object.defineProperty(page.facts, 'cards', {
    get: () => {
      cardReads += 1
      return []
    },
  })
  expect(blindSpotRows(mutations, page)).toEqual([{ contour: 'api', open: [], unchecked: [], closed: 2 }])
  expect(cardReads).toBe(0)
})

it('Mf2756d88701aeb5cf72e5242ca5042d5dbea297cdc0f21858af7491a06649307', () => {
  expect([['api', 'web'], ['web', 'api']].map(contoursInOrder)).toEqual([['api', 'web'], ['api', 'web']])
})

it('Mcc7e597ae28254bc28e2ee454156d520e7969d42cf37a4184f3637d24bc8d1a8', () => {
  expect(blindSpotParts(pageOf(undefined))).toEqual([])
})

it('M3d4f090948d20e9057dd5faf2151868234080516420bf9808bfec5d2de47d4d0', () => {
  expect(packCellOfALatePackMetFirst()).toBe(`#${EARLY_PACK}, #${LATE_PACK}`)
})

it('Mfffbf15d49b380bbe2954623185bec3ca3c6d5fff7f1b523e36cc616be4de80f', () => {
  expect(packCellOfALatePackMetFirst()).toBe(`#${EARLY_PACK}, #${LATE_PACK}`)
})

it('M65feb0ec6d69e317df90714108227bd2fe3c0537e9386a50a98a62c068ea1fee', () => {
  const mutations = mutationsOf([recordOf()], [{ module: 'web', file: 'src/web/a.ts', closed: 1 }])
  expect(blindSpotParts(pageOf(mutations)).map(([name]) => name)).toEqual([sectionHash('api')])
})

it('M102adb241fd597461beb98ff10cae3b106d199402aa1c67a8ae321bb77282265', { timeout: TEST_LIMIT_MS }, () => {
  expect(decisionsOfTheBoard({ unreduced: false })).toEqual(FRESH_DECISIONS)
})

it('M4e0593d86f6e3be6ace26aae22cb197688766e0bb82b3cb94701c2d7fa41cb02', { timeout: TEST_LIMIT_MS }, () => {
  expect(decisionsOfTheBoard({ unreduced: true })).toEqual(STALE_DECISIONS)
})

it('M585d8744cfaf7bfa333ac50e079db2efbb155b1fc2847ea06102aa393755737d', { timeout: TEST_LIMIT_MS }, () => {
  expect(decisionsOfTheBoard({ unreduced: true })).toEqual(STALE_DECISIONS)
})
