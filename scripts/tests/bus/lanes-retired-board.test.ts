import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardPage, CardDetail } from '../../cli/board-page.js'
import type { HandoffState } from '../../window/handoff-write.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { screenLines } from '../../../src/commands/board/screens.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { boardData, renderBoard } from '../../cli/board-page.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { readBoard } from '../../window/board.js'
import { stateLines } from '../../window/handoff-write.js'
import { stillSilent } from './bound-supervisor.js'
import { busOnFakeStore, reportBusOnFakeStore, watchBusOnFakeStore, windowBoardReadsOnFakeStore } from './bus-fake.js'
import { projectionsOnTheFake, WINDOW_BOARD_PARTS } from './merge-bench.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const WATCH_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const boardReadsOfTheBus = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: db => stillSilent(WATCH_BUS, db) })
const PROJECTIONS = projectionsOnTheFake()
const BOARD_PROJECTIONS = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }

const AT = '2026-11-18T10:00:00.000Z'
const LANE_WORD = /\blane\b|lane-\d/
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function card(id: number, stage: BusCard['stage'], lane: string | null): BusCard {
  return { id, state: null, stage, lane, line: `#${id} card-${id} [implement/construct/S/cheap/auto] · depends — · blocks —`, since: AT, body: true, closed: false, closedAt: null }
}

const CARDS: BusCard[] = [
  card(3, 'review', 'lane-2'),
  card(1, 'planned', 'lane-1'),
  card(4, 'ready', null),
  card(2, 'planned', 'lane-3'),
]

function facts(): BusFacts {
  return { at: AT, goal: null, waits: [], pulse: null, slots: [], cards: CARDS, services: [], matrices: [], failure: null, reviewQueue: 0, laneHeads: [{ lane: 'lane-3', card: 2, reason: 'held by an open PR' }] }
}

function boardPage(): BoardPage {
  return {
    version: '0.0.0',
    machine: { load: 0, cores: 1 },
    liveness: 'live',
    modelVersion: null,
    facts: facts(),
    windowGauges: null,
    limits: { contextLimit: null, cardContextLine: null, sessionSpend: null, agentSpend: null, warnRatio: null, modelWindows: new Map() },
    details: new Map(),
    decisions: { stale: null, rows: [], at: 0 },
    handoff: { file: 'miko.md', text: null },
    repository: null,
    tickMs: null,
    warnings: [],
  }
}

function cardDetail(pr: number | null, priority: string | null): CardDetail {
  return { contract: { priority } as CardDetail['contract'], chain: null, pr, witnessTable: null, runs: null }
}

const QUEUE_TAB = /<div class="scroll" id="slot-queue">[\s\S]*?(?=<div class="scroll" id="slot-gaps">)/

describe('the board prints no lane outside QUEUE', () => {
  it('the text board prints no lane heading and no lane head, and lists whole cards by state, then the order they arrive in', () => {
    const lines = screenLines(facts(), PLAIN_LORE)
    expect(lines.filter(line => LANE_WORD.test(line))).toEqual([])
    const backlog = lines.slice(lines.indexOf(PLAIN_LORE.boardTabBacklog) + 1, lines.indexOf(PLAIN_LORE.boardTabServices))
    expect(backlog.map(line => line.trim().split(' ')[0])).toEqual(['#1', '#2', '#3', '#4'])
  })

  it('the board page names the launch lanes in its tab QUEUE, and draws no lane row group and names no lane of a card anywhere else', () => {
    const whole = renderBoard(boardPage())
    const queue = QUEUE_TAB.exec(whole)![0]
    expect([...queue.matchAll(/<li data-lane="([^"]+)"/g)].map(match => match[1])).toEqual(['lane-2', 'lane-1', 'lane-3'])
    expect(queue).toContain('>held by an open PR</span>')
    const html = whole.replace(QUEUE_TAB, '')
    expect(html).not.toContain('class="lane"')
    expect(html).not.toMatch(/lane-\d/)
    expect(html).not.toContain('grouped by lane')
  })

  it('the tab QUEUE takes the priority, the card of a PR and the dialog of a card from the details the page already read', () => {
    const queued: BusFacts = { ...facts(), cards: [card(1, 'planned', 'lane-1'), card(2, 'planned', 'lane-1'), card(3, 'review', 'lane-2')], laneHeads: [{ lane: 'lane-1', card: 2, reason: 'overlap with open PR #80 on scripts/core/queue.ts' }] }
    const html = boardData({ ...boardPage(), facts: queued, details: new Map([[2, cardDetail(null, 'p0')], [3, cardDetail(80, null)]]) }).slots.queue
    expect(html).toContain('>waits #3 · queue.ts</span>')
    expect([...html.matchAll(/<b>#(\d)<\/b> card-\d/g)].map(match => match[1])).toEqual(['3', '2', '1'])
    expect([...html.matchAll(/data-open="([^"]+)" tabindex="0" aria-haspopup="dialog" role="button"/g)].map(match => match[1])).toEqual(['card-3', 'card-2'])
  })

  it('the board read from the bus carries no lane block', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lanes-retired-board-'))
    roots.push(root)
    const db = openBus(path.join(root, 'bus.db'))
    const board = readBoard({ bus: boardReadsOfTheBus(db), now: new Date(AT), watched: [], leaseOrders: {}, projections: BOARD_PROJECTIONS, pulls: pullRequests(db) })
    expect(Object.keys(board)).not.toContain('lanes')
  })

  it('the handoff names the current card by its stage and writes no lane', () => {
    const state: HandoffState = { ready: [], blocked: [], waitsAt: 1, execution: [{ card: 7, pr: null, stage: 'writing', since: null, review: null, markers: [] }, { card: 8, pr: 80, stage: 'review', since: null, review: null, markers: [] }] }
    const lines = stateLines(state)
    expect(lines[0]).toBe('current card: #7 writing')
    expect(lines.filter(line => LANE_WORD.test(line))).toEqual([])
  })
})
