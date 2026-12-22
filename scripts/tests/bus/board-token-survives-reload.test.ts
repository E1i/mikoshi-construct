import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { BEARER, TOKEN_PARAMETER, XTERM_ROUTES } from '../../../src/commands/board/server.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { TERMINAL_NAMES, TERMINAL_SCRIPT, TERMINAL_TOKEN_KEY } from '../../cli/board-page/miko-panel.js'

const SCRIPT = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/script.js'), 'utf8')
const ORIGIN = 'http://127.0.0.1:4100'
const TOKEN = 'owner-token'
const START = 'construct board'
const OFFLINE = PLAIN_LORE.boardTerminal.offline(START)
const LIVE_WHY = 'hit + for a terminal'
const TERMINAL_ADD = 'data-terminal-add'

type Listener = (event: Record<string, unknown>) => void

class Node {
  readonly attributes = new Set<string>()
  readonly children: Node[] = []
  parent: Node | null = null
  textContent = ''
  title = ''
  constructor(readonly marks: readonly string[], readonly dataset: Record<string, string> = {}) {}

  append(child: Node): Node {
    child.parent = this
    this.children.push(child)
    return child
  }

  matches(selector: string): boolean {
    return this.marks.some(mark => selector === `[${mark}]`)
  }

  closest(selector: string): Node | null {
    return this.matches(selector) ? this : this.parent?.closest(selector) ?? null
  }

  querySelector(selector: string): Node | null {
    for (const child of this.children) {
      const found = child.matches(selector) ? child : child.querySelector(selector)
      if (found !== null)
        return found
    }
    return null
  }

  setAttribute(name: string): void {
    this.attributes.add(name)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  toggleAttribute(name: string, on: boolean): void {
    if (on)
      this.attributes.add(name)
    else
      this.attributes.delete(name)
  }

  querySelectorAll(): Node[] {
    return []
  }

  addEventListener(): void {}
}

class TabStore {
  readonly items = new Map<string, string>()
  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value)
  }
}

function load(search: string, store: TabStore) {
  const listeners = new Map<string, { listener: Listener, capture: boolean }[]>()
  const block = new Node(['data-terminal'], { offline: OFFLINE, liveWhy: LIVE_WHY, needsPty: 'needs pty', unreachable: 'unreachable', shellFailed: 'failed', xtermMissing: 'missing', folder: 'repo' })
  const add = block.append(new Node([TERMINAL_ADD], { liveAdd: '+' }))
  const why = block.append(new Node(['data-terminal-why']))
  const shown = { protocol: 'http:', origin: ORIGIN, pathname: '/board.html', search, hash: '' }
  const fetched: { url: string, init: { headers?: Record<string, string> } }[] = []
  const document = {
    head: new Node([]),
    body: { dataset: { written: '2026-12-11T12:00:00.000Z', tickMs: '' } },
    getElementById: () => new Node([]),
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector.startsWith('[data-terminal]') && !block.hasAttribute('data-terminal-served') ? [block] : [],
    createElement: () => new Node([]),
    addEventListener: (type: string, listener: Listener, capture = false) => listeners.set(type, [...listeners.get(type) ?? [], { listener, capture }]),
  }
  const context: Record<string, unknown> = {
    BOARD_NAMES: { drill: 'drill', drillContent: 'drillContent', dialogPrefix: 'dialog-', backlog: 'backlog', viewKey: 'view', round: {}, xterm: XTERM_ROUTES, terminal: TERMINAL_NAMES },
    document,
    localStorage: { getItem: () => null, setItem: () => {} },
    sessionStorage: store,
    location: shown,
    history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => {
      shown.search = new URL(url, `${ORIGIN}/`).search
    } },
    URLSearchParams,
    addEventListener: () => {},
    setTimeout: () => 0,
    Date,
    Promise,
    fetch: async (url: string, init: { headers?: Record<string, string> }) => {
      fetched.push({ url, init })
      return { status: 501, ok: false, json: async () => ({ shell: 'absent' }) }
    },
  }
  context.window = context
  vm.runInNewContext(`${SCRIPT}\n${TERMINAL_SCRIPT}`, context)
  const click = async (): Promise<void> => {
    for (const phase of [true, false]) {
      for (const { listener, capture } of listeners.get('click') ?? []) {
        if (capture === phase)
          listener({ target: add, stopPropagation: () => {} })
      }
    }
    await new Promise(resolve => setImmediate(resolve))
  }
  return { why, fetched, shown, click }
}

describe('the board tab keeps its terminal token across a reload', () => {
  it('writes the token from ?token= into the tab\'s sessionStorage as it erases it from the address', () => {
    const store = new TabStore()
    const page = load(`?${TOKEN_PARAMETER}=${TOKEN}&repo=own--alpha`, store)
    expect(store.getItem(TERMINAL_TOKEN_KEY)).toBe(TOKEN)
    expect(page.shown.search).toBe('?repo=own--alpha')
  })

  it('raises the terminal on a load without ?token= from the token the tab kept, not NO SHELL', async () => {
    const store = new TabStore()
    load(`?${TOKEN_PARAMETER}=${TOKEN}`, store)
    const reloaded = load('?repo=own--alpha', store)
    expect(reloaded.why.textContent).toBe(LIVE_WHY)
    await reloaded.click()
    expect(reloaded.why.textContent).not.toBe(OFFLINE)
    expect(reloaded.fetched.map(one => one.init.headers?.authorization)).toEqual([`${BEARER}${TOKEN}`])
  })

  it('stays offline on a load with neither ?token= nor a kept token', async () => {
    const page = load('', new TabStore())
    await page.click()
    expect(page.why.textContent).toBe(OFFLINE)
    expect(page.fetched).toEqual([])
  })
})
