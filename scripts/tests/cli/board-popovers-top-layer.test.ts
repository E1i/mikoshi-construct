import type { MikoPanelParts } from '../../cli/board-page/miko-panel.js'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { afterAll, describe, expect, it } from 'vitest'
import { allowRule } from '../../../src/commands/attach/daemon-commands.js'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore.js'
import { daemonCatalog } from '../../cli/board-page/daemon-catalog.js'
import { mikoBay, mikoPanel, mikoTerminal, TERMINAL_ID } from '../../cli/board-page/miko-panel.js'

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
const SCRIPT = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/script.js'), 'utf8')
const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const PRESENCE = { model: null, core: null, status: null, handoffBytes: null, handoffTokens: null, shard: null, skills: [], crawlers: [] }
const PANEL: MikoPanelParts = { windows: [], bars: () => ({ ctx: '', spent: '' }), presence: PRESENCE, now: NOW, words: { role: 'FIXER', name: 'MIKO', plainTitle: '', tree: LORE.boardMikoTree }, opener: '', hint: '', idle: null }
const SKILL = 'browser-lab'
const PAGE_NAMES = { drill: 'drill', drillContent: 'drill-content', backlogScroll: 'backlog-scroll', viewKey: 'board-popovers-probe', round: {} }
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
  mkdirSync(path.join(root, '.claude/skills', SKILL), { recursive: true })
  writeFileSync(path.join(root, '.claude/skills', SKILL, 'SKILL.md'), `---\nname: ${SKILL}\ndaemon: ${DAEMON}\ndaemon-sketch: hex-iris\n---\n`)
  const commands = daemonCatalog(root, undefined, '').flatMap(entry => entry.commands)
  return mikoBay(root, [SKILL], LORE, existsSync, '', { allow: new Set(commands.map(allowRule)), excluded: new Set(commands) })
}

function probedBoard(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-popovers-top-layer-'))
  roots.push(root)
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
  writeFileSync(probe, page)
  return probe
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
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  closest(selector: string): FakeSlot | null {
    return selector === '[data-daemon-slot]' ? this : null
  }
}

type Fired = (event: Record<string, unknown>) => void

function scriptedPage(bays: Record<string, Bay>, scroll = { x: 0, y: 0 }) {
  const listeners = new Map<string, Fired[]>()
  const slots = Object.entries(bays).map(([name, bay]) => new FakeSlot(name, bay, new FakePane(200, 120)))
  const elsewhere = { dataset: {}, closest: () => null }
  const document = {
    body: { dataset: { written: '2026-12-08T12:00:00.000Z', tickMs: '' } },
    documentElement: { clientWidth: 1000, clientHeight: 600 },
    getElementById: (id: string) => id === 'drill' ? { open: false, addEventListener: () => {} } : null,
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector === '[data-daemon-slot]' ? slots : [],
    addEventListener: (type: string, listener: Fired) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
  }
  const context: Record<string, unknown> = { BOARD_NAMES: { drill: 'drill', backlog: 'backlog', viewKey: 'view', round: {} }, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '' }, addEventListener: () => {}, setTimeout: () => 0, Date, scrollX: scroll.x, scrollY: scroll.y }
  context.window = context
  vm.runInNewContext(SCRIPT, context)
  const fire = (type: string, event: Record<string, unknown>): void => listeners.get(type)!.forEach(listener => listener(event))
  const at = (name: string): FakeSlot => slots.find(slot => slot.dataset.daemonSlot === name)!
  return { at, fire, elsewhere }
}

describe('every board popover lives in the top layer', () => {
  it('the daemon hover card is a manual popover the page script raises into the top layer, and its style resets what the top layer gives a popover', () => {
    expect(STYLE).toMatch(/\.daemon-pane \{[^}]*margin: 0;[^}]*overflow: visible;[^}]*color: inherit;/)
    expect(STYLE).not.toContain('.svc:has(.daemon-slot[data-pop])')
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

  it.runIf(LAB_RUNS)('the daemon hover card is fully visible and topmost at its centre', async () => {
    const probe = probedBoard()
    const run = await lab('page', pathToFileURL(probe).href, '--profile', path.join(path.dirname(probe), 'profile'), '--viewport', VIEWPORT, '--wait', `[data-daemon-slot="${DAEMON}"]`, '--prefix', PROBE_PREFIX, '--for', SETTLE_MS)
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    expect(run.json.errors).toEqual([])
    const reading = readingOf(run)
    expect(reading).toMatchObject({ found: true, terminal: true, open: true })
    const { pane, viewport } = reading as Required<Reading>
    expect(pane.width).toBeGreaterThan(0)
    expect(pane.height).toBeGreaterThan(0)
    expect(pane.left).toBeGreaterThanOrEqual(0)
    expect(pane.top).toBeGreaterThanOrEqual(0)
    expect(pane.right).toBeLessThanOrEqual(viewport.width)
    expect(pane.bottom).toBeLessThanOrEqual(viewport.height)
    expect(reading.topmost).toBe(true)
  }, 2 * LAB_RUN_MS)
})
