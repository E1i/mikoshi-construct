import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardPage, CardDetail } from '../../cli/board-page.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { boardData, renderBoard, renderShell } from '../../cli/board-page.js'
import { VIEW_KEY } from '../../cli/board-page/constants.js'
import { PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'
import { Tag, Words } from './page-dom.js'

const AT = '2026-12-27T10:00:00.000Z'
const TICK_MS = 10_000
const TAB = '#show-queue'
const TAILS = 'lane-tails'
const NAMES = JSON.parse(/window\.BOARD_NAMES = (\{.*\});\n/.exec(renderShell('0.0.0', null))![1]!) as Record<string, string>
const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const [RUNNING, OLD, RELEASED, LONE, NO_LANE] = [11, 12, 13, 14, 15]
const LANED = [RUNNING, OLD, RELEASED, LONE]

function cardOf(id: number, stage: BusCard['stage'], lane: string | null): BusCard {
  return { id, state: null, stage, lane, line: `#${id} slug-${id} [implement/milestone/S/cheap/auto] · depends — · blocks —`, since: AT, body: true, closed: false, closedAt: null }
}

const CARDS = [cardOf(RUNNING, 'in work', 'lane-1'), cardOf(OLD, 'queue', 'lane-1'), cardOf(RELEASED, 'planned', 'lane-1'), cardOf(LONE, 'queue', 'lane-2'), cardOf(NO_LANE, 'queue', null)]

function goalOf(released: readonly number[]): BusFacts['goal'] {
  return { backlog: 0, plans: [{ title: 'the open release', remainder: released.length, cards: released.map(card => ({ card, mark: 'queued' })), total: released.length, delivered: 0, stages: {}, gate: null, deliveredRecently: 0, goal: null, id: 'p' }] } as unknown as BusFacts['goal']
}

function pageOf(released: readonly number[] | null, cards: BusCard[] = CARDS): BoardPage {
  const facts: BusFacts = { at: AT, goal: released === null ? null : goalOf(released), waits: [], pulse: null, slots: [{ queue: 'launch', used: 1, total: 3 }], cards, services: [], matrices: [], failure: null, reviewQueue: 0, laneHeads: [] }
  const contract = { touches: [], creates: [], milestone: 'milestone', witnesses: [], witnessFields: [], unclear: [], runs: [], masks: [], prose: '' } as unknown as CardDetail['contract']
  return {
    version: '0.0.0',
    machine: { load: 0, cores: 1 },
    liveness: 'live',
    modelVersion: null,
    facts,
    windowGauges: null,
    limits: { contextLimit: null, cardContextLine: null, sessionSpend: null, agentSpend: null, warnRatio: null, modelWindows: new Map() },
    details: new Map(cards.map(({ id }) => [id, { contract, chain: null, pr: null, witnessTable: null, runs: null }])),
    modules: [],
    decisions: { stale: null, rows: [], at: 0 },
    handoff: { file: 'miko.md', text: null },
    repository: null,
    tickMs: TICK_MS,
    warnings: [],
  }
}

function backlogOf(html: string): string {
  const from = html.indexOf('<section class="panel backlog')
  return html.slice(from, html.indexOf('</section>', from) + '</section>'.length)
}

interface Opened {
  filter: () => string | null
  text: () => string
  visible: () => number[]
  hold: (tree: string, open: boolean) => void
  click: (card: number) => void
  dialogs: () => number
  update: (page: BoardPage) => void
}

function opened(page: BoardPage, storage = new Map<string, string>(), hash = ''): Opened {
  const focused = { active: null }
  const body = new Tag('body', focused)
  body.innerHTML = `${backlogOf(renderBoard(page))}<dialog id="${NAMES.drill}"></dialog><div id="${NAMES.drillContent}"></div>${CARDS.map(({ id }) => `<template id="dialog-card-${id}">card</template>`).join('')}`
  const listeners = new Map<string, ((event: Record<string, unknown>) => void)[]>()
  const appended: Tag[] = []
  const timeouts: (() => void)[] = []
  const byId = (id: string): Tag | null => body.descendants().find(node => node.id === id) ?? null
  const document = {
    title: '',
    body: { dataset: { written: AT, tickMs: String(TICK_MS) } },
    head: { appendChild: (child: Tag) => appended.push(child) },
    activeElement: null,
    getElementById: byId,
    createElement: (tag: string) => new Tag(tag, focused),
    createTextNode: (text: string) => new Words(text),
    querySelector: (selector: string) => body.querySelector(selector),
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    addEventListener: (type: string, listener: (event: Record<string, unknown>) => void) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
  }
  const context: Record<string, unknown> = {
    BOARD_NAMES: NAMES,
    document,
    location: { hash, search: '' },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    addEventListener: () => {},
    setTimeout: (callback: () => void) => timeouts.push(callback),
    Date: { now: () => Date.parse(AT), parse: Date.parse },
  }
  context.window = context
  vm.createContext(context)
  vm.runInContext(PAGE_SCRIPTS, context)
  const fire = (type: string, event: Record<string, unknown>): void => listeners.get(type)?.forEach(listener => listener(event))
  const lanes = (): Tag => byId(NAMES.backlog!)!.descendants().find(node => node.id === 'slot-queue') ?? new Tag('div', focused)
  const storedTrees = (): Record<string, boolean> => (JSON.parse(storage.get(VIEW_KEY) ?? '{}') as { trees?: Record<string, boolean> }).trees ?? {}
  const isOpen = (fold: Tag): boolean => Object.hasOwn(storedTrees(), fold.dataset.tree!) ? fold.open : fold.hasAttribute('open')
  const unfolded = (node: Tag): boolean => {
    const fold = node.closest('details')
    return fold === null || (isOpen(fold) && (fold.parentNode === null || unfolded(fold.parentNode)))
  }
  const rowOf = (card: number): Tag => lanes().querySelector(`[data-open="card-${card}"]`)!
  let updates = 0
  return {
    filter: () => byId(NAMES.backlog!)!.getAttribute('data-filter'),
    text: () => lanes().textContent,
    visible: () => lanes().querySelectorAll('[data-open]').filter(unfolded).map(row => Number(row.getAttribute('data-open')!.slice('card-'.length))),
    hold: (tree, open) => {
      const fold = lanes().querySelector(`details[data-tree="${tree}"]`)!
      fold.open = open
      fire('toggle', { target: fold })
    },
    click: card => fire('click', { target: rowOf(card).querySelector('.q-name') }),
    dialogs: () => byId(NAMES.drill!)!.open ? 1 : 0,
    update: (next) => {
      updates += 1
      timeouts.at(-1)!()
      const { slots, filters } = boardData(next)
      context.BOARD = { written: new Date(Date.parse(AT) + updates * TICK_MS).toISOString(), tickMs: TICK_MS, slots, filters }
      appended.at(-1)!.onload!()
    },
  }
}

describe('the tab QUEUE of the backlog', () => {
  it('no block QUEUE stands above the backlog and the tab shows the lanes', () => {
    const html = renderBoard(pageOf([RELEASED]))
    expect(html).not.toContain('<section class="panel bevel queue"')
    expect(html.match(/id="slot-queue"/g)).toHaveLength(1)
    expect(backlogOf(html)).toContain('<div class="scroll" id="slot-queue"><div class="mtree queue-tree">')
    expect(html.match(/<a class="chip" href="#show-queue">QUEUE<\/a>/g)).toHaveLength(1)
    expect(html.match(/<span class="filter-target" id="show-queue">/g)).toHaveLength(1)
    expect(STYLE).toContain('.backlog:not([data-filter="show-queue"]) #slot-queue { display: none; }')
    expect(/\.backlog\[data-filter="show-queue"\] \{[^}]*\}\s*(& #backlog-scroll,[^}]*)\}/.exec(STYLE)![1]).toContain('display: none;')

    const board = opened(pageOf([RELEASED]), new Map(), TAB)
    expect(board.filter()).toBe('show-queue')
    expect(board.text()).toMatch(/^the open release · 1 leftslots 1\/3/)
  })

  it('the tab shows the lanes after an update of the data and after a reload with a stored trees.queue of false', () => {
    const old = { filter: TAB, trees: { 'queue': false, 'queue:lane-1:runs': false, 'queue:lane-1:waits': false } }
    const storage = new Map([[VIEW_KEY, JSON.stringify(old)]])
    const board = opened(pageOf([RELEASED]), storage)
    expect([board.filter(), board.visible()]).toEqual(['show-queue', [RUNNING, RELEASED]])
    board.update(pageOf([RELEASED, LONE]))
    expect([board.filter(), board.visible()]).toEqual(['show-queue', [RUNNING, RELEASED, LONE]])
    const reloaded = opened(pageOf([RELEASED]), storage)
    expect([reloaded.filter(), reloaded.visible()]).toEqual(['show-queue', [RUNNING, RELEASED]])
  })

  it('a card of the open release is visible without a click and a tail only after the tails are opened', () => {
    const board = opened(pageOf([RELEASED]), new Map(), TAB)
    expect(board.visible()).toEqual([RUNNING, RELEASED])
    expect(board.text()).toContain('free: lane-2')
    expect(board.text()).toContain('old tails, not in a release · 2')
    board.hold(TAILS, true)
    expect(board.visible()).toEqual([RUNNING, RELEASED, OLD, LONE])
    board.update(pageOf([RELEASED]))
    expect(board.visible()).toEqual([RUNNING, RELEASED, OLD, LONE])
  })

  it('with no open release every card of the lanes is shown and there is no line of tails', () => {
    const board = opened(pageOf(null), new Map(), TAB)
    expect(board.visible().sort()).toEqual(LANED)
    expect(board.text()).toMatch(/^4 left/)
    expect(board.text()).not.toMatch(/old tails|free:/)
  })

  it('a lane the reader folds stays folded through an update and a reload', () => {
    const storage = new Map<string, string>()
    const board = opened(pageOf([RELEASED, LONE]), storage, TAB)
    board.hold('lane:lane-1', false)
    board.update(pageOf([RELEASED, LONE]))
    expect(board.visible()).toEqual([LONE])
    expect(opened(pageOf([RELEASED, LONE]), storage, TAB).visible()).toEqual([LONE])
  })

  it('a click on a card of a lane and on a tail opens the window of the card', () => {
    for (const card of [RELEASED, OLD]) {
      const board = opened(pageOf([RELEASED]), new Map(), TAB)
      board.click(card)
      expect(board.dialogs()).toBe(1)
    }
  })

  it('the cards at the state queue stay in the table and lose only their chip', () => {
    const { slots, filters } = boardData(pageOf([RELEASED]))
    for (const card of [OLD, LONE, NO_LANE])
      expect(slots.rows).toContain(`<tr data-card="${card}" data-stage="queue"`)
    expect(slots.backlog).not.toContain('[data-stage="queue"]')
    expect(filters.filter(id => id === 'show-queue')).toHaveLength(1)
    expect((NAMES.tables as unknown as { backlog: { chips: { rows: object } } }).backlog.chips.rows).not.toHaveProperty('show-queue')
  })
})
