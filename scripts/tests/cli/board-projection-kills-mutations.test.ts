import type { BoardFiles } from '../../cli/board-page.js'
import type { ArrivedEvent } from '../../cli/board-page/sections.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_DATA_FILE, boardProjection } from '../../cli/board-page.js'
import { PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'
import { BOARD_STAMP_FILE, BuildCursor, dialogFileOf, FULL_BUILD_MS, SECTION_FILE_PREFIX, sectionFileOf, SectionWriter } from '../../cli/board-page/sections.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const TICK_MS = 10_000
const SLOW_TICK_MS = 30_000
const STALE_TICKS = 2
const FIRST = '2026-11-28T12:00:00.000Z'
const LIVE_READING = 'bus live'
const OFFLINE_READING = 'offline'
const STALE_READING = 'stale'
const CARDS = [4100, 4101]
const ADDED = 4102
const RUNNING = 'running'
const SLOT_NAMES = ['kv', 'goal', 'waits', 'services', 'queue', 'flow', 'backlog', 'rows', 'gaps', 'status', 'subtitle']
const NAMES = { drill: 'drill', drillContent: 'drill-content', backlogScroll: 'backlog-scroll', viewKey: 'board:view', dialogPrefix: 'dialog-', busLive: 'bus-live', offlineReading: OFFLINE_READING, pulse: 'pulse', titlePrefix: 'board · ', slotPrefix: 'slot-', backlog: 'backlog', staleTicks: STALE_TICKS, staleReading: STALE_READING, dataFile: BOARD_DATA_FILE, stampFile: BOARD_STAMP_FILE, sectionPrefix: SECTION_FILE_PREFIX, refreshIn: 'refresh-in', round: {}, filterAttribute: 'data-filter' }
const WHOLE = { written: FIRST, tickMs: TICK_MS, slots: { kv: 'kv one', rows: 'rows one' }, filters: [], alarms: [], hashes: { kv: 'k1', rows: 'r1' } }
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function after(ms: number): string {
  return new Date(Date.parse(FIRST) + ms).toISOString()
}

function stampAt(ms: number, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { written: after(ms), tickMs: TICK_MS, filters: [], alarms: [], hashes: WHOLE.hashes, ...fields }
}

class MemoryFiles implements BoardFiles {
  readonly texts = new Map<string, string>()
  readonly written: string[] = []

  write = (file: string, text: string): void => {
    this.texts.set(file, text)
    this.written.push(file)
  }

  rename = (from: string, to: string): void => {
    this.write(to, this.texts.get(from)!)
    this.texts.delete(from)
  }

  remove = (file: string): void => {
    this.texts.delete(file)
  }

  list = (dir: string): string[] => [...this.texts.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file))
}

function admit(db: DatabaseSync, card: number): void {
  const line = `#${card} task-${card} [implement/construct/S/cheap/auto] · depends — · blocks —`
  const text = `card: ${line}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts: FIRST, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: {}, legacy: false })
  const eventId = (db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(`${CARD_ADMITTED}:${card}`) as { id: number }).id
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(card, eventId, text, 'a'.repeat(40), 'lane-1', 'shift', null, '[]')
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, NULL, NULL, ?)').run(card, eventId)
}

function projectedBus() {
  const dir = mkdtempSync(path.join(tmpdir(), 'board-kills-mutations-'))
  roots.push(dir)
  const busPath = path.join(dir, 'bus.db')
  const db = openBus(busPath)
  CARDS.forEach(card => admit(db, card))
  const files = new MemoryFiles()
  const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, TICK_MS, files, path.join(dir, 'handoff.md'))
  return { dir, db, files, project: (ms: number) => projection.project(new Date(after(ms))) }
}

class StubElement {
  id = ''
  innerHTML = ''
  textContent = ''
  src = ''
  readonly dataset: Record<string, string> = {}
  readonly attributes = new Map<string, string>()
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  addEventListener(): void {}
  remove(): void {}
  prepend(): void {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }
}

function openedPage() {
  const elements = new Map(['drill', 'drill-content', 'bus-live', ...SLOT_NAMES.map(name => `slot-${name}`)].map(id => [id, new StubElement()]))
  const live = elements.get('bus-live')!
  live.textContent = LIVE_READING
  let now = Date.parse(FIRST)
  const fetched: StubElement[] = []
  const timers: { run: () => void, delay: number }[] = []
  const document = {
    title: '',
    body: { dataset: { written: '', tickMs: String(TICK_MS) } },
    head: { appendChild: (script: StubElement) => fetched.push(script) },
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement: () => new StubElement(),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  }
  const context: Record<string, unknown> = { BOARD_NAMES: NAMES, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '' }, addEventListener: () => {}, setTimeout: (run: () => void, delay: number) => timers.push({ run, delay }), Date: { now: () => now, parse: Date.parse } }
  context.window = context
  vm.createContext(context)
  vm.runInContext(PAGE_SCRIPTS, context)
  return {
    live,
    fetched,
    delay: () => timers.at(-1)!.delay,
    slot: (name: string) => elements.get(`slot-${name}`)!.innerHTML,
    deliver: (global: 'BOARD' | 'BOARD_STAMP', value: unknown) => {
      context[global] = value
      fetched.at(-1)!.onload!()
    },
    section: (name: string, hash: string, html: unknown) => {
      (context.BOARD_SECTION as (name: string, hash: string, html: unknown) => void)(name, hash, html)
      fetched.at(-1)!.onload!()
    },
    refresh: (ms: number) => {
      now = Date.parse(after(ms))
      timers.at(-1)!.run()
    },
    serve: (script: StubElement, dir: string, files: MemoryFiles) => {
      vm.runInContext(files.texts.get(path.join(dir, script.src.split('?')[0]!))!, context)
      script.onload!()
    },
  }
}

function loadedPage(whole: Record<string, unknown> = WHOLE) {
  const page = openedPage()
  page.deliver('BOARD', whole)
  return page
}

function hashesIn(files: MemoryFiles, dir: string, file: string, global: 'BOARD' | 'BOARD_STAMP'): Record<string, string> {
  const window: Partial<Record<typeof global, { hashes: Record<string, string> }>> = {}
  vm.runInNewContext(files.texts.get(path.join(dir, file))!, { window })
  return { ...window[global]!.hashes }
}

describe('the projector remembers what it built', () => {
  it('a quiet tick after an event builds nothing, and a cards build does not put off the minute build', () => {
    const events: ArrivedEvent[] = []
    const cursor = new BuildCursor({ lastEventId: () => events.length, eventsSince: since => events.slice(since), serviceEvents: new Set() })
    const tick = (ms: number): string => {
      const plan = cursor.plan(ms)
      cursor.built(plan, ms)
      return plan.kind
    }
    expect(tick(0)).toBe('full')
    events.push({ type: CARD_ADMITTED, card_id: CARDS[0]!, pr: null })
    expect(tick(TICK_MS)).toBe('cards')
    expect(tick(2 * TICK_MS)).toBe('none')
    expect(tick(FULL_BUILD_MS)).toBe('full')
  })

  it('a section removed and brought back unchanged is written again', () => {
    const files = new MemoryFiles()
    const writer = new SectionWriter('/board', files)
    const both = new Map([['kv', 'kv one'], ['rows', 'rows one']])
    const rows = sectionFileOf('/board', 'rows')
    writer.write(both)
    writer.write(new Map([['kv', 'kv one']]))
    expect(files.texts.has(rows)).toBe(false)
    writer.write(both)
    expect(files.texts.get(rows)).toContain('rows one')
    expect(files.written.filter(file => file === sectionFileOf('/board', 'kv'))).toHaveLength(1)
  })

  it('an untouched card\'s dialog is reused and not rendered again until the full build', () => {
    const { dir, db, files, project } = projectedBus()
    const dialog = dialogFileOf(dir, `card-${CARDS[0]}`)
    project(0)
    const first = files.texts.get(dialog)
    db.prepare('UPDATE cards SET state = ? WHERE card_id = ?').run(RUNNING, CARDS[0]!)
    appendEvent(db, { ts: after(TICK_MS), type: CARD_ADMITTED, actor: 'policy', cardId: CARDS[1]!, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:again`, payload: {}, legacy: false })
    project(TICK_MS)
    expect(files.texts.get(dialog)).toBe(first)
    project(FULL_BUILD_MS)
    expect(files.texts.get(dialog)).not.toBe(first)
    db.close()
  })
})

describe('the page reads the stamp it is given', () => {
  it('an offline mark is not restored as the live reading', () => {
    const page = loadedPage()
    page.refresh(TICK_MS)
    page.fetched.at(-1)!.onerror!()
    expect(page.live.textContent).toBe(OFFLINE_READING)
    page.refresh(5 * TICK_MS)
    page.deliver('BOARD', WHOLE)
    expect(page.live.textContent).toBe(STALE_READING)
    page.refresh(6 * TICK_MS)
    page.deliver('BOARD_STAMP', stampAt(6 * TICK_MS))
    expect(page.live.textContent).not.toBe(OFFLINE_READING)
    expect(page.live.hasAttribute('data-stale')).toBe(true)
  })

  it('two old readings in a row and then a fresh stamp restore the live reading', () => {
    const page = loadedPage()
    for (const ticks of [4, 5]) {
      page.refresh(ticks * TICK_MS)
      page.deliver('BOARD_STAMP', stampAt(0))
      expect(page.live.textContent).toBe(STALE_READING)
      expect(page.live.hasAttribute('data-stale')).toBe(true)
    }
    page.refresh(6 * TICK_MS)
    page.deliver('BOARD_STAMP', stampAt(6 * TICK_MS))
    expect(page.live.textContent).toBe(LIVE_READING)
    expect(page.live.hasAttribute('data-stale')).toBe(false)
  })

  it.each(['the stamp', 'the whole board data'])('the tickMs of %s drives the refresh period and the stale threshold', (source) => {
    const page = loadedPage(source === 'the stamp' ? WHOLE : { ...WHOLE, tickMs: SLOW_TICK_MS })
    if (source === 'the stamp') {
      expect(page.delay()).toBe(TICK_MS)
      page.refresh(0)
      page.deliver('BOARD_STAMP', stampAt(0, { tickMs: SLOW_TICK_MS }))
    }
    expect(page.delay()).toBe(SLOW_TICK_MS)
    page.refresh(STALE_TICKS * SLOW_TICK_MS)
    page.deliver('BOARD_STAMP', stampAt(0, { tickMs: undefined }))
    expect(page.live.textContent).toBe(LIVE_READING)
    page.refresh(STALE_TICKS * SLOW_TICK_MS + 1)
    page.deliver('BOARD_STAMP', stampAt(0, { tickMs: undefined }))
    expect(page.live.textContent).toBe(STALE_READING)
  })

  it('a section whose html is not a string leaves its slot as it was and is fetched again', () => {
    const page = loadedPage()
    const hashes = { ...WHOLE.hashes, rows: 'r2' }
    const fetchRows = (ms: number): void => {
      page.refresh(ms)
      page.deliver('BOARD_STAMP', stampAt(ms, { hashes }))
      expect(page.fetched.at(-1)!.src).toBe(`${SECTION_FILE_PREFIX}rows.js?h=r2`)
    }
    fetchRows(TICK_MS)
    page.section('rows', 'r2', null)
    expect(page.slot('rows')).toBe(WHOLE.slots.rows)
    fetchRows(2 * TICK_MS)
    page.section('rows', 'r2', 'rows two')
    expect(page.slot('rows')).toBe('rows two')
  })

  it('a stamp without filters reads as offline, and the next refresh fetches the whole board data', () => {
    const page = loadedPage()
    page.refresh(TICK_MS)
    page.deliver('BOARD_STAMP', stampAt(TICK_MS, { filters: undefined, hashes: { ...WHOLE.hashes, rows: 'r2' } }))
    expect(page.live.textContent).toBe(OFFLINE_READING)
    expect(page.fetched).toHaveLength(2)
    page.refresh(2 * TICK_MS)
    expect(page.fetched.at(-1)!.src.startsWith(`${BOARD_DATA_FILE}?t=`)).toBe(true)
  })
})

describe('the page fed the projector\'s own files', () => {
  it('reads board-data.js once, then board-stamp.js and only the changed sections', () => {
    const { dir, db, files, project } = projectedBus()
    project(0)
    const before = hashesIn(files, dir, BOARD_STAMP_FILE, 'BOARD_STAMP')
    expect(hashesIn(files, dir, BOARD_DATA_FILE, 'BOARD')).toEqual(before)
    const page = openedPage()
    const serveFrom = (from: number): void => page.fetched.slice(from).forEach(script => page.serve(script, dir, files))
    const sectionsOf = (names: string[], hashes: Record<string, string>): string[] => names.map(name => `${SECTION_FILE_PREFIX}${name}.js?h=${hashes[name]}`)
    const sources = (from: number): string[] => page.fetched.slice(from).map(script => script.src)
    serveFrom(0)
    expect(sources(1)).toEqual([expect.stringMatching(`^${BOARD_STAMP_FILE}\\?t=`)])
    serveFrom(1)
    expect(sources(2)).toEqual(sectionsOf(Object.keys(before), before))
    serveFrom(2)
    expect(page.slot('rows')).toContain(`data-card="${CARDS[0]}"`)

    admit(db, ADDED)
    project(TICK_MS)
    const next = hashesIn(files, dir, BOARD_STAMP_FILE, 'BOARD_STAMP')
    const changed = Object.keys(next).filter(name => next[name] !== before[name])
    expect(changed).toContain('rows')
    expect(changed.length).toBeLessThan(Object.keys(next).length)
    const seen = page.fetched.length
    page.refresh(TICK_MS)
    expect(sources(seen)).toEqual([expect.stringMatching(`^${BOARD_STAMP_FILE}\\?t=`)])
    serveFrom(seen)
    expect(sources(seen + 1)).toEqual(sectionsOf(changed, next))
    serveFrom(seen + 1)
    expect(page.slot('rows')).toContain(`data-card="${ADDED}"`)
    db.close()
  })
})
