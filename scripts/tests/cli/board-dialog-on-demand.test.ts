import type { BoardFiles } from '../../cli/board-page.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { BOARD_DATA_FILE, boardProjection, renderShell } from '../../cli/board-page.js'
import { PAGE_SCRIPTS as SCRIPT } from '../../cli/board-page/page-scripts.js'
import { dialogFileOf, dialogScript } from '../../cli/board-page/sections.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-11-29T08:00:00.000Z')
const TICK_MS = 10_000
const CARDS = [6100, 6101, 6102]
const EDITED_PROSE = 'prose the drill-down of this card alone shows'
const NAMES = JSON.parse(/window\.BOARD_NAMES = (\{.*\});\n/.exec(renderShell('0.0.0', TICK_MS))![1]!) as Record<string, unknown>
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class MemoryFiles implements BoardFiles {
  readonly texts = new Map<string, string>()
  readonly renamed: string[] = []

  write = (file: string, text: string): void => {
    this.texts.set(file, text)
  }

  rename = (from: string, to: string): void => {
    this.texts.set(to, this.texts.get(from)!)
    this.texts.delete(from)
    this.renamed.push(to)
  }

  remove = (file: string): void => {
    this.texts.delete(file)
  }

  list = (dir: string): string[] => [...this.texts.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file))
}

function admit(db: DatabaseSync, card: number, ts: string = NOW.toISOString()): void {
  const line = `#${card} task-${card} [implement/construct/S/cheap/auto] · depends — · blocks —`
  const text = `card: ${line}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: {}, legacy: false })
  const eventId = (db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(`${CARD_ADMITTED}:${card}`) as { id: number }).id
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(card, eventId, text, 'a'.repeat(40), 'lane-1', 'shift', null, '[]')
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, NULL, NULL, ?)').run(card, eventId)
}

function touch(db: DatabaseSync, card: number, ms: number): void {
  appendEvent(db, { ts: new Date(NOW.getTime() + ms).toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}:${ms}`, payload: {}, legacy: false })
}

function dialogOf(text: string, name: string): unknown {
  const window: { BOARD_DIALOGS?: Record<string, unknown> } = {}
  vm.runInNewContext(text, { window })
  return window.BOARD_DIALOGS?.[name]
}

type Listener = (event: Record<string, unknown>) => void

class StubNode {
  id = ''
  innerHTML = ''
  textContent = ''
  src = ''
  open = false
  removed = false
  readonly dataset: Record<string, string> = {}
  readonly attributes = new Map<string, string>()
  readonly listeners = new Map<string, Listener[]>()
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(readonly tagName: string, open?: string) {
    if (open !== undefined)
      this.dataset.open = open
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? [])
      listener(event)
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  closest(selector: string): StubNode | null {
    return selector === '[data-open]' && this.dataset.open !== undefined ? this : null
  }

  showModal(): void {
    this.open = true
  }

  close(): void {
    if (!this.open)
      return
    this.open = false
    this.dispatch('close')
  }

  remove(): void {
    this.removed = true
  }
}

function boardPage() {
  const elements = new Map(['drill', 'drill-content', 'slot-kv', 'slot-rows', 'slot-dialogs', 'bus-live'].map(id => [id, Object.assign(new StubNode(id === 'drill' ? 'DIALOG' : 'DIV'), { id })]))
  const appended: StubNode[] = []
  const created: string[] = []
  const fetched: unknown[] = []
  const timeouts: (() => void)[] = []
  const document = Object.assign(new StubNode('DOCUMENT'), {
    title: '',
    body: { dataset: { written: '', tickMs: String(TICK_MS) } },
    head: { appendChild: (child: StubNode) => appended.push(child) },
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement: (tag: string) => {
      created.push(tag)
      return new StubNode(tag.toUpperCase())
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  })
  const context: Record<string, unknown> = { BOARD_NAMES: NAMES, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '' }, addEventListener: () => {}, setTimeout: (run: () => void) => timeouts.push(run), fetch: (...args: unknown[]) => fetched.push(args), Date: { now: () => NOW.getTime(), parse: Date.parse } }
  context.window = context
  vm.createContext(context)
  vm.runInContext(SCRIPT, context)
  const deliver = (global: string, value: unknown): void => {
    context[global] = value
    appended.at(-1)!.onload!()
  }
  const answerDialog = (script: StubNode, name: string, html: string): void => {
    vm.runInContext(dialogScript(name, html), context)
    script.onload!()
  }
  const click = (open: string): void => document.dispatch('click', { target: new StubNode('TR', open) })
  const key = (pressed: string): void => document.dispatch('keydown', { key: pressed, target: new StubNode('BODY'), preventDefault: () => {} })
  return { appended, created, fetched, timeouts, deliver, answerDialog, click, key, dialog: elements.get('drill')!, content: elements.get('drill-content')! }
}

const WHOLE = { written: NOW.toISOString(), tickMs: TICK_MS, slots: { kv: 'kv', rows: 'rows' }, filters: [], alarms: [], hashes: { kv: 'k1', rows: 'r1' }, dialogs: { 'card-7': 'm1', 'handoff': 'h1', 'decisions': 'd1' } }

describe('a drill-down is rendered on demand', () => {
  it('each card, the handoff and the decisions get their own dialog script that sets window.BOARD_DIALOGS, rewritten only when its mark moves', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'board-dialog-on-demand-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    CARDS.forEach(card => admit(db, card))
    const files = new MemoryFiles()
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, TICK_MS, files, path.join(root, 'handoff.md'))
    projection.project(NOW)
    const names = [...CARDS.map(card => `card-${card}`), 'handoff', 'decisions']
    for (const name of names)
      expect(typeof dialogOf(files.texts.get(dialogFileOf(root, name))!, name), name).toBe('string')
    expect(dialogOf(files.texts.get(dialogFileOf(root, `card-${CARDS[0]}`))!, `card-${CARDS[0]}`)).toContain(`#${CARDS[0]}`)

    const quiet = files.renamed.length
    touch(db, CARDS[1]!, TICK_MS - 1)
    projection.project(new Date(NOW.getTime() + TICK_MS))
    expect(files.renamed.slice(quiet).filter(file => names.some(name => file === dialogFileOf(root, name)))).toEqual([])

    db.prepare('UPDATE card_bodies SET text = text || ? WHERE card_id = ?').run(`\n${EDITED_PROSE}\n`, CARDS[0])
    touch(db, CARDS[0]!, 2 * TICK_MS - 1)
    const moved = files.renamed.length
    projection.project(new Date(NOW.getTime() + 2 * TICK_MS))
    expect(files.renamed.slice(moved).filter(file => names.some(name => file === dialogFileOf(root, name)))).toEqual([dialogFileOf(root, `card-${CARDS[0]}`)])
    expect(dialogOf(files.texts.get(dialogFileOf(root, `card-${CARDS[0]}`))!, `card-${CARDS[0]}`)).toContain(EDITED_PROSE)
    expect(files.texts.get(path.join(root, BOARD_DATA_FILE))).not.toContain(EDITED_PROSE)
    db.close()
  })

  it('a card whose dependents change gets its dialog rebuilt at the next tick, though no event touched it', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'board-dialog-on-demand-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    CARDS.forEach(card => admit(db, card))
    const [needed, dependent] = [CARDS[0]!, CARDS[1]!]
    const files = new MemoryFiles()
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, TICK_MS, files, path.join(root, 'handoff.md'))
    const line = `<p data-drop-dependents>${PLAIN_LORE.boardCardDrop.dependents([`#${dependent}`])}</p>`
    const shownAfter = (tick: number): unknown => {
      touch(db, dependent, tick * TICK_MS - 1)
      projection.project(new Date(NOW.getTime() + tick * TICK_MS))
      return dialogOf(files.texts.get(dialogFileOf(root, `card-${needed}`))!, `card-${needed}`)
    }
    projection.project(NOW)
    expect(shownAfter(1)).not.toContain('data-drop-dependents')
    db.prepare('UPDATE card_bodies SET card_line = ? WHERE card_id = ?').run(`#${dependent} task-${dependent} [implement/construct/S/cheap/auto] · depends #${needed} · blocks —`, dependent)
    expect(shownAfter(2)).toContain(line)
    db.prepare('UPDATE cards SET state = ? WHERE card_id = ?').run('merged', dependent)
    expect(shownAfter(3)).not.toContain('data-drop-dependents')
    db.close()
  })

  it('opening a drill-down injects that one dialog script with a <script> tag, never fetch(), and shows what it set', () => {
    const page = boardPage()
    page.deliver('BOARD', WHOLE)
    const loaded = page.appended.length
    page.click('card-7')
    expect(page.dialog.open).toBe(false)
    expect(page.appended.slice(loaded).map(script => [script.tagName, script.src])).toEqual([['SCRIPT', 'board-dialog-card-7.js?m=m1']])
    page.answerDialog(page.appended.at(-1)!, 'card-7', '<p>card seven</p>')
    expect(page.dialog.open).toBe(true)
    expect(page.content.innerHTML).toBe('<p>card seven</p>')
    expect(page.appended.at(-1)!.removed).toBe(true)
    expect(page.fetched).toEqual([])
    expect(SCRIPT).not.toMatch(/\bfetch\(/)

    page.dialog.close()
    page.click('card-7')
    expect(page.appended).toHaveLength(loaded + 1)
    expect(page.content.innerHTML).toBe('<p>card seven</p>')

    page.timeouts.at(-1)!()
    page.deliver('BOARD_STAMP', { written: new Date(NOW.getTime() + TICK_MS).toISOString(), tickMs: TICK_MS, filters: [], alarms: [], hashes: WHOLE.hashes, dialogs: { ...WHOLE.dialogs, 'card-7': 'm2' } })
    expect(page.appended.at(-1)!.src).toBe('board-dialog-card-7.js?m=m2')
    page.answerDialog(page.appended.at(-1)!, 'card-7', '<p>card seven, moved</p>')
    expect(page.content.innerHTML).toBe('<p>card seven, moved</p>')

    page.dialog.close()
    page.key('h')
    expect(page.appended.at(-1)!.src).toBe('board-dialog-handoff.js?m=h1')
    page.answerDialog(page.appended.at(-1)!, 'handoff', '<p>handoff</p>')
    expect(page.content.innerHTML).toBe('<p>handoff</p>')
    expect(page.fetched).toEqual([])
  })

  it('a drill-down whose script fails to load or that the board does not name opens nothing', () => {
    const page = boardPage()
    page.deliver('BOARD', WHOLE)
    const loaded = page.appended.length
    page.click('card-8')
    expect(page.appended).toHaveLength(loaded)
    page.click('card-7')
    page.appended.at(-1)!.onerror!()
    expect(page.dialog.open).toBe(false)
    page.click('card-7')
    expect(page.appended).toHaveLength(loaded + 2)
  })
})
