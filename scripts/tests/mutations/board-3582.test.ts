/* eslint-disable test/prefer-lowercase-title -- card #3582 asks each title to be the id of its mutation */
import type { BoardBus, BoardEvents, BusCard, EventRow } from '../../../src/commands/board/bus.js'
import type { BusDb, EventsQuery } from '../../../src/commands/board/index.js'
import type { BoardMemory } from '../../cli/board-page/board-memory.js'
import type { BoardPageFile } from '../../cli/board-page/bus-port.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { cardsOf, LEASED, numbers, sessionMoves, sliceParentOf, STAGE_OF_QUEUE } from '../../../src/commands/board/bus-lanes.js'
import { SLOT_WAIT } from '../../../src/ui/limit-lore.js'
import { BOARD_TIMER_BUS_PATH, BOARD_TIMER_PERIOD } from '../../cli/board-page/constants.js'
import { stalePassCountOf } from '../../cli/board-warnings.js'
import { CARD_STARTED, CARD_STOPPED, CARD_WAITING, SLICE_PARENTS_BACKFILLED } from '../../core/events/events.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BOARD_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/cli/board-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const AT = '2026-12-30T10:00:00.000Z'
const CARD = 7
const PARENT = { card: 5, part: 1, of: 2 }
const NO_BUS_FILE = 'unable to open database file'
const LINES_BEFORE_THE_STOP = 2
const DB = {} as BusDb
const MEMORY = {} as BoardMemory

interface Backfill {
  type: string
  payload: string
}

interface BoardOfOneCard {
  state: string
  leasedIn?: string
  events?: EventRow[]
  backfills?: Backfill[]
}

afterEach(() => {
  vi.doUnmock('node:worker_threads')
  vi.doUnmock('../../cli/board-page.js')
  vi.resetModules()
})

function rowOf(id: number, type: string, changes: Partial<EventRow> = {}): EventRow {
  return { id, ts: AT, type, card_id: CARD, pr: null, dedupe_key: null, legacy: 0, payload: '{}', ...changes }
}

function eventsOf(rows: readonly EventRow[]): BoardEvents {
  return { of: type => rows.filter(row => row.type === type) }
}

function movesAmong(...rows: EventRow[]): number[] {
  return sessionMoves(eventsOf(rows)).map(row => row.id)
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  }
  catch {
    return false
  }
}

function backfillOf(payload: string): Backfill {
  return { type: SLICE_PARENTS_BACKFILLED, payload }
}

function boardOfOneCard({ state, leasedIn, events = [], backfills = [] }: BoardOfOneCard): { card: BusCard, backfillsRead: number } {
  let backfillsRead = 0
  const bus = {
    cardsWithTheirLines: () => [{ id: CARD, state, pr: null, line: null, body: true, event_id: 1 }],
    events: (_db: BusDb, { types, valid, limit }: EventsQuery) => {
      const found = backfills.filter(({ type, payload }) => types?.includes(type) === true && (valid !== true || isJson(payload))).slice(0, limit)
      backfillsRead += found.length
      return found
    },
    lastObjectFieldPerCard: () => new Map(),
    tasksInStates: (_db: BusDb, states: readonly string[]) => leasedIn !== undefined && states.includes(LEASED) ? [{ card_id: CARD, queue: leasedIn }] : [],
    currentLane: () => null,
  } as unknown as BoardBus
  const [card] = cardsOf(bus, DB, eventsOf(events), new Set([CARD]))
  return { card: card!, backfillsRead }
}

function queueStagesReadWithNoQueue(): number {
  let reads = 0
  Object.defineProperty(STAGE_OF_QUEUE, 'undefined', {
    configurable: true,
    get: () => {
      reads += 1
      return undefined
    },
  })
  try {
    expect(boardOfOneCard({ state: 'in_review' }).card.stage).toBe('review')
    return reads
  }
  finally {
    Reflect.deleteProperty(STAGE_OF_QUEUE, 'undefined')
  }
}

function endOfTheBoardThread(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-3582-'))
  try {
    const workerData = { [BOARD_TIMER_BUS_PATH]: path.join(root, 'absent', 'bus.db'), [BOARD_TIMER_PERIOD]: 1 }
    const script = `
      const { Worker } = await import('node:worker_threads')
      const worker = new Worker(new URL(${JSON.stringify(BOARD_ROOT)}), { execArgv: ['--import', 'tsx'], workerData: ${JSON.stringify(workerData)} })
      worker.on('error', error => console.log(error.message))
      worker.on('exit', code => console.log('exit ' + code))
    `
    const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', script], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
    return `${stdout}${stderr}`.trim()
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

it('Ma50a2288e6a93f42832a922591b649960c75b3ef5523b9e967af8e0da3bd928b', async () => {
  const projected = vi.fn()
  const closed = vi.fn()
  vi.doMock('../../cli/board-page.js', () => ({ readOnlyBoardProjection: () => ({ projection: { project: projected }, close: closed }) }))
  vi.resetModules()
  const { runBoardTimer } = await import('../../cli/board-page/timer.js')
  const lines: string[] = []
  const stopped = runBoardTimer({} as BoardPageFile, MEMORY, 'bus.db', 1, undefined, (line) => {
    lines.push(line)
    if (lines.length === LINES_BEFORE_THE_STOP)
      throw new Error('stopped by the test')
  })
  await expect(stopped).rejects.toThrow('stopped by the test')
  expect([projected.mock.calls.length, closed.mock.calls.length]).toEqual([LINES_BEFORE_THE_STOP, 1])
})

it('Mea247ea7d8ad7da9cca6edc529da47df21adefa6ea652c6babc2023faa077ddc', async () => {
  const workerData = { [BOARD_TIMER_BUS_PATH]: '/bus/of/the/thread.db', [BOARD_TIMER_PERIOD]: 1 }
  vi.doMock('node:worker_threads', async importOriginal => ({ ...await importOriginal<object>(), isMainThread: false, workerData }))
  vi.resetModules()
  const { runBoardTimerOfThisThread } = await import('../../cli/board-page/timer.js')
  const bus = {
    open: (busPath: string) => {
      throw new Error(`opened ${busPath}`)
    },
  } as unknown as BoardPageFile
  await expect(runBoardTimerOfThisThread(bus, MEMORY)).rejects.toThrow('opened /bus/of/the/thread.db')
})

it('Md45178fd74bf67daa4ea0add6c56670b228e3f7a71f3d2428fa432b9e1946266', { timeout: TEST_LIMIT_MS }, () => {
  expect(endOfTheBoardThread()).toBe(`${NO_BUS_FILE}\nexit 1`)
})

it('M80c4dd48ecd6f51f5b1485fcdc763cc188156494c8d68394f6322108caf2c27e', () => {
  const unread = (): never => {
    throw new Error('no such table: prs')
  }
  expect(stalePassCountOf({ openPasses: unread, events: unread })).toBe(0)
})

it('M2e9dfbed4c438f2ae8b3012c973a43c7b72ede9734f47563b9cb80a576d8250f', () => {
  expect([numbers([1, 2]), numbers([1, 'two'])]).toEqual([[1, 2], null])
})

it('Mafdf8d354252e296c6de3083caf32f324c007d55d5352595d6e1f4319fc612c9', () => {
  expect(numbers('12')).toBeNull()
})

it('M516c9266d0df1244d3dd14d1087529093e9ec1ad01b54dd254909c0fd361baf1', () => {
  const payload = JSON.stringify({ reason: SLOT_WAIT })
  const stageAfter = (type: string): string => boardOfOneCard({ state: 'running', events: [rowOf(1, type, { payload })] }).card.stage
  expect([CARD_WAITING, CARD_STOPPED].map(stageAfter)).toEqual(['planned', 'in work'])
})

it('Mcf6911d7dbeb08b73c4774f75fc5ad07a01bad1f68043f464e124aa98ac13f2e', () => {
  const waitingFor = (id: number, reason: string): EventRow => rowOf(id, CARD_WAITING, { payload: JSON.stringify({ reason }) })
  expect(movesAmong(waitingFor(1, SLOT_WAIT), waitingFor(2, 'owner'))).toEqual([1])
})

it('M156577de89a3fa41cb39fc6603df0dc5550976e71fb2acbd6e64ebffcf7db17c', () => {
  expect(movesAmong(rowOf(1, CARD_STARTED), rowOf(2, CARD_STARTED, { legacy: 1, card_id: null }))).toEqual([1])
})

it('Mc39ab7e2e96e7e3f45af9111c8321a3ce9d976e1440f472b48367bf0eacc1a47', () => {
  expect(movesAmong(rowOf(1, CARD_STARTED), rowOf(2, CARD_STARTED, { legacy: 1 }), rowOf(3, CARD_STARTED, { card_id: null }))).toEqual([1])
})

it('Mfdfcbe377a95bce2f9cd3119a75d21ccc34bd6bfb9cc5bede5d101287984eea2', () => {
  expect(['answer', 'launch'].map(leasedIn => boardOfOneCard({ state: 'stopped', leasedIn }).card.stage)).toEqual(['answer/changes', 'stopped'])
})

it('M79a463bf246ddcbcd23c32d334688477724f9030af168b109744b3db56e5c5f9', () => {
  expect(queueStagesReadWithNoQueue()).toBe(0)
})

it('Mc893b24d151a7c72200ebbb5941f7af44863f5bc367f7b278ea625e39fc8792a', () => {
  expect([sliceParentOf(PARENT), sliceParentOf({ card: PARENT.card, of: PARENT.of })]).toEqual([PARENT, null])
})

it('M08a724aff4d56b73c575b75df69112d3c2aaf7a9306accf5d0752b411d92eb6a', () => {
  const backfills = [backfillOf('not json'), backfillOf(JSON.stringify({ cards: { [CARD]: PARENT } }))]
  expect(boardOfOneCard({ state: 'queued', backfills }).card.parent).toEqual(PARENT)
})

it('M4ecef75f45da409636b994ea5e638282b3b1af8864181a1e901c257c4bb4d405', () => {
  const backfills = [PARENT, { ...PARENT, part: 2 }].map(parent => backfillOf(JSON.stringify({ cards: { [CARD]: parent } })))
  const { card, backfillsRead } = boardOfOneCard({ state: 'queued', backfills })
  expect([card.parent, backfillsRead]).toEqual([PARENT, 1])
})
