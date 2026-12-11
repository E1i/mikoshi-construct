import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { SHELL_PATH, TERMINAL_PROTOCOL, TOKEN_PARAMETER, XTERM_ROUTES } from '../../../src/commands/board/server.js'
import { PLAIN_LORE } from '../../../src/ui/lore.js'
import { mikoPanel, mikoTerminal, REASON_MARK, RESIZE_PREFIX, TERMINAL_ID, TERMINAL_NAMES, TERMINAL_SCRIPT, TERMINAL_TOKEN_KEY, terminalBlock, XTERM_ASSETS } from '../../cli/board-page/miko-panel.js'
import { constructCommand } from '../../core/owner-commands.js'

const SCRIPT = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/script.js'), 'utf8')
const BOARD_PAGE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page.ts'), 'utf8')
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
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(data)
  }
}

type PageLocation = typeof SERVED

function board(location: PageLocation, status: number) {
  const listeners = new Map<string, { listener: Listener, capture: boolean }[]>()
  const head = new Element('head')
  const block = new Element('div', { terminal: '', folder: FOLDER, needsPty: NEEDS_PTY, unreachable: PLAIN_LORE.boardTerminal.unreachable(START), shellFailed: PLAIN_LORE.boardTerminal.shellFailed(REASON_MARK), xtermMissing: PLAIN_LORE.boardTerminal.xtermMissing, offline: OFFLINE })
  const main = block.append(new Element('div'))
  const tabs = main.append(new Element('div', { terminalTabs: '' }))
  const add = tabs.append(new Element('span', { terminalAdd: '' }))
  const off = main.append(new Element('div', { terminalOff: '' }))
  const why = off.append(new Element('span', { terminalWhy: '' }))
  main.append(new Element('div', { terminalScreens: '' }))
  const fetched: { url: string, init: Record<string, unknown> }[] = []
  const sockets: (FakeSocket & { protocols?: string[] })[] = []
  const written: string[] = []
  class Terminal {
    open(): void {}
    write(data: string): void {
      written.push(data)
    }

    onData(): void {}
    onResize(): void {}
  }
  const document = {
    head,
    body: { dataset: { written: '2026-12-07T12:00:00.000Z', tickMs: '' } },
    getElementById: () => new Element('dialog'),
    querySelector: () => null,
    querySelectorAll: () => [],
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
    localStorage: { getItem: () => null, setItem: () => {} },
    location: shown,
    history,
    URLSearchParams,
    addEventListener: () => {},
    setTimeout: () => 0,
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
    scripts().forEach(script => script.onload?.())
    await new Promise(resolve => setImmediate(resolve))
  }
  return { click, add, block, tabs, why, fetched, sockets, scripts, loaded, head, written, bubbled, shown }
}

describe('the Miko block draws the terminal as the mockup does', () => {
  const html = terminalBlock(TERMINAL)

  it('keeps only "open the live board" in the tab strip of the file, «+» for the live page, and the dim NO SHELL plate with the offline line', () => {
    expect(html).toMatch(/^<div class="tty2 tty bevel" id="miko-terminal" data-terminal /)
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
    expect(BOARD_PAGE).toMatch(/readFileSync\(PAGE_SCRIPT, 'utf8'\)\}\\n\$\{TERMINAL_SCRIPT\}/)
    expect(TERMINAL_SCRIPT.match(/createElement\('script'\)/g)).toHaveLength(1)
    expect(JSON.parse(`"${RESIZE_PREFIX}"`)).toBe('\u0000resize:')
  })

  it('names the same-origin shell, its subprotocol and the token parameter of the terminal server, and the xterm routes it serves', () => {
    expect(TERMINAL_NAMES).toEqual({ shell: SHELL_PATH, protocol: TERMINAL_PROTOCOL, tokenParameter: TOKEN_PARAMETER, tokenKey: TERMINAL_TOKEN_KEY })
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
    expect(page.scripts().map(script => script.src)).toEqual([XTERM_ROUTES.script])
    expect(page.head.children.filter(child => child.tagName === 'LINK').map(link => link.href)).toEqual([XTERM_ROUTES.style])
    await page.loaded()
    expect(page.tabs.children.map(child => child.textContent)).toEqual([FOLDER, ''])
    expect(page.tabs.children[0]!.className).toBe('tab')
    expect(page.sockets.map(socket => [socket.url, socket.protocols])).toEqual([['ws://127.0.0.1:4100/shell/shell-1', [TERMINAL_PROTOCOL, 't']]])
    expect(page.block.hasAttribute('data-terminal-live')).toBe(true)
    page.sockets[0]!.onmessage!({ data: 'hello' })
    expect(page.written).toEqual(['hello'])
    page.sockets[0]!.onclose!()
    expect(page.tabs.children.map(child => child.textContent)).toEqual([''])
    expect(page.block.hasAttribute('data-terminal-live')).toBe(false)
  })
})
