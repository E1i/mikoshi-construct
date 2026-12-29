/* eslint-disable test/prefer-lowercase-title -- card #3558 asks each title to be the id of its mutation */
import type { BusFacts, BusService, OverheadReading } from '../../../src/commands/board/bus.js'
import type { OwnerWait } from '../../../src/commands/board/index.js'
import type { BoardData, BoardFormat } from '../../cli/board-page.js'
import type { BoardMemory } from '../../cli/board-page/board-memory.js'
import type { BoardPageFile, BoardPageRepository } from '../../cli/board-page/bus-port.js'
import type { WindowOverhead } from '../../window/board.js'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { boardProjection, printBoard, printPlan } from '../../cli/board-page.js'
import { BOARD_DATA_PREFIX, HANDOFF_DIALOG } from '../../cli/board-page/constants.js'
import { FULL_BUILD_MS } from '../../cli/board-page/sections.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_FILE, machineBusPath, repoHome } from '../../core/layout/bus-path.js'
import { BOARD_PAGE_BUS, boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BENCH = pathToFileURL(path.join(REPO_ROOT, 'scripts/cli/board-page/bench.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const NOW = new Date('2026-12-29T12:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000
const TICK_MS = 10_000
const LIVE_CARD = 4201
const MERGED_CARD = 4202
const REPO_ID = 'own--alpha'
const IDLE_LINE = `<div class="svc-line">${PLAIN_LORE.boardNoServices}</div>`
const LEDGER_SESSIONS = 7
const SHIFT: BusService = { role: 'shift', task: `card:${LIVE_CARD}`, tree: null, step: 'at work' }
const READING: OverheadReading = { cards: [], days: [], ledger: { day: '2026-12-29', through: NOW.getTime(), cards: [], eddies: [{ role: 'shift', sessions: LEDGER_SESSIONS, unread: LEDGER_SESSIONS, spent: 'UNREAD' }] } }
const roots: string[] = []

interface PrintedJson {
  tally: { cards: number, tasks: number }
  cards: { id: number }[]
}

afterEach(() => {
  vi.restoreAllMocks()
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

function newRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'board-3558-'))
  roots.push(root)
  return root
}

function seedCard(db: DatabaseSync, card: number, state: string, ts: string): void {
  const line = `#${card} task-${card} [implement/construct/S/cheap/auto] · depends — · blocks —`
  const text = `card: ${line}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  const dedupeKey = `${CARD_ADMITTED}:${card}`
  appendEvent(db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey, payload: {}, legacy: false })
  const { id } = db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(dedupeKey) as { id: number }
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(card, id, text, 'a'.repeat(40), 'lane-1', 'shift', null, '[]')
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, ?)').run(card, state, id)
}

function seededBus(busPath: string = path.join(newRoot(), BUS_FILE)): string {
  const db = openBus(busPath)
  seedCard(db, LIVE_CARD, 'running', NOW.toISOString())
  seedCard(db, MERGED_CARD, 'merged', new Date(NOW.getTime() - 3 * DAY_MS).toISOString())
  db.close()
  return busPath
}

function busWith(change: (board: BoardPageRepository & { close: () => void }) => Partial<BoardPageRepository & { close: () => void }>): BoardPageFile {
  return {
    ...BOARD_PAGE_BUS,
    open: (busPath) => {
      const board = BOARD_PAGE_BUS.open(busPath)
      return { ...board, ...change(board) }
    },
  }
}

function busWithFacts(facts: Partial<BusFacts>): BoardPageFile {
  return busWith(board => ({ facts: (now, overhead) => ({ ...board.facts(now, overhead), ...facts }) }))
}

function printed(bus: BoardPageFile, format: BoardFormat, { busPath = seededBus(), memory = boardMemory(), liveOnly }: { busPath?: string, memory?: BoardMemory, liveOnly?: boolean } = {}): string {
  const texts: string[] = []
  expect(printBoard(bus, memory, busPath, NOW, text => texts.push(text), path.join(path.dirname(busPath), 'handoff.md'), format, undefined, liveOnly)).toBe(0)
  return texts.join('')
}

function printedJson(liveOnly?: boolean): PrintedJson {
  return JSON.parse(printed(BOARD_PAGE_BUS, 'json', { liveOnly })) as PrintedJson
}

function cardIds({ cards }: PrintedJson): number[] {
  return cards.map(card => card.id).sort((a, b) => a - b)
}

function memoryReading(reading: OverheadReading): BoardMemory {
  const overhead = { readingAt: () => reading, warningLinesAt: () => [] } as unknown as WindowOverhead
  return Object.assign(boardMemory(), { overheadOf: () => overhead })
}

function ownerWait(id: string): OwnerWait {
  return { id, need: 'decision', text: `decide ${id}`, command: null, card: null, pr: null, since: NOW.toISOString(), lifter: 'owner', decision: null }
}

function percentileInAProcessOfItsOwn(samples: readonly number[], rank: number): string {
  const script = `const { percentile } = await import(${JSON.stringify(BENCH)}); console.log(percentile(${JSON.stringify(samples)}, ${rank}))`
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', script], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  return `${stdout}${stderr}`.trim()
}

function pageSaysNoSessionRuns(services: BusService[]): boolean {
  return printed(busWithFacts({ services }), 'html').includes(IDLE_LINE)
}

it('M59c789e6afe9adc5999e6512a72e06b010ccda4cc298822b2cc961308cb6d7db', () => {
  expect([[], [SHIFT]].map(pageSaysNoSessionRuns)).toEqual([true, false])
})

it('Ma2fbd19cee8fddebc3b09670d642e3f69e3859e98958b15e6e72758757a8206d', () => {
  expect(pageSaysNoSessionRuns([])).toBe(true)
})

it('Mac2d7ba173b338d8f32316f7e90721aa3e2dc700b1cbf00dd241e5647db3da19', () => {
  expect(pageSaysNoSessionRuns([SHIFT])).toBe(false)
})

it('Mc011fc0f3f54bbc099008d1f9071f7bf97a19ac3b25c236625618f5b88da5740', () => {
  expect(pageSaysNoSessionRuns([SHIFT, { ...SHIFT, task: `card:${MERGED_CARD}` }])).toBe(false)
})

it('M2cb166ad1a2445778ea012514f58cc2293216ca587c728381b86ca2b1bfa03ef', () => {
  const page = printed(BOARD_PAGE_BUS, 'html', { memory: memoryReading(READING) })
  expect(page.includes(`<b>${LEDGER_SESSIONS}</b> ${PLAIN_LORE.boardLedger.sessions}`)).toBe(true)
})

it('M689399a4ccc5f710452d0fe71be1fc2bb99ac479a90114068b7cd76cadb3690a', () => {
  const home = newRoot()
  vi.spyOn(os, 'homedir').mockReturnValue(home)
  mkdirSync(repoHome(home, REPO_ID), { recursive: true })
  writeFileSync(machineBusPath(home), '')
  const waits = ['Q1', 'Q2', 'Q3'].map(ownerWait)
  const bus = busWith(board => ({
    facts: (now, overhead) => ({ ...board.facts(now, overhead), waits }),
    glance: () => ({ lastAtMs: NOW.getTime(), waits: 0 }),
  }))
  const page = printed(bus, 'html', { busPath: seededBus(path.join(repoHome(home, REPO_ID), BUS_FILE)) })
  expect(/own\/alpha<\/span><span class="bus-waits"[^>]*>([^<]*)</.exec(page)?.[1]).toBe(PLAIN_LORE.boardBusPicker.waits(waits.length))
})

it('M083226a38dd5510da9cbbb76fcabcb875fe4fb6c9ab6fa962875226d2a4ee15b', () => {
  const readings: (OverheadReading | undefined)[] = []
  const bus = busWith(board => ({
    facts: (now, overhead) => {
      readings.push(overhead?.(now))
      return board.facts(now, overhead)
    },
  }))
  printed(bus, 'text', { memory: memoryReading(READING) })
  expect(readings).toEqual([READING])
})

it('M0305f512eb7664c724d1d7b0bb55cac101aa017ede3e81362de41b05543a66eb', () => {
  const busPath = seededBus()
  const handoff = path.join(path.dirname(busPath), 'handoff.md')
  const db = new DatabaseSync(busPath)
  const texts = new Map<string, string>()
  const files = {
    write: (file: string, text: string) => void texts.set(file, text),
    rename: (from: string, to: string) => void texts.set(to, texts.get(from)!),
  }
  const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, TICK_MS, files, handoff)
  const handoffMarkAt = (ms: number, text: string): string => {
    writeFileSync(handoff, text)
    projection.project(new Date(NOW.getTime() + ms))
    const data = JSON.parse(texts.get(projection.dataFile)!.slice(BOARD_DATA_PREFIX.length)) as BoardData
    return data.dialogs![HANDOFF_DIALOG]!
  }
  const first = handoffMarkAt(0, 'the first handoff\n')
  expect(first).toMatch(/\S/)
  expect(handoffMarkAt(FULL_BUILD_MS, 'the second handoff\n')).not.toBe(first)
  db.close()
})

it('M079cf61c963cad27e9a57c192152724b9dfbf2b8d57ab5663ff107a8bf9cfbe0', () => {
  expect(cardIds(printedJson(true))).toEqual([LIVE_CARD])
})

it('Maf78e2aa232a1e47763c8923d9aabf8e4483296dcef82688818fa8cd150c5a8a', () => {
  expect(cardIds(printedJson(true))).not.toContain(MERGED_CARD)
})

it('Md78b7fed09344e9c337d05e7c9faae5f2dd067924b34cb9d925daea68b9afee2', () => {
  expect(printedJson().tally).toEqual({ cards: 1, tasks: 1 })
})

it('M3b4064b2f03f7b9764caabba6a89bede0359c08f6e7676a9320908d3e58b6353', () => {
  const busPath = seededBus()
  const closed = vi.fn()
  const bus = busWith(board => ({
    close: () => {
      closed()
      board.close()
    },
  }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  printed(bus, 'text', { busPath })
  expect(closed).toHaveBeenCalledTimes(1)
  expect(printPlan(bus, busPath, 'no-such-release', NOW, () => {})).toBe(1)
  expect(closed).toHaveBeenCalledTimes(2)
})

it('M8e99ad6392cd3030b96f6fd80ad4a8503ac68616e897064de49bce136ff2b6ad', () => {
  const text = printed(BOARD_PAGE_BUS, 'text')
  expect(text).toContain(`#${LIVE_CARD}`)
  expect(text).not.toContain(`#${MERGED_CARD}`)
})

it('Mb90b50a0b361fdd54de838d8e530cbf9b0a90b69edd26d9b9c7453001d59e597', () => {
  expect(cardIds(printedJson())).toEqual([LIVE_CARD, MERGED_CARD])
})

it('Mc3e09248ba8ee538938efa579a3b460e1e4cd4af5995395da65349c74445e7f0', { timeout: TEST_LIMIT_MS }, () => {
  expect(percentileInAProcessOfItsOwn([30, 10, 20], 0.5)).toBe('20')
})
