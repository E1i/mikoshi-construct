import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardFiles, BoardPage, CardDetail } from '../../cli/board-page.js'
import type { BoardMutations } from '../../cli/board-page/bus-port.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { Survivor } from '../../core/repositories/mutation-repository.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { boardData, boardProjection, renderBoard, renderShell } from '../../cli/board-page.js'
import { blindSpotParts, blindSpotRows } from '../../cli/board-page/blind-spots.js'
import { VIEW_KEY } from '../../cli/board-page/constants.js'
import { PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'
import { BOARD_STAMP_FILE, gapsFileOf, gapsScript, sectionHash } from '../../cli/board-page/sections.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { MUTATION_FOLDS, mutationRowsOf } from '../../core/quality/mutation-rows.js'
import { mutationRepositoryOf } from '../../core/repositories/mutation-repository.js'
import { boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'
import { BusFakeStore } from '../bus/bus-fake.js'
import { Tag, Words } from './page-dom.js'

const AT = '2026-12-27T10:00:00.000Z'
const TICK_MS = 10_000
const ACTOR = 'worker:ci:mutations'
const HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const PACK = 900
const NAMES = JSON.parse(/window\.BOARD_NAMES = (\{.*\});\n/.exec(renderShell('0.0.0', null))![1]!) as Record<string, string>
const WORDS = PLAIN_LORE.boardBlindSpots
const MODULES = ['api', 'web'].map(module => ({ module, layer: 'any', paths: [`src/${module}/`], exclude: [], shared: [] }))
const REASON = 'the time of the run ended'
const cleanups: (() => void)[] = []

afterEach(() => cleanups.splice(0).forEach(clean => clean()))

function recordOf(changes: Partial<MutationRecord> = {}): MutationRecord {
  return { contract: 2, file: 'src/api/a.ts', line: 3, operator: 'code:===', source: 'left === right', replacement: 'left !== right', card: 7, pr: 70, release: null, module: 'api', state: 'open', reason: null, ...changes }
}

function uncheckedOf(changes: Partial<MutationRecord> = {}): MutationRecord {
  return recordOf({ source: 'never judged', state: 'unchecked', reason: REASON, ...changes })
}

function mutationsOf({ open = [], unchecked = [], closed = [] }: { open?: MutationRecord[], unchecked?: MutationRecord[], closed?: ReturnType<BoardMutations['closedCounts']> } = {}): BoardMutations {
  return { openRecords: () => open, uncheckedRecords: () => unchecked, closedCounts: () => closed }
}

interface ShownCard {
  id: number
  stage?: BusCard['stage']
  prose?: string
}

function pageOf(mutations: BoardMutations | undefined, shown: readonly ShownCard[] = [{ id: PACK }]): BoardPage {
  const cards = shown.map(({ id, stage = 'planned' }): BusCard => ({ id, state: null, stage, lane: null, line: `#${id} some-card [implement/milestone/S/cheap/auto] · depends — · blocks —`, since: AT, body: true, closed: false, closedAt: null }))
  const facts: BusFacts = { at: AT, goal: null, waits: [], pulse: null, slots: [], cards, services: [], matrices: [], failure: null, reviewQueue: 0, laneHeads: [] }
  const contractOf = (prose: string): CardDetail['contract'] => ({ touches: [], creates: [], milestone: 'milestone', witnesses: [], witnessFields: [], unclear: [], runs: [], masks: [], prose }) as unknown as CardDetail['contract']
  return {
    version: '0.0.0',
    machine: { load: 0, cores: 1 },
    liveness: 'live',
    modelVersion: null,
    facts,
    windowGauges: null,
    limits: { contextLimit: null, cardContextLine: null, sessionSpend: null, agentSpend: null, warnRatio: null, modelWindows: new Map() },
    details: new Map(shown.map(({ id, prose = '' }) => [id, { contract: contractOf(prose), chain: null, pr: null, witnessTable: null, runs: null }])),
    modules: MODULES,
    decisions: { stale: null, rows: [], at: 0 },
    handoff: { file: 'miko.md', text: null },
    repository: null,
    tickMs: TICK_MS,
    warnings: [],
    ...mutations === undefined ? {} : { mutations },
  }
}

function rowsOf(mutations: BoardMutations, shown?: readonly ShownCard[]): [string, number, (number | null)[], number, number][] {
  return blindSpotRows(mutations, pageOf(mutations, shown)).map(({ contour, open, unchecked, closed }) => [contour, open.length, open.map(({ pack }) => pack), unchecked.length, closed])
}

function recordsOf(page: BoardPage, contour: string): string {
  return new Map(blindSpotParts(page)).get(sectionHash(contour))!
}

interface Opened {
  shown: () => string[]
  row: (contour: string) => Tag
  records: (contour: string) => string
  cells: (contour: string) => (string | null)[]
  toggle: (contour: string) => void
  sort: (column: string) => void
  find: (text: string) => void
  recordLoads: () => string[]
  answer: (html: string | null) => void
  update: (page: BoardPage) => void
}

function opened(first: BoardPage, storage = new Map<string, string>()): Opened {
  const focused = { active: null }
  const body = new Tag('body', focused)
  body.innerHTML = `<section id="${NAMES.backlog}"><div id="slot-backlog"></div><div id="${NAMES.backlogScroll}"><table id="slot-rows"></table></div><div id="slot-gaps"></div></section><dialog id="${NAMES.drill}"></dialog><div id="${NAMES.drillContent}"></div>`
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
    location: { hash: '', search: '' },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    addEventListener: () => {},
    setTimeout: (callback: () => void) => timeouts.push(callback),
    Date: { now: () => Date.parse(AT), parse: Date.parse },
  }
  context.window = context
  vm.createContext(context)
  vm.runInContext(PAGE_SCRIPTS, context)
  const fire = (type: string, event: Record<string, unknown>): void => listeners.get(type)?.forEach(listener => listener(event))
  const row = (contour: string): Tag => byId('gaps-table')!.querySelector(`[data-gaps="${sectionHash(contour)}"]`)!
  const recordScripts = (): Tag[] => appended.filter(script => script.src.startsWith('board-gaps-'))
  let updates = 0
  const update = (page: BoardPage): void => {
    updates += 1
    timeouts.at(-1)!()
    const { slots, filters } = boardData(page)
    context.BOARD = { written: new Date(Date.parse(AT) + updates * TICK_MS).toISOString(), tickMs: TICK_MS, slots, filters, gaps: Object.fromEntries(blindSpotParts(page).map(([name, html]) => [name, sectionHash(html)])) }
    appended.filter(script => script.src.startsWith('board-data.js')).at(-1)!.onload!()
  }
  update(first)
  return {
    shown: () => byId('gaps-table')!.querySelectorAll('[data-gaps]').filter(each => !each.hasAttribute('hidden')).map(each => each.children[0]!.textContent),
    row,
    records: (contour) => {
      const cell = row(contour).querySelector('[data-col="records"]')!
      return cell.hasAttribute('data-folded') ? '' : cell.textContent
    },
    cells: contour => row(contour).children.slice(0, -1).map(cell => cell.getAttribute('data-value')),
    toggle: contour => fire('click', { target: row(contour).querySelector('[data-gaps-fold]') }),
    sort: column => fire('click', { target: byId('gaps-table')!.querySelector(`[data-sort="${column}"]`) }),
    find: (text) => {
      const field = byId('gaps-find')!
      field.value = text
      fire('input', { target: field })
    },
    recordLoads: () => recordScripts().map(script => script.src),
    answer: (html) => {
      const script = recordScripts().at(-1)!
      if (html === null) {
        script.onerror!()
        return
      }
      vm.runInContext(gapsScript(/board-gaps-(\w+)\.js/.exec(script.src)![1]!, html), context)
      script.onload!()
    },
    update,
  }
}

describe('the tab Blind Spots of the board', () => {
  it('the tab is named Blind Spots in both modes and its tooltip says code that can break with no red test', () => {
    for (const lore of [LORE, PLAIN_LORE])
      expect([lore.boardTabBlindSpots, lore.boardTabBlindSpotsHint]).toEqual(['Blind Spots', 'code that can break with no red test'])
    const { slots, filters } = boardData(pageOf(mutationsOf()))
    expect(slots.backlog).toContain('<a class="chip" href="#show-gaps" title="code that can break with no red test">Blind Spots</a></nav>')
    expect(filters.at(-1)).toBe('show-gaps')
    expect(/<style>([\s\S]*?)<\/style>/.exec(slots.backlog)![1]).not.toContain('show-gaps')
  })

  it('a record is in no row, chip or count of the backlog', () => {
    const without = boardData(pageOf(mutationsOf()))
    const records = mutationsOf({ open: [recordOf(), recordOf({ line: 9, source: 'b' })], unchecked: [uncheckedOf()], closed: [{ module: 'api', file: 'src/api/a.ts', closed: 4 }] })
    const having = boardData(pageOf(records))
    expect(having.slots).toEqual({ ...without.slots, gaps: having.slots.gaps })
    expect(having.slots.gaps).not.toBe(without.slots.gaps)
    expect(having.filters).toEqual(without.filters)
    expect(having.slots.backlog).toContain('>1 card ·')
  })

  it('closed grows from a killed record and from a gone one', () => {
    const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
    cleanups.push(() => store.db.close())
    const mutations = mutationRepositoryOf(store.db, { appendEvent: (_db, event) => store.append(event), rows: mutationRowsOf })
    const folded = (): [string, number, (number | null)[], number, number][] => {
      store.reduce('pending', { folds: [MUTATION_FOLDS], incremental: [] })
      return rowsOf(mutations)
    }
    const survivors: Survivor[] = ['one', 'two', 'three'].map(source => ({ file: 'src/api/a.ts', line: 1, operator: 'op', source, replacement: '', card: 7, pr: 70, release: null, module: 'api' }))
    survivors.forEach(survivor => mutations.survived(AT, ACTOR, HEAD, survivor))
    expect(folded()).toEqual([['api', 3, [null, null, null], 0, 0]])
    mutations.killed(AT, ACTOR, NEXT_HEAD, mutationIdOf(survivors[0]!))
    expect(folded()).toEqual([['api', 2, [null, null], 0, 1]])
    mutations.gone(AT, ACTOR, NEXT_HEAD, mutationIdOf(survivors[1]!))
    expect(folded()).toEqual([['api', 1, [null], 0, 2]])
    mutations.killed(AT, ACTOR, NEXT_HEAD, mutationIdOf(survivors[2]!))
    expect(folded()).toEqual([['api', 0, [], 0, 3]])
  })

  it('an empty table says that no gap is recorded and that CI records them, and not that all is covered', () => {
    const { gaps } = boardData(pageOf(mutationsOf())).slots
    expect(gaps).toBe('<p class="gaps-none">No gap is recorded. CI records them.</p>')
    expect(gaps).not.toMatch(/cover|clean|safe|error/i)
    const someOf: Parameters<typeof mutationsOf>[0][] = [{ open: [recordOf()] }, { unchecked: [uncheckedOf()] }, { closed: [{ module: null, file: 'src/api/a.ts', closed: 1 }] }]
    for (const some of someOf) {
      const slot = boardData(pageOf(mutationsOf(some))).slots.gaps
      expect(slot).toContain('<table id="gaps-table">')
      expect(slot).not.toContain(WORDS.none)
    }
  })

  it('the contour is the module of the record, else the module of its file, else unknown, and the most open come first', () => {
    const open = [
      recordOf({ module: 'zeta', file: 'src/web/z.ts' }),
      recordOf({ module: null, file: 'src/web/a.ts' }),
      recordOf({ module: null, file: 'lost/a.ts' }),
      recordOf({ module: null, file: 'lost/b.ts' }),
    ]
    const closed = [{ module: 'api', file: 'src/api/a.ts', closed: 2 }, { module: null, file: 'src/api/b.ts', closed: 3 }]
    expect(rowsOf(mutationsOf({ open, closed }))).toEqual([
      ['unknown', 2, [null, null], 0, 0],
      ['web', 1, [null], 0, 0],
      ['zeta', 1, [null], 0, 0],
      ['api', 0, [], 0, 5],
    ])
  })

  it('a record named in the body of the open pack shows that card as its pack', () => {
    const [packed, loose] = [recordOf(), recordOf({ source: 'loose' })]
    const mutations = mutationsOf({ open: [packed, loose] })
    const prose = `The pack:\nM${mutationIdOf(packed)} | src/api/a.ts | find: "a" → "b" | red: x › y`
    expect(rowsOf(mutations, [{ id: PACK, prose }])).toEqual([['api', 2, [PACK, null], 0, 0]])
    const page = pageOf(mutations, [{ id: PACK, prose }])
    expect(boardData(page).slots.gaps).toContain(`<td data-col="pack" data-value="#${PACK}">#${PACK}</td>`)
    expect(recordsOf(page, 'api')).toMatch(new RegExp(`in pack <button[^>]* data-open="card-${PACK}"`))
    expect(recordsOf(page, 'api')).toContain('in no pack')
    for (const stage of ['merged', 'dropped'] as const)
      expect(rowsOf(mutations, [{ id: PACK, prose, stage }])).toEqual([['api', 2, [null, null], 0, 0]])
    expect(boardData(pageOf(mutations)).slots.gaps).toContain('<td data-col="pack" data-value="—">—</td>')
  })

  it('an unchecked mutation is shown with its reason apart from the survivors and is not counted as open', () => {
    const mutations = mutationsOf({ open: [recordOf()], unchecked: [uncheckedOf(), uncheckedOf({ module: 'web', file: 'src/web/a.ts' })] })
    expect(rowsOf(mutations)).toEqual([['api', 1, [null], 1, 0], ['web', 0, [], 1, 0]])
    const [survivors, unchecked] = recordsOf(pageOf(mutations), 'api').split(WORDS.unchecked)
    expect(survivors).toContain(WORDS.survivors)
    expect(survivors).not.toContain('never judged')
    expect(unchecked).toContain('never judged')
    expect(unchecked).toContain(`not checked: ${REASON}`)
    expect(unchecked).not.toContain('pack')
    expect(unchecked).not.toContain(WORDS.replacement)
    expect(recordsOf(pageOf(mutations), 'web')).not.toContain(WORDS.survivors)
  })

  it('the code of a record is escaped and keeps its line breaks, and removed code is named', () => {
    const open = [recordOf({ source: 'if (a < b)\n  "x" && y', replacement: '<b>\n</b>' }), recordOf({ source: 'gone()', replacement: '' })]
    const html = recordsOf(pageOf(mutationsOf({ open })), 'api')
    expect(html).toContain('src/api/a.ts:3')
    expect(html).toContain('<code>if (a &lt; b)\n  &quot;x&quot; &amp;&amp; y</code>')
    expect(html).toContain('<code>&lt;b&gt;\n&lt;/b&gt;</code>')
    expect(html).toContain(WORDS.removed)
    expect(html).toContain('from #7')
  })

  it('the board written as one file carries the records as templates', () => {
    const page = pageOf(mutationsOf({ open: [recordOf()] }))
    const [[name, html]] = blindSpotParts(page) as [[string, string]]
    expect(renderBoard(page)).toContain(`<template id="gaps-of-${name}">${html}</template>`)
  })

  it('the records of a contour are loaded on its click and are not in the board data', () => {
    const page = pageOf(mutationsOf({ open: [recordOf()], closed: [{ module: 'web', file: 'src/web/a.ts', closed: 1 }] }))
    expect(JSON.stringify(boardData(page))).not.toContain('left === right')
    const board = opened(page)
    expect([board.recordLoads(), board.records('api')]).toEqual([[], ''])
    expect(board.row('web').querySelector('[data-gaps-fold]')).toBeNull()
    board.toggle('api')
    const html = recordsOf(page, 'api')
    expect(board.recordLoads()).toEqual([`board-gaps-${sectionHash('api')}.js?m=${sectionHash(html)}`])
    board.answer(html)
    expect(board.records('api')).toContain('left === right')
    board.toggle('api')
    expect(board.records('api')).toBe('')
    board.toggle('api')
    expect(board.records('api')).toContain('left === right')
    expect(board.recordLoads()).toHaveLength(1)
  })

  it('the projection writes one file of records for each contour and its mark into the stamp', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'board-blind-spots-'))
    const db = new DatabaseSync(path.join(root, 'bus.db'))
    cleanups.push(() => {
      db.close()
      rmSync(root, { recursive: true, force: true })
    })
    const store = new BusFakeStore(db, Rejection)
    const mutations = mutationRepositoryOf(db, { appendEvent: (_db, event) => store.append(event), rows: mutationRowsOf })
    mutations.survived(AT, ACTOR, HEAD, { file: 'src/api/a.ts', line: 1, operator: 'op', source: 'kept in its own file', replacement: '', card: 7, pr: 70, release: null, module: 'api' })
    store.reduce('pending', { folds: [MUTATION_FOLDS], incremental: [] })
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
    boardProjection(boardOnTheFake(db), boardMemory(), path.join(root, 'bus.db'), TICK_MS, files, path.join(root, 'handoff.md')).project(new Date(AT))
    const file = gapsFileOf(root, sectionHash('api'))
    expect([...texts].filter(([, text]) => text.includes('kept in its own file')).map(([name]) => name)).toEqual([file])
    const stamp = JSON.parse(texts.get(path.join(root, BOARD_STAMP_FILE))!.replace('window.BOARD_STAMP = ', '')) as { gaps: Record<string, string> }
    expect(Object.keys(stamp.gaps)).toEqual([sectionHash('api')])
  })

  it('an expanded contour survives a board update', () => {
    const storage = new Map<string, string>()
    const page = pageOf(mutationsOf({ open: [recordOf()] }))
    const board = opened(page, storage)
    board.toggle('api')
    board.answer(recordsOf(page, 'api'))
    const moved = pageOf(mutationsOf({ open: [recordOf(), recordOf({ source: 'later one' })] }))
    board.update(moved)
    expect(board.cells('api')).toEqual(['api', '2', '—', '0', '0'])
    expect(board.row('api').querySelector('[data-gaps-fold]')!.getAttribute('aria-expanded')).toBe('true')
    expect(board.records('api')).toContain('left === right')
    expect(board.records('api')).not.toContain('later one')
    expect(board.recordLoads()).toHaveLength(2)
    board.answer(recordsOf(moved, 'api'))
    expect(board.records('api')).toContain('later one')
    board.update(moved)
    expect(board.recordLoads()).toHaveLength(2)
    expect(board.records('api')).toContain('later one')
    expect(JSON.parse(storage.get(VIEW_KEY)!).gaps).toEqual({ [sectionHash('api')]: true })
    const reloaded = opened(moved, storage)
    expect(reloaded.recordLoads()).toHaveLength(1)
    reloaded.answer(recordsOf(moved, 'api'))
    expect(reloaded.records('api')).toContain('later one')
  })

  it('a load that fails says so in the row, keeps the old records and is tried again at the next update', () => {
    const page = pageOf(mutationsOf({ open: [recordOf()] }))
    const board = opened(page)
    board.toggle('api')
    board.answer(null)
    expect(board.records('api')).toBe(WORDS.failed)
    expect(board.recordLoads()).toHaveLength(1)
    board.update(page)
    expect(board.recordLoads()).toHaveLength(2)
    board.answer(recordsOf(page, 'api'))
    expect(board.records('api')).not.toContain(WORDS.failed)
    board.update(pageOf(mutationsOf({ open: [recordOf({ source: 'moved' })] })))
    board.answer(null)
    expect(board.records('api')).toContain('left === right')
    expect(board.records('api')).toContain(WORDS.failed)
  })

  it('an expanded contour moves with its row, and find matches the contour, the pack and the loaded records', () => {
    const packed = recordOf({ module: 'web', file: 'src/web/a.ts', source: 'packed' })
    const page = pageOf(mutationsOf({ open: [recordOf(), recordOf({ source: 'second' }), packed], closed: [{ module: 'zeta', file: 'z.ts', closed: 8 }] }), [{ id: PACK, prose: `M${mutationIdOf(packed)} | x` }])
    const board = opened(page)
    expect(board.shown()).toEqual(['api', 'web', 'zeta'])
    board.toggle('api')
    board.answer(recordsOf(page, 'api'))
    board.sort('closed')
    board.sort('closed')
    expect(board.shown()).toEqual(['zeta', 'api', 'web'])
    expect(board.records('api')).toContain('left === right')
    const found = (text: string): string[] => {
      board.find(text)
      return board.shown()
    }
    expect([found('zet'), found(`#${PACK}`), found('second'), found('packed'), found('')]).toEqual([['zeta'], ['web'], ['api'], [], ['zeta', 'api', 'web']])
  })

  it('find still matches the loaded records of a collapsed contour, also after an update moved them', () => {
    const page = pageOf(mutationsOf({ open: [recordOf(), recordOf({ module: 'web', file: 'src/web/a.ts', source: 'never opened' })] }))
    const board = opened(page)
    board.toggle('api')
    board.answer(recordsOf(page, 'api'))
    board.find('left ===')
    expect(board.shown()).toEqual(['api'])
    board.toggle('api')
    expect([board.shown(), board.records('api')]).toEqual([['api'], ''])
    board.update(page)
    expect([board.shown(), board.records('api'), board.recordLoads().length]).toEqual([['api'], '', 1])
    const moved = pageOf(mutationsOf({ open: [recordOf({ source: 'later one' }), recordOf({ module: 'web', file: 'src/web/a.ts', source: 'never opened' })] }))
    board.update(moved)
    expect(board.recordLoads()).toHaveLength(2)
    board.answer(recordsOf(moved, 'api'))
    expect([board.shown(), board.records('api')]).toEqual([[], ''])
    board.find('later one')
    expect(board.shown()).toEqual(['api'])
    board.find('never opened')
    expect(board.shown()).toEqual([])
  })
})
