import type { ConfigReading } from '../../cli/board-page/config-tree.js'
import type { Daemon } from '../../cli/board-page/daemon-catalog.js'
import type { MikoPresence } from '../../cli/board-page/miko-panel.js'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { TOKEN_PARAMETER } from '../../../src/commands/board/server.js'
import { LORE } from '../../../src/ui/lore/index.js'
import { mikoPanel, mikoTerminal, TERMINAL_NAMES, TERMINAL_SCRIPT, XTERM_ASSETS } from '../../cli/board-page/miko-panel.js'

import { PAGE_SCRIPTS as SCRIPT } from '../../cli/board-page/page-scripts.js'

const HANDOFF = 'handoff'
const ORIGIN = 'http://127.0.0.1:4100'
const COMMAND = 'construct-intake limit --sessions 3'
const CONFIG: ConfigReading = { present: true, values: { sessions: 3 }, changes: [{ id: 7, at: '2026-12-09T10:04:00.000Z', who: 'owner', key: 'sessions', was: 2, became: 3 }], now: { cores: 16, live: 2, busy: 1, load: 4.5, override: null } }
const PRESENCE: MikoPresence = { model: null, core: 7, status: 'CONTINUE', handoffBytes: 10, handoffTokens: 3, shard: null, skills: [], crawlers: [{ kind: 'scan', description: 'measure', startedAt: null, state: 'CRAWLING', context: 1, spent: 1 }] }
const DAEMON: Daemon = { kind: 'skill', daemon: 'LAB', skill: 'lab', sketch: null, description: null, mutations: ['ver_demo'], commands: [], state: 'loaded', installed: true }
const TOKEN = /<\/[\w-]+>|<([\w-]+)((?:\s[^>]*)?)>|([^<]+)/g
const ATTRIBUTE = /([\w:-]+)(?:="([^"]*)")?/g
const PART = /\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|:not\(\[([\w-]+)\]\)/g
const TAG = /^[a-z][\w-]*/

class Element {
  readonly children: Element[] = []
  readonly attrs = new Map<string, string>()
  parent: Element | null = null
  open = false
  clientWidth = 640
  clientHeight = 320
  onload: (() => void) | null = null
  private own = ''

  constructor(readonly tag: string, private readonly loaded: (added: Element) => void = () => {}) {}

  get tagName(): string {
    return this.tag.toUpperCase()
  }

  get dataset(): Record<string, string> {
    const name = (key: string): string => `data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`
    return new Proxy({}, {
      get: (_target, key) => this.attrs.get(name(String(key))),
      set: (_target, key, value) => Boolean(this.attrs.set(name(String(key)), String(value))),
    })
  }

  get className(): string {
    return this.attrs.get('class') ?? ''
  }

  set className(value: string) {
    this.attrs.set('class', value)
  }

  get hidden(): boolean {
    return this.attrs.has('hidden')
  }

  set hidden(on: boolean) {
    this.toggleAttribute('hidden', on)
  }

  get textContent(): string {
    return this.own + this.children.map(child => child.textContent).join('')
  }

  set textContent(text: string) {
    this.children.splice(0)
    this.own = text
  }

  write(text: string): void {
    this.own += text
  }

  appendChild(child: Element): Element {
    child.parent = this
    this.children.push(child)
    this.loaded(child)
    return child
  }

  before(sibling: Element): void {
    sibling.parent = this.parent
    this.parent!.children.splice(this.parent!.children.indexOf(this), 0, sibling)
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  toggleAttribute(name: string, on: boolean): void {
    if (on)
      this.attrs.set(name, '')
    else
      this.attrs.delete(name)
  }

  addEventListener(): void {}

  private isOne(compound: string): boolean {
    const tag = TAG.exec(compound)?.[0]
    if (tag !== undefined && tag !== this.tag)
      return false
    return [...compound.matchAll(PART)].every(([, name, id, attribute, value, absent]) => {
      if (name !== undefined)
        return this.className.split(' ').includes(name)
      if (id !== undefined)
        return this.attrs.get('id') === id
      if (absent !== undefined)
        return !this.attrs.has(absent)
      return value === undefined ? this.attrs.has(attribute!) : this.attrs.get(attribute!) === value
    })
  }

  private isUnder(compounds: readonly string[]): boolean {
    const last = compounds.at(-1)
    if (last === undefined)
      return true
    for (let at = this.parent; at !== null; at = at.parent) {
      if (at.isOne(last) && at.isUnder(compounds.slice(0, -1)))
        return true
    }
    return false
  }

  matches(selector: string): boolean {
    return selector.split(',').some((each) => {
      const compounds = each.trim().split(/\s+/)
      return this.isOne(compounds.at(-1)!) && this.isUnder(compounds.slice(0, -1))
    })
  }

  closest(selector: string): Element | null {
    return this.matches(selector) ? this : this.parent?.closest(selector) ?? null
  }

  querySelectorAll(selector: string): Element[] {
    return this.children.flatMap(child => [...child.matches(selector) ? [child] : [], ...child.querySelectorAll(selector)])
  }

  querySelector(selector: string): Element | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function parseInto(root: Element, html: string): void {
  let at = root
  for (const [token, tag, marks, text] of html.matchAll(TOKEN)) {
    if (text !== undefined) {
      at.write(text)
      continue
    }
    if (token.startsWith('</')) {
      at = at.parent!
      continue
    }
    const child = new Element(tag!)
    for (const [, name, value] of marks!.matchAll(ATTRIBUTE))
      child.setAttribute(name!, value ?? '')
    at.appendChild(child)
    if (!token.endsWith('/>'))
      at = child
  }
}

interface Sent { target: Element, key?: string, pointerType?: string, stopPropagation: () => void, preventDefault: () => void }
type Listener = (event: Sent) => void

function board() {
  const body = new Element('body')
  parseInto(body, mikoPanel({
    windows: [],
    bars: () => ({ ctx: '', spent: '' }),
    presence: PRESENCE,
    now: '2026-12-09T12:00:00.000Z',
    words: { role: 'FIXER', name: 'MIKO', plainTitle: '', tree: LORE.boardMikoTree },
    opener: ` data-open="${HANDOFF}" tabindex="0" role="button"`,
    hint: '',
    idle: null,
    bay: { mode: { hijacked: false, path: '~' }, daemons: { daemons: [DAEMON], reader: 'r', loadedIn: 'l' }, lore: LORE, config: CONFIG },
    terminal: mikoTerminal('/work/repo', LORE.boardTerminal, 'construct board'),
  }))
  const sent: string[] = []
  const shown = { dialogs: 0 }
  const dialog = Object.assign(new Element('dialog'), { showModal: () => {
    shown.dialogs += 1
  } })
  const template = Object.assign(new Element('template'), { innerHTML: '<p>handoff</p>' })
  const named: Record<string, Element> = { 'drill': dialog, 'drill-content': new Element('div'), [`dialog-${HANDOFF}`]: template }
  const listeners: { type: string, listener: Listener, capture: boolean }[] = []
  const document = {
    head: new Element('head', added => queueMicrotask(() => added.onload?.())),
    documentElement: new Element('html'),
    fonts: { add: () => {} },
    body: { dataset: { written: '2026-12-09T12:00:00.000Z', tickMs: '' } },
    getElementById: (id: string) => named[id] ?? body.querySelector(`#${id}`),
    querySelector: (selector: string) => body.querySelector(selector),
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    createElement: (tag: string) => new Element(tag),
    addEventListener: (type: string, listener: Listener, capture = false) => listeners.push({ type, listener, capture }),
  }
  class Terminal {
    cols = 80
    rows = 24
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onResize(): void {}
    focus(): void {}
  }
  class FitAddon {
    fit(): void {}
  }
  class WebSocket {
    onopen: (() => void) | null = null
    constructor() {
      queueMicrotask(() => this.onopen?.())
    }

    send(data: string): void {
      sent.push(data)
    }
  }
  const context: Record<string, unknown> = {
    BOARD_NAMES: { drill: 'drill', drillContent: 'drill-content', dialogPrefix: 'dialog-', backlog: 'backlog', viewKey: 'view', round: {}, xterm: XTERM_ASSETS, terminal: TERMINAL_NAMES },
    document,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    FontFace: class {
      async load(): Promise<void> {}
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { protocol: 'http:', origin: ORIGIN, pathname: '/board.html', search: `?${TOKEN_PARAMETER}=t`, hash: '' },
    history: { state: null, replaceState: () => {} },
    URLSearchParams,
    addEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    fetch: async () => ({ status: 200, ok: true, json: async () => ({ shell: 'opened', id: 'shell-1' }) }),
    Terminal,
    FitAddon: { FitAddon },
    WebSocket,
  }
  context.window = context
  vm.runInNewContext(`${SCRIPT}\n${TERMINAL_SCRIPT}`, context)
  const dispatch = (type: string, target: Element, more: Partial<Sent> = {}): void => {
    let stopped = false
    const event: Sent = { target, ...more, preventDefault: () => {}, stopPropagation: () => {
      stopped = true
    } }
    for (const phase of [true, false]) {
      for (const entry of listeners.filter(each => each.type === type && each.capture === phase && !(stopped && !phase)))
        entry.listener(event)
    }
  }
  const click = (target: Element): void => {
    dispatch('pointerdown', target, { pointerType: 'mouse' })
    dispatch('click', target)
  }
  const find = (selector: string): Element => {
    const found = body.querySelector(selector)
    if (found === null)
      throw new Error(selector)
    return Object.assign(found, { click: () => click(found) })
  }
  const raise = async (): Promise<void> => {
    click(find('[data-terminal-add]'))
    await new Promise(resolve => setImmediate(resolve))
    sent.splice(0)
  }
  return { find, click, raise, press: (target: Element, key: string) => dispatch('keydown', target, { key }), sent, shown }
}

describe('a click inside a clickable block stays inside', () => {
  it('edit › terminal puts the command into the terminal and opens no MIKO dialog', async () => {
    const page = board()
    await page.raise()
    const edit = page.find('[data-config-key="sessions"] .cfg-edit')
    expect(edit.textContent).toBe('edit › terminal')
    page.click(edit)
    expect(page.sent).toEqual([COMMAND])
    expect(page.shown.dialogs).toBe(0)
  })

  it('a nested CHANGES row opens no MIKO dialog', () => {
    const page = board()
    const change = page.find('.cfg-changes .daemon-mutations li .mut')
    expect(change.textContent).toContain('sessions 2 → 3')
    page.click(change)
    expect(page.shown.dialogs).toBe(0)
  })

  it('no nested row of the DAEMONS and CRAWLERS trees opens the MIKO dialog', () => {
    const page = board()
    for (const selector of ['.daemon-row .daemon-mutations .mut', '[data-tree="miko-crawlers-01"] .row']) {
      page.click(page.find(selector))
      expect({ selector, dialogs: page.shown.dialogs }).toEqual({ selector, dialogs: 0 })
    }
  })

  it('enter on a CONFIG row puts the command into the terminal and opens no MIKO dialog', async () => {
    const page = board()
    await page.raise()
    page.press(page.find('[data-config-key="sessions"]'), 'Enter')
    expect(page.sent).toEqual([COMMAND])
    page.press(page.find('[data-config-key="sessions"]'), 'x')
    expect(page.sent).toEqual([COMMAND])
    expect(page.shown.dialogs).toBe(0)
  })

  it('a click or Enter on the MIKO block itself still opens its dialog', () => {
    const page = board()
    page.click(page.find('[data-role="window"]'))
    page.click(page.find('.miko-tree .row'))
    expect(page.shown.dialogs).toBe(2)
    page.press(page.find('[data-role="window"]'), 'Enter')
    expect(page.shown.dialogs).toBe(3)
  })
})
