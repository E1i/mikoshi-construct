import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { CLOSE_MARK } from '../../../src/commands/board/pty.js'
import { ALIVE_MARK, SHELL_EXIT_CODE, SHELL_PATH, SHELL_TAKEN_CODE, TERMINAL_PROTOCOL, TOKEN_PARAMETER, XTERM_ROUTES } from '../../../src/commands/board/server.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { ALIVE_PREFIX, CLOSE_PREFIX, EXIT_CLOSE_CODE, LINK_SILENCE_MS, mikoPanel, mikoTerminal, REASON_MARK, RECONNECT_DELAYS_MS, RESIZE_PREFIX, TAKEN_CLOSE_CODE, TERMINAL_CLOSE, TERMINAL_ID, TERMINAL_NAMES, TERMINAL_SCRIPT, TERMINAL_SHELLS_KEY, TERMINAL_TOKEN_KEY, TERMINAL_TREE, terminalBlock, XTERM_ASSETS } from '../../cli/board-page/miko-panel.js'
import { PAGE_SCRIPTS as SCRIPT } from '../../cli/board-page/page-scripts.js'

import { constructCommand } from '../../core/command-registry/owner-commands.js'

const BOARD_PAGE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page.ts'), 'utf8')
const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const FOLDER = 'vedeti-memorial'
const START = 'construct board'
const OFFLINE = PLAIN_LORE.boardTerminal.offline(START)
const TERMINAL = mikoTerminal(`/work/${FOLDER}`, PLAIN_LORE.boardTerminal, START)
const NEEDS_PTY = PLAIN_LORE.boardTerminal.needsPty(PLAIN_LORE.boardTerminal.ptyInstall)
const ORIGIN = 'http://127.0.0.1:4100'
const SERVED = { protocol: 'http:', origin: ORIGIN, pathname: '/board.html', search: `?${TOKEN_PARAMETER}=t`, hash: '#filter-live' }
const ON_DISK = { protocol: 'file:', origin: 'null', pathname: '/Users/owner/.construct/bus/board.html', search: '', hash: '' }
const ATTRIBUTE = /^\[data-([a-z-]+)\]$/
const SHELL_OPENED = 200
const NO_PTY = 501
const SCREEN = { width: 640, height: 320 }
const CELL = { width: 8, height: 16 }
const RESIZE = JSON.parse(`"${RESIZE_PREFIX}"`) as string
const DROPPED = { code: 1006, reason: '' }

function datasetKey(attribute: string): string {
  return attribute.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

class Element {
  readonly dataset: Record<string, string>
  readonly tagName: string
  readonly children: Element[] = []
  readonly attributes = new Map<string, string>()
  parent: Element | null = null
  textContent = ''
  title = ''
  open = true
  clientWidth = SCREEN.width
  clientHeight = SCREEN.height
  hidden = false
  className = ''
  src = ''
  href = ''
  rel = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(tag: string, dataset: Record<string, string> = {}) {
    this.tagName = tag.toUpperCase()
    this.dataset = { ...dataset }
  }

  append(child: Element): Element {
    child.parent = this
    this.children.push(child)
    return child
  }

  appendChild(child: Element): Element {
    return this.append(child)
  }

  before(sibling: Element): void {
    const parent = this.parent!
    sibling.parent = parent
    parent.children.splice(parent.children.indexOf(this), 0, sibling)
  }

  remove(): void {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1)
  }

  matches(selector: string): boolean {
    if (selector.startsWith('.'))
      return this.className === selector.slice(1)
    const attribute = ATTRIBUTE.exec(selector)
    return attribute !== null && datasetKey(attribute[1]!) in this.dataset
  }

  closest(selector: string): Element | null {
    return this.matches(selector) ? this : this.parent?.closest(selector) ?? null
  }

  querySelector(selector: string): Element | null {
    for (const child of this.children) {
      const found = child.matches(selector) ? child : child.querySelector(selector)
      if (found !== null)
        return found
    }
    return null
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  toggleAttribute(name: string, on: boolean): void {
    if (on)
      this.attributes.set(name, '')
    else
      this.attributes.delete(name)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  addEventListener(): void {}
}

type Listener = (event: Record<string, unknown>) => void

class FakeSocket {
  readonly sent: string[] = []
  readyState = 1
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code: number, reason: string }) => void) | null = null
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    this.closed = true
  }
}

interface Size { cols: number, rows: number }

class FakeTerminal {
  cols = 80
  rows = 24
  element: Element | null = null
  private readonly inputs: ((data: string) => void)[] = []
  private readonly resizes: ((size: Size) => void)[] = []
  constructor(private readonly written: string[]) {}

  loadAddon(addon: { activate: (terminal: FakeTerminal) => void }): void {
    addon.activate(this)
  }

  open(screen: Element): void {
    this.element = screen
  }

  write(data: string): void {
    this.written.push(data)
  }

  onData(listener: (data: string) => void): void {
    this.inputs.push(listener)
  }

  onResize(listener: (size: Size) => void): void {
    this.resizes.push(listener)
  }

  resize(cols: number, rows: number): void {
    if (cols === this.cols && rows === this.rows)
      return
    Object.assign(this, { cols, rows })
    this.resizes.forEach(listener => listener({ cols, rows }))
  }

  type(data: string): void {
    this.inputs.forEach(listener => listener(data))
  }

  focus(): void {}
}

class FakeFitAddon {
  private terminal: FakeTerminal | null = null
  activate(terminal: FakeTerminal): void {
    this.terminal = terminal
  }

  fit(): void {
    const screen = this.terminal!.element!
    this.terminal!.resize(Math.max(2, Math.floor(screen.clientWidth / CELL.width)), Math.max(1, Math.floor(screen.clientHeight / CELL.height)))
  }
}

type PageLocation = typeof SERVED

function board(location: PageLocation, status: number, stored: Map<string, string> | null = null) {
  const listeners = new Map<string, { listener: Listener, capture: boolean }[]>()
  const head = new Element('head')
  const { link } = PLAIN_LORE.boardTerminal
  const block = new Element('div', { terminal: '', folder: FOLDER, needsPty: NEEDS_PTY, unreachable: PLAIN_LORE.boardTerminal.unreachable(START), shellFailed: PLAIN_LORE.boardTerminal.shellFailed(REASON_MARK), xtermMissing: PLAIN_LORE.boardTerminal.xtermMissing, offline: OFFLINE, linkLive: link.live, linkReconnecting: link.reconnecting, linkLost: link.lost(REASON_MARK), linkUnanswered: link.unanswered, linkTaken: link.taken, closeTitle: PLAIN_LORE.boardTerminal.closeTab })
  const fold = new Element('details', { tree: TERMINAL_TREE, terminalFold: '' })
  fold.setAttribute('data-terminal-fold', '')
  fold.append(block)
  const main = block.append(new Element('div'))
  const tabs = main.append(new Element('div', { terminalTabs: '' }))
  const add = tabs.append(new Element('span', { terminalAdd: '' }))
  const off = main.append(new Element('div', { terminalOff: '' }))
  const why = off.append(new Element('span', { terminalWhy: '' }))
  main.append(new Element('div', { terminalScreens: '' }))
  const fetched: { url: string, init: Record<string, unknown> }[] = []
  const sockets: (FakeSocket & { protocols?: string[] })[] = []
  const written: string[] = []
  const terminals: FakeTerminal[] = []
  class Terminal extends FakeTerminal {
    constructor() {
      super(written)
      terminals.push(this)
    }
  }
  const observers: { callback: () => void, observed: Element[], disconnected: boolean }[] = []
  class ResizeObserver {
    private readonly entry: { callback: () => void, observed: Element[], disconnected: boolean }
    constructor(callback: () => void) {
      this.entry = { callback, observed: [], disconnected: false }
      observers.push(this.entry)
    }

    observe(target: Element): void {
      this.entry.observed.push(target)
    }

    disconnect(): void {
      this.entry.disconnected = true
    }
  }
  const timers: { run: () => void, ms: number, cancelled: boolean }[] = []
  const mutated: (() => void)[] = []
  const setTimeout = (run: () => void, ms: number) => timers.push({ run, ms, cancelled: false })
  const clearTimeout = (handle: number) => {
    if (timers[handle - 1])
      timers[handle - 1]!.cancelled = true
  }
  const elapse = (ms: number) => {
    const due = timers.filter(timer => !timer.cancelled && timer.ms === ms)
    due.forEach((timer) => {
      timer.cancelled = true
      timer.run()
    })
    return due.length
  }
  const document = {
    head,
    documentElement: new Element('html'),
    fonts: { add: () => {} },
    body: { dataset: { written: '2026-12-07T12:00:00.000Z', tickMs: '' } },
    getElementById: () => new Element('dialog'),
    querySelector: () => null,
    querySelectorAll: () => stored !== null && !block.hasAttribute('data-terminal-served') ? [block] : [],
    createElement: (tag: string) => new Element(tag),
    addEventListener: (type: string, listener: Listener, capture = false) => listeners.set(type, [...listeners.get(type) ?? [], { listener, capture }]),
  }
  const names = { drill: 'drill', drillContent: 'drillContent', dialogPrefix: 'dialog-', backlog: 'backlog', viewKey: 'view', round: {}, xterm: XTERM_ROUTES, terminal: TERMINAL_NAMES }
  const shown = { ...location }
  const history = { state: null, replaceState: (_state: unknown, _title: string, url: string) => {
    const next = new URL(url, `${ORIGIN}/`)
    Object.assign(shown, { pathname: next.pathname, search: next.search, hash: next.hash })
  } }
  const context: Record<string, unknown> = {
    BOARD_NAMES: names,
    document,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    FontFace: class {
      async load(): Promise<void> {}
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    MutationObserver: class {
      constructor(callback: () => void) {
        mutated.push(callback)
      }

      observe(): void {}
    },
    ...(stored === null ? {} : { sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) } }),
    location: shown,
    history,
    URLSearchParams,
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    ResizeObserver,
    Date,
    Promise,
    fetch: async (url: string, init: Record<string, unknown>) => {
      fetched.push({ url, init })
      return { status, ok: status === SHELL_OPENED, json: async () => ({ shell: 'opened', id: 'shell-1' }) }
    },
    WebSocket: class extends FakeSocket {
      constructor(url: string, readonly protocols: string[]) {
        super(url)
        sockets.push(this)
      }
    },
  }
  context.window = context
  vm.runInNewContext(`${SCRIPT}\n${TERMINAL_SCRIPT}`, context)
  const bubbled: Element[] = []
  document.addEventListener('click', event => bubbled.push(event.target as Element))
  const dispatch = (type: string, event: Record<string, unknown>) => {
    let stopped = false
    const passed = { ...event, stopPropagation: () => {
      stopped = true
    } }
    for (const phase of [true, false]) {
      for (const { listener, capture } of listeners.get(type) ?? []) {
        if (capture === phase && !(stopped && !phase))
          listener(passed)
      }
    }
  }
  const click = async (target: Element): Promise<void> => {
    dispatch('pointerdown', { target, pointerType: 'mouse' })
    dispatch('click', { target })
    await new Promise(resolve => setImmediate(resolve))
  }
  const scripts = () => head.children.filter(child => child.tagName === 'SCRIPT')
  const loaded = async () => {
    context.Terminal = Terminal
    context.FitAddon = { FitAddon: FakeFitAddon }
    scripts().forEach(script => script.onload?.())
    await new Promise(resolve => setImmediate(resolve))
  }
  const toggle = (open: boolean) => {
    fold.open = open
    dispatch('toggle', { target: fold })
  }
  const screens = () => main.children[2]!.children
  return { click, add, block, tabs, why, fetched, sockets, scripts, loaded, head, written, bubbled, shown, terminals, observers, elapse, toggle, screens, timers, mutated }
}

describe('the Miko block draws the terminal as the mockup does', () => {
  const html = terminalBlock(TERMINAL)

  it('keeps only "open the live board" in the tab strip of the file, «+» for the live page, and the dim NO SHELL plate with the offline line', () => {
    expect(html).toMatch(/^<details class="ttree" open data-tree="miko-terminal" data-terminal-fold><summary><span class="head-t">TERMINAL<\/span><\/summary><div class="tty2 tty bevel" id="miko-terminal" data-terminal /)
    expect(html).toMatch(/<\/div><\/details>$/)
    expect(html).toContain('<div class="tty-main"><div class="tty-bar" data-terminal-tabs><span class="add" role="button" tabindex="0" title="open the live board" data-terminal-add data-live-add="+">open the live board</span></div>')
    expect(html).not.toContain('class="tab"')
    expect(html).toContain(`<div class="tty-off" data-terminal-off><span class="flatline-stamp">NO SHELL</span><span data-terminal-why>${OFFLINE}</span></div>`)
    expect(html).toContain('data-live-why="no terminal is running · hit + to launch a new terminal" data-live-title="new terminal"')
  })

  it('names the folder a new tab takes, the node-pty install line and the server start line', () => {
    expect(TERMINAL.folder).toBe(FOLDER)
    expect(mikoTerminal('/', PLAIN_LORE.boardTerminal, START).folder).toBe('/')
    expect(html).toContain(`data-folder="${FOLDER}"`)
    expect(html).toContain(`data-needs-pty="the terminal needs node-pty · install it: ${PLAIN_LORE.boardTerminal.ptyInstall}"`)
    expect(html).toContain(`data-unreachable="the terminal server is not reachable · start it with ${START}"`)
    expect(html).toContain(`data-offline="${OFFLINE}"`)
  })

  it('carries a HELP of construct say examples only, and no button of its own beside «+»', () => {
    const help = /<div class="help"><span class="help-head">HELP<\/span><dl>(.*)<\/dl><\/div>/.exec(html)![1]!
    const lines = [...help.matchAll(/<dd>([^<]*)/g)].map(match => match[1]!.replaceAll('&quot;', '"'))
    expect([...help.matchAll(/<dt>([^<]*)<\/dt>/g)].map(match => match[1])).toEqual(['say', 'answer a wait', 'give a shard', 'launch · decide'])
    expect(lines.every(line => line.startsWith(`${constructCommand('say')} "`))).toBe(true)
    expect(html.match(/role="button"/g)).toHaveLength(1)
    expect(html).not.toContain('<button')
  })

  it('sits inside the Miko block, after the tree', () => {
    const panel = mikoPanel({ windows: [], bars: () => ({ ctx: '', spent: '' }), presence: { model: null, core: null, status: null, handoffBytes: null, handoffTokens: null, shard: null, skills: [], crawlers: [] }, now: '2026-12-07T12:00:00.000Z', words: { role: 'FIXER', name: 'MIKO', plainTitle: '', tree: PLAIN_LORE.boardMikoTree }, opener: '', hint: '', idle: null, terminal: TERMINAL })
    expect(panel).toMatch(new RegExp(`^<div class="svc bevel" data-role="window" data-strip><div class="mtree miko-tree">.*<div class="tty2 tty bevel" id="${TERMINAL_ID}"`))
  })
})

describe('the page loads no xterm script until a shell is opened', () => {
  it('ships a page with no xterm script or stylesheet tag, and inlines the terminal client after the page script', () => {
    expect(BOARD_PAGE).not.toMatch(/<script[^>]*src=/)
    expect(BOARD_PAGE).not.toMatch(/<link[^>]*xterm/)
    expect(BOARD_PAGE).toMatch(/\$\{PAGE_SCRIPTS\}\\n\$\{TERMINAL_SCRIPT\}/)
    expect(TERMINAL_SCRIPT.match(/createElement\('script'\)/g)).toHaveLength(1)
    expect(JSON.parse(`"${RESIZE_PREFIX}"`)).toBe('\u0000resize:')
    expect(JSON.parse(`"${ALIVE_PREFIX}"`)).toBe(ALIVE_MARK)
    expect(EXIT_CLOSE_CODE).toBe(SHELL_EXIT_CODE)
    expect(TAKEN_CLOSE_CODE).toBe(SHELL_TAKEN_CODE)
    expect(JSON.parse(`"${CLOSE_PREFIX}"`)).toBe(CLOSE_MARK)
  })

  it('names the same-origin shell, its subprotocol and the token parameter of the terminal server, and the xterm routes it serves', () => {
    expect(TERMINAL_NAMES).toEqual({ shell: SHELL_PATH, protocol: TERMINAL_PROTOCOL, tokenParameter: TOKEN_PARAMETER, tokenKey: TERMINAL_TOKEN_KEY, shellsKey: TERMINAL_SHELLS_KEY })
    expect(BOARD_PAGE).toContain('xterm: XTERM_ASSETS, terminal: TERMINAL_NAMES,')
    expect(XTERM_ASSETS).toBe(XTERM_ROUTES)
  })

  it('names the start line and loads nothing when the page is opened from disk, or served without the token', async () => {
    const tokenless = board({ ...SERVED, search: '' }, SHELL_OPENED)
    await tokenless.click(tokenless.add)
    expect(tokenless.why.textContent).toBe(OFFLINE)
    expect(tokenless.fetched).toEqual([])
    const page = board(ON_DISK, SHELL_OPENED)
    await page.click(page.add)
    expect(page.why.textContent).toBe(OFFLINE)
    expect(page.fetched).toEqual([])
    expect(page.scripts()).toEqual([])
  })

  it('names the install line and loads nothing when the server has no node-pty', async () => {
    const page = board(SERVED, NO_PTY)
    await page.click(page.add)
    expect(page.fetched).toEqual([{ url: `${ORIGIN}${SHELL_PATH}`, init: { method: 'POST', headers: { authorization: 'Bearer t' } } }])
    expect(page.why.textContent).toBe(NEEDS_PTY)
    expect(page.scripts()).toEqual([])
  })

  it('keeps a click inside the terminal from the board\'s own handlers, and lets every other click through', async () => {
    const page = board(ON_DISK, SHELL_OPENED)
    await page.click(page.why)
    await page.click(page.add)
    expect(page.bubbled).toEqual([])
    const outside = new Element('span')
    await page.click(outside)
    expect(page.bubbled).toEqual([outside])
  })

  it('takes the token off the address it was opened at, and keeps the filter', () => {
    const page = board(SERVED, SHELL_OPENED)
    expect(page.shown).toMatchObject({ pathname: '/board.html', search: '', hash: '#filter-live' })
  })

  it('loads xterm from the server once a shell is opened, then adds a tab named by the folder before «+» and opens its socket with the token as a subprotocol', async () => {
    const page = board(SERVED, SHELL_OPENED)
    await page.click(page.add)
    expect(page.scripts().map(script => script.src)).toEqual([XTERM_ROUTES.script, XTERM_ROUTES.fit])
    expect(page.head.children.filter(child => child.tagName === 'LINK').map(link => link.href)).toEqual([XTERM_ROUTES.style])
    await page.loaded()
    expect(page.tabs.children.map(child => child.textContent)).toEqual([FOLDER, ''])
    expect(page.tabs.children[0]!.className).toBe('tab')
    expect(page.sockets.map(socket => [socket.url, socket.protocols])).toEqual([['ws://127.0.0.1:4100/shell/shell-1', [TERMINAL_PROTOCOL, 't']]])
    expect(page.block.hasAttribute('data-terminal-live')).toBe(true)
    page.sockets[0]!.onmessage!({ data: 'hello' })
    page.sockets[0]!.onmessage!({ data: ALIVE_MARK })
    expect(page.written).toEqual(['hello'])
    page.sockets[0]!.onclose!({ code: SHELL_EXIT_CODE, reason: '' })
    expect(page.tabs.children.map(child => child.textContent)).toEqual([''])
    expect(page.block.hasAttribute('data-terminal-live')).toBe(false)
    expect(page.sockets).toHaveLength(1)
  })
})

async function live(): Promise<ReturnType<typeof board>> {
  const page = board(SERVED, SHELL_OPENED)
  await page.click(page.add)
  await page.loaded()
  page.sockets[0]!.onopen!()
  return page
}

describe('the board terminal fits its block like a native terminal', () => {
  it('a resize of the terminal screen refits the grid and sends its cols and rows to the shell', async () => {
    const page = board(SERVED, SHELL_OPENED)
    await page.click(page.add)
    await page.loaded()
    const [shell] = page.terminals
    expect([shell!.cols, shell!.rows]).toEqual([SCREEN.width / CELL.width, SCREEN.height / CELL.height])
    page.sockets[0]!.onopen!()
    expect(page.sockets[0]!.sent).toEqual([`${RESIZE}80,20`])
    const [screen] = page.screens()
    expect(page.observers.map(observer => observer.observed)).toEqual([[screen]])
    screen!.clientWidth = 1200
    page.observers[0]!.callback()
    expect(page.sockets[0]!.sent.at(-1)).toBe(`${RESIZE}150,20`)
    screen!.clientHeight = 480
    page.observers[0]!.callback()
    expect(page.sockets[0]!.sent.at(-1)).toBe(`${RESIZE}150,30`)
  })

  it('the terminal block folds under a TERMINAL header and keeps its shells while collapsed', async () => {
    const html = terminalBlock(TERMINAL)
    expect(html).toContain(`<details class="ttree" open data-tree="${TERMINAL_TREE}" data-terminal-fold><summary><span class="head-t">${PLAIN_LORE.boardTerminal.title}</span></summary>`)
    expect(STYLE).toContain('.ttree summary::before { flex: none; color: var(--wire); font-weight: 700; content: "[+]"; }')
    expect(STYLE).toContain('.ttree[open] > summary::before { content: "[-]"; }')
    expect(STYLE).toContain('.svc[data-strip] > .ttree { grid-column: 1 / -1;')
    const page = await live()
    const [screen] = page.screens()
    const sent = page.sockets[0]!.sent.length
    screen!.clientWidth = 0
    screen!.clientHeight = 0
    page.observers[0]!.callback()
    page.toggle(false)
    expect(page.sockets[0]!.sent).toHaveLength(sent)
    expect(page.sockets[0]!.closed).toBe(false)
    expect(page.tabs.children.map(child => child.textContent)).toEqual([FOLDER, ''])
    page.terminals[0]!.type('ls\r')
    expect(page.sockets[0]!.sent.at(-1)).toBe('ls\r')
    screen!.clientWidth = 960
    screen!.clientHeight = 320
    page.toggle(true)
    expect(page.sockets[0]!.sent.at(-1)).toBe(`${RESIZE}120,20`)
    expect(page.sockets).toHaveLength(1)
  })
})

describe('a terminal tab survives a dropped socket', () => {
  it('a dropped terminal socket reconnects to the same shell and the tab shows its link state', async () => {
    const { link } = PLAIN_LORE.boardTerminal
    const page = await live()
    const [label] = page.tabs.children
    expect(label!.attributes.get('data-terminal-link')).toBe('live')
    expect(label!.title).toBe(link.live)
    page.sockets[0]!.onclose!(DROPPED)
    expect(label!.attributes.get('data-terminal-link')).toBe('reconnecting')
    expect(label!.title).toBe(link.reconnecting)
    page.terminals[0]!.type('lost keys')
    expect(page.sockets.flatMap(socket => socket.sent)).not.toContain('lost keys')
    expect(page.elapse(RECONNECT_DELAYS_MS[0]!)).toBe(1)
    expect(page.sockets.map(socket => socket.url)).toEqual(['ws://127.0.0.1:4100/shell/shell-1', 'ws://127.0.0.1:4100/shell/shell-1'])
    page.sockets[1]!.onopen!()
    expect(label!.attributes.get('data-terminal-link')).toBe('live')
    page.terminals[0]!.type('jobs\r')
    expect(page.sockets[1]!.sent).toEqual([`${RESIZE}80,20`, 'jobs\r'])
    expect(page.tabs.children.map(child => child.textContent)).toEqual([FOLDER, ''])
    expect(page.elapse(LINK_SILENCE_MS)).toBe(1)
    expect(page.sockets[1]!.closed).toBe(true)
    expect(label!.attributes.get('data-terminal-link')).toBe('reconnecting')
    for (const delay of RECONNECT_DELAYS_MS) {
      expect(page.elapse(delay)).toBe(1)
      page.sockets.at(-1)!.onclose!(DROPPED)
    }
    expect(label!.attributes.get('data-terminal-link')).toBe('lost')
    expect(label!.title).toBe(link.lost(link.unanswered))
    expect(page.timers.filter(timer => !timer.cancelled)).toEqual([])
    page.terminals[0]!.type('still lost')
    expect(page.sockets.flatMap(socket => socket.sent)).not.toContain('still lost')
    await page.click(label!)
    expect(label!.attributes.get('data-terminal-link')).toBe('reconnecting')
    page.sockets.at(-1)!.onopen!()
    expect(label!.attributes.get('data-terminal-link')).toBe('live')
    expect(page.sockets.at(-1)!.url).toBe('ws://127.0.0.1:4100/shell/shell-1')
  })
})

describe('one shell is held by one page, and its tab can end it', () => {
  it('a page whose shell another page took shows it lost with that reason and does not take it back on its own', async () => {
    const page = await live()
    const [label] = page.tabs.children
    page.sockets[0]!.onclose!({ code: SHELL_TAKEN_CODE, reason: '' })
    expect(label!.attributes.get('data-terminal-link')).toBe('lost')
    expect(label!.title).toBe(PLAIN_LORE.boardTerminal.link.lost(PLAIN_LORE.boardTerminal.link.taken))
    expect(page.timers.filter(timer => !timer.cancelled)).toEqual([])
    expect(page.sockets).toHaveLength(1)
  })

  it('reattaches each remembered shell once, however often the block is livened before xterm loads', async () => {
    const stored = new Map([[TERMINAL_SHELLS_KEY, JSON.stringify(['shell-1'])]])
    const page = board(SERVED, SHELL_OPENED, stored)
    expect(page.block.hasAttribute('data-terminal-served')).toBe(true)
    page.block.removeAttribute('data-terminal-served')
    page.mutated.forEach(liven => liven())
    expect(page.block.hasAttribute('data-terminal-served')).toBe(true)
    await page.loaded()
    expect(page.tabs.children.filter(child => child.className === 'tab').map(child => child.textContent)).toEqual([FOLDER])
    expect(page.sockets.map(socket => socket.url)).toEqual(['ws://127.0.0.1:4100/shell/shell-1'])
  })

  it('the close mark on a live tab asks the server to end its shell, and the exit close drops the tab', async () => {
    const page = await live()
    const [label] = page.tabs.children
    const [shut] = label!.children
    expect([shut!.textContent, shut!.title]).toEqual([TERMINAL_CLOSE, PLAIN_LORE.boardTerminal.closeTab])
    await page.click(shut!)
    expect(page.sockets[0]!.sent.at(-1)).toBe(CLOSE_MARK)
    expect(page.tabs.children.map(child => child.textContent)).toEqual([FOLDER, ''])
    page.sockets[0]!.onclose!({ code: SHELL_EXIT_CODE, reason: '' })
    expect(page.tabs.children.map(child => child.textContent)).toEqual([''])
  })

  it('the close mark on a tab that is not live drops it at once and ends its shell through a socket of its own', async () => {
    const page = await live()
    const [label] = page.tabs.children
    page.sockets[0]!.onclose!(DROPPED)
    await page.click(label!.children[0]!)
    expect(page.tabs.children.map(child => child.textContent)).toEqual([''])
    expect(page.elapse(RECONNECT_DELAYS_MS[0]!)).toBe(1)
    expect(page.sockets).toHaveLength(2)
    page.sockets[1]!.onopen!()
    expect(page.sockets[1]!.sent).toEqual([CLOSE_MARK])
  })
})
