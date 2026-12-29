/* eslint-disable test/prefer-lowercase-title -- card #3580 asks each title to be the id of its mutation */
import type { BusCard, BusFacts, BusService } from '../../../src/commands/board/bus.js'
import type { LaneTree } from '../../../src/commands/board/lane-chains.js'
import type { BoardPageRepository } from '../../cli/board-page/bus-port.js'
import type { Focus } from '../cli/page-dom.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { expect, it } from 'vitest'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { renderShell } from '../../cli/board-page.js'
import { filterId } from '../../cli/board-page/live-cards.js'
import { sessionViewsOf } from '../../cli/board-page/page-model.js'
import { filterTargetIds } from '../../cli/board-page/page-panels.js'
import { PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'
import { POPOVER_PLACEMENT_SCRIPT } from '../../cli/board-page/popover-placement.js'
import { questionLines } from '../../cli/board-page/question-options.js'
import { queueTreeHtml } from '../../cli/board-page/queue-tree.js'
import { openDependents } from '../../cli/board-page/runs-html.js'
import { ROUND_COLOURS, ROUND_LABELS } from '../../cli/board-page/session-card.js'
import { Tag } from '../cli/page-dom.js'

const PAGE_DIR = path.join(import.meta.dirname, '../../cli/board-page')
const PATCH = readFileSync(path.join(PAGE_DIR, 'patch.js'), 'utf8')
const ROUND_CLOCK = readFileSync(path.join(PAGE_DIR, 'round-clock.js'), 'utf8')
const AT = '2026-12-30T10:00:00.000Z'
const LONG_AGO = '2020-01-01T00:00:00.000Z'
const TICK_MS = 10_000
const NAMES = JSON.parse(/window\.BOARD_NAMES = (\{.*\});\n/.exec(renderShell('0.0.0', TICK_MS))![1]!) as Record<string, unknown>
const CARD = 7
const WORKER = 'worker'
const TRANSCRIPT = JSON.stringify({ type: 'assistant', timestamp: AT, message: { content: [{ type: 'tool_use', id: 'one', name: 'Bash', input: { command: 'pnpm test' } }] } })
const EMPTY_TREE: LaneTree = { releases: [], left: 0, slots: null, chains: [], free: [], tails: [] }
const FIRST = 'card-1'
const SECOND = 'card-2'

function cardAt(stage: BusCard['stage'], depends: string): BusCard {
  return { id: CARD, state: null, stage, lane: null, line: `#${CARD} slug [implement/construct/S/cheap/auto] · depends ${depends} · blocks —`, since: null, body: true, closed: false, closedAt: null }
}

function viewsOf(...tasks: string[]): ReturnType<typeof sessionViewsOf> {
  const start = { id: 1, ts: AT, fields: { session: 'session', worktree: '/tree' } }
  const board = { rounds: () => ({ sessionOfCard: () => ({ start, beats: [] }) }), slices: () => [] } as unknown as BoardPageRepository
  const services = tasks.map((task): BusService => ({ role: WORKER, task, tree: null, step: '' }))
  return sessionViewsOf(board, { services, cards: [] }, () => TRANSCRIPT)
}

function queueHtml(tree: Partial<LaneTree>): string {
  return queueTreeHtml({ ...EMPTY_TREE, ...tree }, { slugOf: () => 'slug', openerOf: () => '' })
}

function patched(before: string, after: string): string {
  const focused: Focus = { active: null }
  const slot = new Tag('section', focused)
  slot.innerHTML = before
  const window: { BOARD_PATCH?: (slot: Tag, html: string) => void } = {}
  vm.runInNewContext(PATCH, { document: { createElement: (tag: string) => new Tag(tag, focused) }, window })
  window.BOARD_PATCH!(slot, after)
  return slot.textContent
}

function placedOnScroll(pane: object): void {
  const slot = { querySelector: () => pane, hasAttribute: () => true, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0 }) }
  const listeners = new Map<string, () => void>()
  const document = {
    documentElement: { clientWidth: 1000, clientHeight: 600 },
    querySelectorAll: () => [slot],
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
  }
  vm.runInNewContext(POPOVER_PLACEMENT_SCRIPT, { document, window: {}, addEventListener: () => {}, scrollX: 0, scrollY: 0 })
  listeners.get('scroll')!()
}

function roundPastItsTime(): { frames: (() => void)[], label: { textContent: string } } {
  const frames: (() => void)[] = []
  const label = { textContent: '' }
  const node = {
    dataset: { roundStart: LONG_AGO, roundExpectedMs: '1' },
    style: { setProperty: () => {} },
    setAttribute: () => {},
    querySelector: (selector: string) => selector === '.round-label' ? label : null,
  }
  vm.runInNewContext(ROUND_CLOCK, {
    window: { BOARD_NAMES: { round: { ...ROUND_COLOURS, ...ROUND_LABELS } } },
    document: { querySelectorAll: () => [node] },
    requestAnimationFrame: (frame: () => void) => frames.push(frame),
  })
  return { frames, label }
}

function standsAt(node: Tag | null, compounds: readonly string[]): boolean {
  if (node === null || !node.matches(compounds.at(-1)!))
    return false
  const above = compounds.slice(0, -1)
  if (above.length === 0)
    return true
  for (let parent = node.parentNode; parent !== null; parent = parent.parentNode) {
    if (standsAt(parent, above))
      return true
  }
  return false
}

function closestTo(node: Tag | null, selector: string): Tag | null {
  if (node === null || selector.split(', ').some(each => standsAt(node, each.split(' '))))
    return node
  return closestTo(node.parentNode, selector)
}

function servedBoard(markup: string) {
  const focused: Focus = { active: null }
  const body = new Tag('body', focused)
  body.setAttribute('data-written', '')
  body.setAttribute('data-tick-ms', String(TICK_MS))
  body.innerHTML = `<dialog id="${NAMES.drill}"></dialog><div id="${NAMES.drillContent}"></div>${markup}`
  const byId = (id: string): Tag | null => body.descendants().find(node => node.id === id) ?? null
  const scripts: Tag[] = []
  const clicks: ((event: object) => void)[] = []
  const document = {
    title: '',
    body,
    head: { appendChild: (script: Tag) => scripts.push(script) },
    getElementById: byId,
    createElement: (tag: string) => new Tag(tag, focused),
    querySelector: (selector: string) => body.querySelector(selector),
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    addEventListener: (type: string, listener: (event: object) => void) => type === 'click' && clicks.push(listener),
  }
  const context: Record<string, unknown> = { BOARD_NAMES: NAMES, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '' }, addEventListener: () => {}, setTimeout: () => 0 }
  context.window = context
  vm.runInNewContext(PAGE_SCRIPTS, context)
  context.BOARD = { written: AT, tickMs: TICK_MS, slots: {}, filters: [], alarms: [], dialogs: { [FIRST]: 'm1', [SECOND]: 'm2' } }
  scripts.at(-1)!.onload!()
  const click = (id: string): Tag | null => {
    const asked = scripts.length
    const target = { closest: (selector: string) => closestTo(byId(id), selector) }
    clicks.forEach(listener => listener({ target }))
    return scripts[asked] ?? null
  }
  const answer = (script: Tag, name: string): void => {
    context.BOARD_DIALOGS = { [name]: name }
    script.onload!()
  }
  return { click, answer, dialog: byId(String(NAMES.drill))! }
}

it('Mb9034c246ddddeb19ba1a76e8c3f1d15f27d981a0bc452392bd8926d968a5e4a', () => {
  expect(viewsOf(`#${CARD}`).get(`${WORKER} #${CARD}`)?.terminal).toMatchObject({ name: 'Bash', command: 'pnpm test' })
})

it('M1a2e78e84360cf3c070180ad6ce9d536e64816bf3ca34e03eb0cb0f968124813', () => {
  expect([...viewsOf('tick', `#${CARD}`).keys()]).toEqual([`${WORKER} #${CARD}`])
})

it('Mda95ba3986d4193f356977f87747929b7c8d2e0e5c119c3170852a59f36ab6e1', () => {
  const targets = filterTargetIds({ cards: [cardAt('review', '—')], at: AT } as unknown as BusFacts)
  expect(targets).toContain(filterId('review'))
  expect(targets).not.toContain(filterId('merged'))
})

it('Mf6808b2516e66f5f310972dcf812527612689b120a9f4c0109301ecf384cda6c', () => {
  expect(patched('<div data-terminal-live="">shell</div><p>old</p>', '<div>empty</div><p>new</p>')).toBe('shellnew')
})

it('M9ac716fd9353c08dbfae849c85778d8d81b46c5987fd1699ee80683f06d62d66', () => {
  expect(() => placedOnScroll({ style: {} })).not.toThrow()
})

it('M5c7a2e4cd470a7e2483ffdf7c3523c9fd53985cd2e90bd6b12119462e4084acd', () => {
  const text = 'May the window go on?'
  const question = { contract: 1, id: '1', kind: 'agent-question', card: null, text, paths: [], options: [{ label: 'yes', effect: 'it goes on' }, { label: 'no', effect: 'it stops' }], recommended: 1, why: 'Nothing holds it.', decision: null }
  const lines = questionLines({ id: 'Q1', need: 'decision', text, command: null, card: null, pr: null, since: AT, lifter: 'owner', decision: null, question }, PLAIN_LORE)
  expect(lines?.[0]).toBe(PLAIN_LORE.boardQuestionAsks('Q1', text))
})

it('M99b15f78d9742cf2590d29e52df8c80ae97ee2e2b7b99d2d4450a88c97f90c8f', () => {
  const html = queueHtml({ chains: [{ lane: 'lane-1', rows: [], running: 0, stopped: 0, wait: null }], tails: [{ lane: 'lane-2', rows: [] }] })
  expect(html).not.toContain(PLAIN_LORE.boardQueue.empty)
})

it('M1050b6e0886be661ce7ad0aa7bd8520f8c63fa8093f9083ffc68899c2538b4a6', () => {
  expect(queueHtml({})).not.toContain('<ul>')
})

it('M4204c5580ad51f23cc92d1d1dcfe642f25c255abb966976f4ee7bf800b4b6fb1', () => {
  const { frames, label } = roundPastItsTime()
  frames[0]!()
  expect(label.textContent).toBe(ROUND_LABELS.overTime)
})

it('M76fff42363833923b2b40cc1adbc32864cf3dccdc35d4ad53545e9cb09ae032c', () => {
  expect(roundPastItsTime().frames).toHaveLength(1)
})

it('Medd4c37bc5cc4aeeab4f59c455cead409a7bf4ad237de9461639f16a8cb8f966', () => {
  expect(openDependents([cardAt('queue', `#${CARD}, #8`)])).toEqual(new Map([[8, [`#${CARD}`]]]))
})

it('Maa335c41d0775530736e9403a7bada4ed6af13010ab4b951a04b0256ffec5844', () => {
  const board = servedBoard(`<p id="one" data-open="${FIRST}">1</p><p id="two" data-open="${SECOND}">2</p>`)
  const [first, second] = [board.click('one')!, board.click('two')!]
  board.answer(first, FIRST)
  expect(board.dialog.open).toBe(false)
  board.answer(second, SECOND)
  expect(board.dialog.open).toBe(true)
})

it('M9ddff93ab72c0b56bd0960b5eff6476f791f38341722b921f01d003cab847989', () => {
  const board = servedBoard(`<div data-open="${FIRST}"><ul class="dtree"><li id="row">row</li></ul><p id="plain">plain</p></div>`)
  expect(board.click('row')).toBeNull()
  expect(board.click('plain')).not.toBeNull()
})

it('Md78cc3ac38bdf8888742a3ebb9c949a0e77b52d89f987128805386429792d0b8', () => {
  const board = servedBoard(`<div data-open="${FIRST}"><span id="control" role="button">press</span><p id="plain">plain</p></div>`)
  expect(board.click('control')).toBeNull()
  expect(board.click('plain')).not.toBeNull()
})
