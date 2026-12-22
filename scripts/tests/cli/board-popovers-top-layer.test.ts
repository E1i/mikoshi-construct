import type { MikoPanelParts } from '../../cli/board-page/miko-panel.js'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { afterAll, describe, expect, it } from 'vitest'
import { allowRule } from '../../../src/commands/attach/daemon-commands.js'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { daemonCatalog } from '../../cli/board-page/daemon-catalog.js'
import { mikoBay, mikoPanel, mikoTerminal, TERMINAL_ID } from '../../cli/board-page/miko-panel.js'
import { POPOVER_PLACEMENT_SCRIPT } from '../../cli/board-page/popover-placement.js'

const LAB = path.resolve(import.meta.dirname, '../../construct/browser-lab.mjs')
const LAB_CACHE = path.join(homedir(), '.construct', 'browser-lab', 'npm-cache')
const LAB_RUNS = process.env.BROWSER_LAB === '1' || (existsSync(LAB_CACHE) && process.env.SANDBOX_RUNTIME === undefined)
const LAB_RUN_MS = 90_000
const NOW = '2026-12-08T12:00:00.000Z'
const DAEMON = 'BROWSER_LAB'
const PROBE_PREFIX = 'POPOVER-PROBE:'
const PROBE_FILE = 'popover-probe.html'
const VIEWPORT = '1280x720'
const SETTLE_MS = '3000'
const SCRIPT = `${readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/script.js'), 'utf8')}\n${POPOVER_PLACEMENT_SCRIPT}`
const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const PAGE_DIR = path.resolve(import.meta.dirname, '../../cli/board-page')
const RENDERERS = [path.resolve(PAGE_DIR, '../board-page.ts'), ...readdirSync(PAGE_DIR).filter(name => /\.(?:ts|js)$/.test(name)).map(name => path.join(PAGE_DIR, name))]
const PANE_BLOCK = /\n\.daemon-pane \{([^}]*)\}/.exec(STYLE)![1]!
const PRESENCE = { model: null, core: null, status: null, handoffBytes: null, handoffTokens: null, shard: null, skills: [], crawlers: [] }
const PANEL: MikoPanelParts = { windows: [], bars: () => ({ ctx: '', spent: '' }), presence: PRESENCE, now: NOW, words: { role: 'FIXER', name: 'MIKO', plainTitle: '', tree: LORE.boardMikoTree }, opener: '', hint: '', idle: null }
const SKILL = 'browser-lab'
const PAGE_NAMES = { drill: 'drill', drillContent: 'drill-content', backlogScroll: 'backlog-scroll', viewKey: 'board-popovers-probe', round: {} }
const SKILL_DESCRIPTION = 'Bring up a real browser lab to observe a browser extension, a page or a UI whose result cannot be read from code, with scripts/construct/browser-lab.mjs.'
const ROWS_ABOVE = ['ADAPTER_A', 'ADAPTER_B', 'ADAPTER_C']
const MUTATIONS = ['amo', 'chrome', 'edge', 'firefox', 'opera', 'safari']
const STACKING_BEFORE_THE_TOP_LAYER = `
.daemon-pane { z-index: 30; }
.svc:has(.daemon-slot[data-pop]) { z-index: 5; }
.dtree summary:has(.daemon-slot[data-pop]) { position: relative; z-index: 40; }`
const NO_TOP_LAYER_SCRIPT = '<script>delete HTMLElement.prototype.togglePopover</script>'
const roots: string[] = []

afterAll(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Box { left: number, top: number, right: number, bottom: number, width: number, height: number }
interface Reading { found: boolean, terminal?: boolean, pane?: Box, viewport?: { width: number, height: number }, topmost?: boolean, open?: boolean }
interface LabRun { status: number | null, json: { errors?: string[], console?: { text: string }[] }, stderr: string }

async function lab(...argv: string[]): Promise<LabRun> {
  const child = spawn(process.execPath, [LAB, ...argv], { timeout: LAB_RUN_MS - 5000 })
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  let [stdout, stderr] = ['', '']
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk
  })
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
  })
  const status = await new Promise<number | null>(resolve => child.once('close', resolve))
  return { status, json: stdout.trim() === '' ? {} : JSON.parse(stdout) as LabRun['json'], stderr }
}

function hoverProbe(): string {
  return `<script>(() => {
  const report = reading => console.log(${JSON.stringify(PROBE_PREFIX)} + JSON.stringify(reading))
  const started = Date.now()
  const measure = (slot) => {
    const pane = document.getElementById('daemon-pane-${DAEMON}')
    const box = pane.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    const viewport = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }
    report({ found: true, terminal: Boolean(document.getElementById(${JSON.stringify(TERMINAL_ID)})), pane: { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height }, viewport, topmost: hit !== null && pane.contains(hit), open: slot.hasAttribute('data-pop') })
  }
  const hover = () => {
    const slot = document.querySelector('[data-daemon-slot="${DAEMON}"]')
    if (slot === null)
      return Date.now() - started < 8000 ? setTimeout(hover, 50) : report({ found: false })
    const at = slot.getBoundingClientRect()
    slot.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2 }))
    requestAnimationFrame(() => requestAnimationFrame(() => measure(slot)))
  }
  hover()
})()</script>`
}

function daemonBay(root: string): MikoPanelParts['bay'] {
  for (const [skill, daemon] of [...ROWS_ABOVE.map(name => [name.toLowerCase(), name]), [SKILL, DAEMON]] as [string, string][]) {
    mkdirSync(path.join(root, '.claude/skills', skill), { recursive: true })
    writeFileSync(path.join(root, '.claude/skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: ${SKILL_DESCRIPTION}\ndaemon: ${daemon}\ndaemon-sketch: hex-iris\n---\n`)
  }
  for (const mutation of MUTATIONS) {
    mkdirSync(path.join(root, '.construct/daemon', mutation), { recursive: true })
    writeFileSync(path.join(root, '.construct/daemon', mutation, 'adapter.json'), '{}')
  }
  const commands = daemonCatalog(root, undefined, '').flatMap(entry => entry.commands)
  return { ...mikoBay(root, [SKILL], LORE, existsSync, '', { allow: new Set(commands.map(allowRule)), excluded: new Set(commands) }, []), config: undefined }
}

function mkdtempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-popovers-top-layer-'))
  roots.push(root)
  return root
}

function withoutTheTopLayer(page: string): string {
  return page.replaceAll(' popover="manual"', '').replace('</style></head>', () => `${STACKING_BEFORE_THE_TOP_LAYER}</style>${NO_TOP_LAYER_SCRIPT}</head>`)
}

function probedBoard(shown: (page: string) => string = page => page): string {
  const root = mkdtempRoot()
  const panel = mikoPanel({ ...PANEL, bay: daemonBay(root), terminal: mikoTerminal(root, PLAIN_LORE.boardTerminal, 'construct board --terminal 0') })
  const page = [
    '<!doctype html>',
    `<html lang="en"><head><meta charset="utf-8"><style>${STYLE}</style></head>`,
    `<body data-written="${NOW}" data-tick-ms="">`,
    `<section class="panel bevel" id="slot-services"><div class="svc-wrap" data-svc-wrap><div class="svc-grid"></div></div>\n${panel}\n</section>`,
    `<dialog class="drill bevel" id="${PAGE_NAMES.drill}"><div class="drill-wrap" id="${PAGE_NAMES.drillContent}"></div></dialog>`,
    `<script>window.BOARD_NAMES = ${JSON.stringify(PAGE_NAMES)};\n${SCRIPT}</script>`,
    hoverProbe(),
    '</body></html>',
  ].join('\n')
  const probe = path.join(root, PROBE_FILE)
  writeFileSync(probe, shown(page))
  return probe
}

async function readingIn(probe: string): Promise<Reading> {
  const run = await lab('page', pathToFileURL(probe).href, '--profile', path.join(path.dirname(probe), 'profile'), '--viewport', VIEWPORT, '--wait', `[data-daemon-slot="${DAEMON}"]`, '--prefix', PROBE_PREFIX, '--for', SETTLE_MS)
  expect(run.stderr).toBe('')
  expect(run.status).toBe(0)
  expect(run.json.errors).toEqual([])
  return readingOf(run)
}

function readingOf(run: LabRun): Reading {
  const line = (run.json.console ?? []).map(message => message.text).find(text => text.startsWith(PROBE_PREFIX))
  return line === undefined ? { found: false } : JSON.parse(line.slice(PROBE_PREFIX.length)) as Reading
}

interface Bay { left: number, top: number, bottom: number }

class FakePane {
  open = false
  readonly style: Record<string, string> = {}
  readonly dataset = {}
  constructor(readonly offsetWidth: number, readonly offsetHeight: number) {}
  togglePopover(force: boolean): boolean {
    this.open = force
    return this.open
  }

  closest(): null {
    return null
  }
}

class FakeSlot {
  readonly attributes = new Set<string>()
  readonly dataset: Record<string, string>
  changed: (name: string) => void = () => {}
  constructor(name: string, private readonly bay: Bay, readonly pane: FakePane) {
    this.dataset = { daemonSlot: name }
  }

  getBoundingClientRect(): Bay {
    return this.bay
  }

  querySelector(selector: string): FakePane | null {
    return selector === '[data-daemon-pane]' ? this.pane : null
  }

  setAttribute(name: string): void {
    this.attributes.add(name)
    this.changed(name)
  }

  removeAttribute(name: string): void {
    if (this.attributes.delete(name))
      this.changed(name)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  closest(selector: string): FakeSlot | null {
    return selector === '[data-daemon-slot]' ? this : null
  }
}

type Fired = (event: Record<string, unknown>) => void
type Observed = (records: { target: FakeSlot }[]) => void

interface Listening { listener: Fired, capture: boolean }

function scriptedPage(bays: Record<string, Bay>, scroll = { x: 0, y: 0 }, viewport = { width: 1000, height: 600 }) {
  const listeners = new Map<string, Listening[]>()
  const windowListeners = new Map<string, Fired[]>()
  const slots = Object.entries(bays).map(([name, bay]) => new FakeSlot(name, bay, new FakePane(200, 120)))
  const elsewhere = { dataset: {}, closest: () => null }
  const document = {
    body: { dataset: { written: '2026-12-08T12:00:00.000Z', tickMs: '' } },
    documentElement: { clientWidth: viewport.width, clientHeight: viewport.height },
    getElementById: (id: string) => id === 'drill' ? { open: false, addEventListener: () => {} } : null,
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector === '[data-daemon-slot]' ? slots : selector === '[data-daemon-slot][data-pop]' ? slots.filter(slot => slot.hasAttribute('data-pop')) : [],
    addEventListener: (type: string, listener: Fired, capture?: unknown) => listeners.set(type, [...listeners.get(type) ?? [], { listener, capture: capture === true }]),
  }
  const onWindow = (type: string, listener: Fired): void => {
    windowListeners.set(type, [...windowListeners.get(type) ?? [], listener])
  }
  class FakeObserver {
    constructor(private readonly observed: Observed) {}
    observe(_root: unknown, { attributeFilter, subtree = false }: { attributeFilter: string[], subtree?: boolean }): void {
      if (!subtree)
        return
      slots.forEach((slot) => {
        slot.changed = name => attributeFilter.includes(name) && this.observed([{ target: slot }])
      })
    }
  }
  const context: Record<string, unknown> = { MutationObserver: FakeObserver, BOARD_NAMES: { drill: 'drill', backlog: 'backlog', viewKey: 'view', round: {} }, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '' }, addEventListener: onWindow, setTimeout: () => 0, Date, scrollX: scroll.x, scrollY: scroll.y }
  context.window = context
  vm.runInNewContext(SCRIPT, context)
  const fire = (type: string, event: Record<string, unknown>): void => listeners.get(type)!.forEach(({ listener }) => listener(event))
  const scrollInsidePanel = (): void => (listeners.get('scroll') ?? []).filter(({ capture }) => capture).forEach(({ listener }) => listener({}))
  const resize = (): void => (windowListeners.get('resize') ?? []).forEach(listener => listener({}))
  const at = (name: string): FakeSlot => slots.find(slot => slot.dataset.daemonSlot === name)!
  return { at, fire, scrollInsidePanel, resize, elsewhere }
}

describe('every board popover lives in the top layer', () => {
  it('the daemon hover card is a manual popover the page script raises into the top layer, and its style resets what the top layer gives a popover', () => {
    expect(STYLE).toMatch(/\.daemon-pane \{[^}]*margin: 0;[^}]*overflow: visible;[^}]*color: inherit;/)
    expect(STYLE).not.toContain('.svc:has(.daemon-slot[data-pop])')
  })

  it('the card is placed only by the top layer: no stacking order of its own and none lent by a row that holds an open card', () => {
    expect(PANE_BLOCK).not.toContain('z-index')
    expect(STYLE.split('\n').filter(line => line.includes('[data-pop]') && line.includes('z-index'))).toEqual([])
  })

  it('the card takes its block size from its content, between an inset at its start and none at its end', () => {
    expect(PANE_BLOCK).toContain('inset-block: calc(100% + 6px) auto;')
    expect(PANE_BLOCK).toContain('inset-inline: 0 auto;')
    expect(PANE_BLOCK).not.toMatch(/(?:^|[\s;])(?:block-size|height):/)
  })

  it('every tooltip a board renderer writes is a popover, so a new hover card cannot open inside a panel', () => {
    const tooltips = RENDERERS.flatMap(file => readFileSync(file, 'utf8').match(/<[a-z][^<>]*role="tooltip"[^<>]*>/g) ?? [])
    expect(tooltips.length).toBeGreaterThan(0)
    expect(tooltips.filter(tag => !tag.includes('popover='))).toEqual([])
    const rendered = mikoPanel({ ...PANEL, bay: daemonBay(mkdtempRoot()) }).match(/<[a-z][^<>]*role="tooltip"[^<>]*>/g) ?? []
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.filter(tag => !tag.includes('popover="manual"'))).toEqual([])
  })

  it('a hover raises the card into the top layer below its bay, and leaving closes it', () => {
    const page = scriptedPage({ LAB: { left: 100, top: 50, bottom: 106 } }, { x: 3, y: 40 })
    const lab = page.at('LAB')
    page.fire('mouseover', { target: lab })
    expect(lab.pane.open).toBe(true)
    expect(lab.pane.style).toEqual({ insetBlockStart: '152px', insetInlineStart: '103px' })
    page.fire('mouseover', { target: lab })
    expect(lab.pane.open).toBe(true)
    page.fire('mouseover', { target: page.elsewhere })
    expect(lab.pane.open).toBe(false)
  })

  it('a card with no room below its bay opens above it, and a card past the right edge is pulled back inside', () => {
    const page = scriptedPage({ LOW: { left: 950, top: 500, bottom: 556 }, TIGHT: { left: 10, top: 20, bottom: 520 } })
    page.fire('focusin', { target: page.at('LOW') })
    expect(page.at('LOW').pane.style).toEqual({ insetBlockStart: '374px', insetInlineStart: '800px' })
    page.fire('focusin', { target: page.at('TIGHT') })
    expect(page.at('LOW').pane.open).toBe(false)
    expect(page.at('TIGHT').pane.style).toEqual({ insetBlockStart: '0px', insetInlineStart: '10px' })
  })

  it('a scroll places an open card again from where its bay is now, and does nothing while none is open', () => {
    const bay = { left: 100, top: 50, bottom: 106 }
    const page = scriptedPage({ LAB: bay })
    const lab = page.at('LAB')
    page.fire('scroll', {})
    expect(lab.pane.style).toEqual({})
    page.fire('mouseover', { target: lab })
    Object.assign(bay, { top: 10, bottom: 66 })
    page.fire('scroll', {})
    expect(lab.pane.style.insetBlockStart).toBe('72px')
  })

  it('a scroll inside a panel scroller, which does not bubble, places the open card again', () => {
    const bay = { left: 100, top: 50, bottom: 106 }
    const page = scriptedPage({ LAB: bay })
    const lab = page.at('LAB')
    page.fire('mouseover', { target: lab })
    Object.assign(bay, { top: 20, bottom: 76 })
    page.scrollInsidePanel()
    expect(lab.pane.style.insetBlockStart).toBe('82px')
  })

  it('a resize places the open card again from where its bay is now', () => {
    const bay = { left: 100, top: 50, bottom: 106 }
    const page = scriptedPage({ LAB: bay })
    const lab = page.at('LAB')
    page.fire('mouseover', { target: lab })
    Object.assign(bay, { left: 40, top: 30, bottom: 86 })
    page.resize()
    expect(lab.pane.style).toEqual({ insetBlockStart: '92px', insetInlineStart: '40px' })
  })

  it('a card whose bay starts left of the window, or that is wider than the window, starts at its left edge', () => {
    const page = scriptedPage({ LEFT: { left: -30, top: 50, bottom: 106 } })
    page.fire('mouseover', { target: page.at('LEFT') })
    expect(page.at('LEFT').pane.style.insetInlineStart).toBe('0px')
    const narrow = scriptedPage({ WIDE: { left: 20, top: 50, bottom: 106 } }, { x: 0, y: 0 }, { width: 150, height: 600 })
    narrow.fire('mouseover', { target: narrow.at('WIDE') })
    expect(narrow.at('WIDE').pane.style.insetInlineStart).toBe('0px')
  })

  it('a card that fits exactly between its bay and the bottom of the window opens below the bay', () => {
    const page = scriptedPage({ EDGE: { left: 100, top: 418, bottom: 474 } })
    page.fire('mouseover', { target: page.at('EDGE') })
    expect(page.at('EDGE').pane.style.insetBlockStart).toBe('480px')
  })

  it.runIf(LAB_RUNS)('the daemon hover card is fully visible and topmost at its centre', async () => {
    const reading = await readingIn(probedBoard())
    expect(reading).toMatchObject({ found: true, terminal: true, open: true })
    const { pane, viewport } = reading as Required<Reading>
    expect(pane.width).toBeGreaterThan(0)
    expect(pane.height).toBeGreaterThan(0)
    expect(pane.left).toBeGreaterThanOrEqual(0)
    expect(pane.top).toBeGreaterThanOrEqual(0)
    expect(pane.right).toBeLessThanOrEqual(viewport.width)
    expect(pane.bottom).toBeLessThan(viewport.height)
    expect(reading.topmost).toBe(true)
  }, 2 * LAB_RUN_MS)

  it.runIf(LAB_RUNS)('the same board without the top layer opens the card under the Miko terminal panel', async () => {
    expect(await readingIn(probedBoard(withoutTheTopLayer))).toMatchObject({ found: true, terminal: true, open: true, topmost: false })
  }, 2 * LAB_RUN_MS)
})
