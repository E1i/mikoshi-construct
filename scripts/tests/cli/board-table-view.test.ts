import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardPage, CardDetail } from '../../cli/board-page.js'
import type { Focus } from './page-dom.js'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { boardData, renderShell } from '../../cli/board-page.js'
import { VIEW_KEY } from '../../cli/board-page/constants.js'
import { PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'
import { Tag, Words } from './page-dom.js'

const AT = '2026-12-24T10:00:00.000Z'
const TICK_MS = 10_000
const NAMES = JSON.parse(/window\.BOARD_NAMES = (\{.*\});\n/.exec(renderShell('0.0.0', null))![1]!) as Record<string, string>
const MODULES = ['api', 'web'].map(module => ({ module, layer: 'any', paths: [`src/${module}/`], exclude: [], shared: [] }))

interface Row {
  id: number
  slug: string
  files: string[]
  size?: string
  kind?: string
  gate?: string
  depends?: string
  stage?: BusCard['stage']
  part?: number
}

const PARENT = 500
const ROWS: Row[] = [
  { id: 99, slug: 'Old-lease', files: ['src/api/a.ts'], size: 'L', stage: 'review', kind: 'fix', depends: '#7' },
  { id: 1200, slug: 'new-page', files: ['src/web/a.ts'], size: 'XS', stage: 'in work', depends: '#1000' },
  { id: 101, slug: 'first-slice', files: ['src/api/b.ts'], size: 'M', stage: 'planned', part: 1 },
  { id: 100, slug: 'second-slice', files: ['src/web/b.ts'], size: 'S', stage: 'planned', part: 2 },
  { id: 300, slug: 'no-files', files: [], size: '?', stage: 'ready' },
]

function slotsOf(rows: readonly Row[]): { backlog: string, rows: string } & Record<string, string> {
  const cards = rows.map((row): BusCard => ({
    id: row.id,
    state: null,
    stage: row.stage ?? 'planned',
    lane: null,
    line: `#${row.id} ${row.slug} [${row.kind ?? 'implement'}/milestone/${row.size ?? 'S'}/cheap/${row.gate ?? 'auto'}] · depends ${row.depends ?? '—'} · blocks —`,
    since: AT,
    body: true,
    closed: false,
    closedAt: null,
    ...row.part === undefined ? {} : { parent: { card: PARENT, part: row.part, of: 2 } },
  }))
  const facts: BusFacts = { at: AT, goal: null, waits: [], pulse: null, slots: [], cards, services: [], matrices: [], failure: null, reviewQueue: 0, laneHeads: [] }
  const page: BoardPage = {
    version: '0.0.0',
    machine: { load: 0, cores: 1 },
    liveness: 'live',
    modelVersion: null,
    facts,
    windowGauges: null,
    limits: { contextLimit: null, cardContextLine: null, sessionSpend: null, agentSpend: null, warnRatio: null, modelWindows: new Map() },
    details: new Map(rows.map(row => [row.id, { contract: { touches: row.files, creates: [] } as unknown as CardDetail['contract'], chain: null, pr: null, witnessTable: null, runs: null }])),
    modules: MODULES,
    decisions: { stale: null, rows: [], at: 0 },
    handoff: { file: 'miko.md', text: null },
    repository: null,
    tickMs: TICK_MS,
    warnings: [],
  }
  const { backlog, rows: table } = boardData(page).slots
  return { backlog, rows: table }
}

interface Opened {
  focused: Focus
  scroller: Tag
  loads: () => number
  shown: () => number[]
  groups: () => (string | undefined)[]
  heading: (column: string) => Tag
  sort: (column: string) => void
  find: (text: string) => void
  keep: (contour: string) => void
  chip: (hash: string) => void
  key: (key: string, target: Tag) => void
  click: (target: Tag) => void
  line: () => string[]
  hiddenColumns: () => string[]
  byId: (id: string) => Tag
  dialogs: string[]
  update: (rows: readonly Row[]) => void
}

function opened(rows: readonly Row[], storage = new Map<string, string>()): Opened {
  const focused: Focus = { active: null }
  const body = new Tag('body', focused)
  const slots = slotsOf(rows)
  body.innerHTML = `<section id="${NAMES.backlog}"><span id="show-all"></span><span id="show-planned"></span><div id="slot-backlog">${slots.backlog}</div><div id="${NAMES.backlogScroll}"><table id="slot-rows">${slots.rows}</table></div><div id="backlog-same" hidden></div></section><dialog id="${NAMES.drill}"></dialog><div id="${NAMES.drillContent}"></div><template id="dialog-handoff">handoff</template><template id="dialog-decisions">decisions</template>`
  const listeners = new Map<string, ((event: Record<string, unknown>) => void)[]>()
  const windowListeners = new Map<string, (() => void)[]>()
  const appended: Tag[] = []
  const timeouts: (() => void)[] = []
  const location = { hash: '', search: '' }
  const byId = (id: string): Tag | null => body.descendants().find(node => node.id === id) ?? null
  const document = {
    title: '',
    body: { dataset: { written: AT, tickMs: String(TICK_MS) } },
    head: { appendChild: (child: Tag) => appended.push(child) },
    get activeElement() {
      return focused.active
    },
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
    location,
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    addEventListener: (type: string, listener: () => void) => windowListeners.set(type, [...windowListeners.get(type) ?? [], listener]),
    setTimeout: (callback: () => void) => timeouts.push(callback),
    Date: { now: () => Date.parse(AT), parse: Date.parse },
  }
  context.window = context
  vm.createContext(context)
  vm.runInContext(PAGE_SCRIPTS, context)
  const fire = (type: string, event: Record<string, unknown>): void => listeners.get(type)?.forEach(listener => listener(event))
  const table = (): Tag => byId('slot-rows')!
  const dialog = byId(NAMES.drill!)!
  const dialogs: string[] = []
  dialog.showModal = () => dialogs.push('opened')
  const visible = (node: Tag): boolean => !node.hasAttribute('hidden') && (node.parentNode === null || visible(node.parentNode))
  const unfolded = (row: Tag): boolean => table().hasAttribute('data-narrowed') || row.closest('[data-collapsed]') === null
  const click = (target: Tag): void => fire('click', { target })
  let updates = 0
  return {
    focused,
    scroller: byId(NAMES.backlogScroll!)!,
    loads: () => appended.length,
    shown: () => table().querySelectorAll('[data-card]').filter(row => visible(row) && unfolded(row)).map(row => Number(row.getAttribute('data-card'))),
    groups: () => table().querySelectorAll('tr.task').filter(visible).map(row => row.parentNode!.dataset.task),
    heading: column => table().querySelector(`th[data-col="${column}"]`)!,
    sort: column => click(table().querySelector(`[data-sort="${column}"]`)!),
    find: (text) => {
      const field = byId('backlog-find')!
      field.value = text
      fire('input', { target: field })
    },
    keep: contour => click(table().querySelector(`[data-keep="${contour}"]`)!),
    chip: (hash) => {
      location.hash = hash
      windowListeners.get('hashchange')!.forEach(listener => listener())
    },
    key: (key, target) => fire('keydown', { key, target }),
    click,
    line: () => byId('backlog-same')!.children.map(item => item.textContent),
    hiddenColumns: () => table().querySelectorAll('th[data-col]').filter(cell => cell.hasAttribute('hidden')).map(cell => cell.getAttribute('data-col')!),
    byId: id => byId(id)!,
    dialogs,
    update: (next) => {
      updates += 1
      timeouts.at(-1)!()
      context.BOARD = { written: new Date(Date.parse(AT) + updates * TICK_MS).toISOString(), tickMs: TICK_MS, slots: slotsOf(next), filters: ['show-live', 'show-planned', 'show-review'] }
      appended.at(-1)!.onload!()
    },
  }
}

const GROUP = String(PARENT)
const SERVER_ORDER = [1200, 99, 300]

describe('the backlog table in the browser', () => {
  it('the first click sorts without groups, the second turns the order and the third brings the groups back', () => {
    const board = opened(ROWS)
    expect(board.shown()).toEqual(SERVER_ORDER)
    expect(board.groups()).toEqual([GROUP])
    expect(board.heading('card').hasAttribute('aria-sort')).toBe(false)
    board.sort('card')
    expect(board.shown()).toEqual([99, 100, 101, 300, 1200])
    expect(board.groups()).toEqual([])
    expect(board.heading('card').getAttribute('aria-sort')).toBe('ascending')
    board.sort('card')
    expect(board.shown()).toEqual([1200, 300, 101, 100, 99])
    expect(board.heading('card').getAttribute('aria-sort')).toBe('descending')
    board.sort('card')
    expect(board.shown()).toEqual(SERVER_ORDER)
    expect(board.groups()).toEqual([GROUP])
    expect(board.heading('card').hasAttribute('aria-sort')).toBe(false)
    expect(board.byId('slot-rows').querySelectorAll('[data-sorted]')).toEqual([])
    board.click(board.byId('slot-rows').querySelector('[data-fold]')!)
    expect(board.shown()).toEqual([101, 100, ...SERVER_ORDER])
  })

  it('sizes go from XS to L, states by stage, words by letter, and unknown and empty values last both ways', () => {
    const board = opened(ROWS)
    const bothWays = (column: string): number[][] => {
      board.sort(column)
      const up = board.shown()
      board.sort(column)
      const down = board.shown()
      board.sort(column)
      return [up, down]
    }
    expect(bothWays('size')).toEqual([[1200, 100, 101, 99, 300], [99, 101, 100, 1200, 300]])
    expect(bothWays('state')).toEqual([[101, 100, 1200, 99, 300], [300, 99, 1200, 101, 100]])
    expect(bothWays('contour')).toEqual([[101, 99, 100, 1200, 300], [100, 1200, 101, 99, 300]])
    expect(bothWays('depends').map(order => order.slice(0, 2))).toEqual([[99, 1200], [1200, 99]])
    expect(bothWays('slug')[0]).toEqual([101, 1200, 300, 99, 100])
  })

  it('a click on another heading starts that column anew', () => {
    const board = opened(ROWS)
    board.sort('card')
    board.sort('card')
    board.sort('size')
    expect(board.shown()).toEqual([1200, 100, 101, 99, 300])
    expect([board.heading('card').hasAttribute('aria-sort'), board.heading('size').getAttribute('aria-sort')]).toEqual([false, 'ascending'])
  })

  it('find matches the number, the slug and the contour, and a second click on a contour releases it', () => {
    const board = opened(ROWS)
    const found = (text: string): number[] => {
      board.find(text)
      return board.shown()
    }
    expect([found('120'), found('#99'), found(' OLD-Lease '), found('Web'), found('implement'), found('')]).toEqual([[1200], [99], [99], [100, 1200], [], SERVER_ORDER])
    board.keep('api')
    expect(board.shown()).toEqual([101, 99])
    expect(board.byId('slot-rows').querySelectorAll('[aria-pressed="true"]').map(button => button.getAttribute('data-keep'))).toEqual(['api', 'api'])
    board.keep('api')
    expect(board.shown()).toEqual(SERVER_ORDER)
    expect(board.dialogs).toEqual([])
  })

  it('find, the contour and the stage chip narrow together, and a folded group shows its matches and stays folded', () => {
    const board = opened(ROWS)
    const group = board.byId('slot-rows').querySelector('[data-task]')!
    board.find('slice')
    expect([board.shown(), board.groups(), group.hasAttribute('data-collapsed')]).toEqual([[101, 100], [GROUP], true])
    board.keep('web')
    expect(board.shown()).toEqual([100])
    board.find('')
    expect(board.shown()).toEqual([100, 1200])
    board.chip('#show-planned')
    expect(board.shown()).toEqual([100])
    board.chip('#show-all')
    board.find('old')
    expect([board.shown(), board.groups()]).toEqual([[], []])
    board.find('')
    board.keep('web')
    expect([board.shown(), board.groups(), group.hasAttribute('data-collapsed')]).toEqual([SERVER_ORDER, [GROUP], true])
  })

  it('the sort, the find and the contour survive a board update and load nothing', () => {
    const storage = new Map<string, string>()
    const board = opened(ROWS, storage)
    const field = board.byId('backlog-find')
    const loads = board.loads()
    board.sort('card')
    board.sort('card')
    board.keep('api')
    field.focus()
    board.find('s')
    board.scroller.scrollTop = 40
    expect(board.loads()).toBe(loads)
    expect(board.shown()).toEqual([101, 99])
    board.update([...ROWS, { id: 400, slug: 'late-slug', files: ['src/api/c.ts'] }, { id: 401, slug: 'late-page', files: ['src/web/c.ts'] }])
    expect(board.loads()).toBe(loads + 1)
    expect(board.shown()).toEqual([400, 101, 99])
    expect(board.heading('card').getAttribute('aria-sort')).toBe('descending')
    expect(board.byId('backlog-find')).toBe(field)
    expect([field.value, board.focused.active, board.scroller.scrollTop]).toEqual(['s', field, 40])
    expect(JSON.parse(storage.get(VIEW_KEY)!).tables).toEqual({ backlog: { sort: 'card', down: true, find: 's', keep: 'api' } })
    const reloaded = opened(ROWS, storage)
    expect([reloaded.shown(), reloaded.byId('backlog-find').value]).toEqual([[101, 99], 's'])
    board.sort('card')
    board.keep('api')
    board.find('')
    board.update(ROWS)
    expect([board.shown(), board.groups()]).toEqual([SERVER_ORDER, [GROUP]])
  })

  it('a row in focus keeps it when an update puts the sorted rows anew', () => {
    const board = opened(ROWS)
    board.sort('card')
    const row = board.byId('slot-rows').querySelector('[data-card="300"]')!
    row.focus()
    board.update(ROWS)
    expect(board.focused.active).toBe(row)
  })

  it('a stored view of another shape is left aside', () => {
    for (const tables of [{ backlog: { sort: 'nothing', down: 'yes', find: 5, keep: {} } }, { backlog: null }, { backlog: 'card' }, 'card'])
      expect(opened(ROWS, new Map([[VIEW_KEY, JSON.stringify({ tables })]])).shown()).toEqual(SERVER_ORDER)
  })

  it('a column with one value for all shown cards moves under the table and comes back when the values differ', () => {
    const board = opened(ROWS)
    expect(board.hiddenColumns()).toEqual(['path', 'gate', 'blocks'])
    expect(board.line()).toEqual(['path: cheap', 'gate: auto', 'blocks: —'])
    expect(board.byId('backlog-same').hasAttribute('hidden')).toBe(false)
    for (const row of board.byId('slot-rows').querySelectorAll('[data-card]'))
      expect(row.children.filter(cell => cell.hasAttribute('hidden')).map(cell => cell.getAttribute('data-col'))).toEqual(['path', 'gate', 'blocks'])
    board.sort('gate')
    expect(board.hiddenColumns()).toEqual(['path', 'blocks'])
    board.sort('gate')
    board.sort('gate')
    board.update(ROWS.map(row => row.id === 101 ? { ...row, gate: 'owner' } : row))
    expect(board.hiddenColumns()).toEqual(['path', 'blocks'])
    board.find('99')
    expect([board.shown(), board.hiddenColumns(), board.line()]).toEqual([[99], [], []])
    expect(board.byId('backlog-same').hasAttribute('hidden')).toBe(true)
  })

  it('the columns card and slug never move, and a cell that differs in its reason or its other modules stays', () => {
    const twins: Row[] = [{ id: 1, slug: 'same', files: ['src/api/a.ts'] }, { id: 2, slug: 'same', files: ['src/api/a.ts', 'src/api/b.ts', 'src/web/a.ts'], depends: '#1' }]
    const board = opened(twins)
    expect(board.hiddenColumns()).toEqual(['kind', 'size', 'path', 'gate', 'blocks'])
  })

  it('the contour in the line under the table still releases the filter, also when nothing is left to show', () => {
    const board = opened(ROWS)
    const released = (): void => board.click(board.byId('backlog-same').querySelector('[data-keep]')!)
    board.keep('api')
    expect(board.line()).toContain('contour: api')
    released()
    expect([board.shown(), board.hiddenColumns().includes('contour')]).toEqual([SERVER_ORDER, false])
    board.keep('api')
    board.update(ROWS.filter(row => !row.files.some(file => file.startsWith('src/api/'))))
    expect([board.shown(), board.line()]).toEqual([[], ['contour: api']])
    released()
    expect(board.shown()).toEqual([1200, 300])
  })

  it('the keys H and D open no window while the reader types in a field', () => {
    const board = opened(ROWS)
    for (const key of ['h', 'H', 'd', 'D'])
      board.key(key, board.byId('backlog-find'))
    expect(board.dialogs).toEqual([])
    board.key('h', board.byId('slot-rows'))
    expect(board.dialogs).toEqual(['opened'])
  })
})
