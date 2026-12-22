import type { BusChoice } from '../../cli/board-page/bus-picker.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { BUS_LIST_ID, BUS_PICKER_SCRIPT, subtitleSlot } from '../../cli/board-page/bus-picker.js'

const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const VERSION = '1.2.3'
const ALPHA = 'own--alpha'
const BETA = 'own--beta'
const GAMMA = 'own--gamma'
const ADDRESS = `?token=t&repo=${ALPHA}`
const ROWS = [{ id: ALPHA, label: 'own/alpha', waits: 0 }, { id: BETA, label: 'own/beta', waits: 1 }, { id: GAMMA, label: 'own/gamma', waits: 0 }]
const TOKEN = /<\/\w+>|<(\w+)((?:\s[^>]*)?)>|([^<]+)/g
const ATTRIBUTE = /([\w-]+)(?:="([^"]*)")?/g
const SELECTOR = /^(?:\.([\w-]+)|\[([\w-]+)\])$/

class Node {
  readonly children: Node[] = []
  readonly attributes = new Map<string, string>()
  own = ''

  constructor(readonly parent: Node | null, private readonly focused: (node: Node) => void) {}

  get textContent(): string {
    return this.own + this.children.map(child => child.textContent).join('')
  }

  set textContent(text: string) {
    this.own = text
  }

  get hidden(): boolean {
    return this.attributes.has('hidden')
  }

  set hidden(hidden: boolean) {
    if (hidden)
      this.attributes.set('hidden', '')
    else
      this.attributes.delete('hidden')
  }

  get dataset(): Record<string, string | undefined> {
    return { folded: this.attributes.get('data-folded'), unfolded: this.attributes.get('data-unfolded') }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  matches(selector: string): boolean {
    const [, className, attribute] = SELECTOR.exec(selector)!
    return className === undefined ? this.attributes.has(attribute!) : (this.attributes.get('class') ?? '').split(' ').includes(className)
  }

  closest(selector: string): Node | null {
    return this.matches(selector) ? this : this.parent?.closest(selector) ?? null
  }

  querySelectorAll(selector: string): Node[] {
    return this.children.flatMap(child => [...child.matches(selector) ? [child] : [], ...child.querySelectorAll(selector)])
  }

  focus(): void {
    this.focused(this)
  }
}

interface KeyEvent { target: Node, key: string, preventDefault: () => void }

function page(choice: BusChoice) {
  let active: Node | null = null
  const body = new Node(null, () => {})
  const subtitle = new Node(body, () => {})
  subtitle.setAttribute('class', 'subtitle')
  body.children.push(subtitle)
  let at = subtitle
  for (const [token, tag, marks, text] of subtitleSlot(VERSION, choice).matchAll(TOKEN)) {
    if (text !== undefined) {
      at.own += text
    }
    else if (tag === undefined) {
      at = at.parent!
    }
    else {
      const child = new Node(at, (node) => {
        active = node
      })
      for (const [, name, value] of marks!.matchAll(ATTRIBUTE))
        child.setAttribute(name!, value ?? '')
      at.children.push(child)
      at = child
    }
    expect(token).not.toBe('')
  }
  const listeners = new Map<string, (event: Partial<KeyEvent>) => void>()
  const observers: (() => void)[] = []
  const location = { search: ADDRESS }
  const document = {
    getElementById: (id: string) => [...body.querySelectorAll('[id]')].find(node => node.getAttribute('id') === id) ?? null,
    querySelector: (selector: string) => body.querySelectorAll(selector)[0] ?? null,
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    addEventListener: (type: string, listener: (event: Partial<KeyEvent>) => void) => listeners.set(type, listener),
  }
  const MutationObserver = class {
    constructor(callback: () => void) {
      observers.push(callback)
    }

    observe(): void {}
  }
  vm.runInNewContext(BUS_PICKER_SCRIPT, { document, location, URLSearchParams, window: { MutationObserver }, MutationObserver })
  const opener = document.querySelector('[data-bus-open]')
  const press = (key: string): boolean => {
    let prevented = false
    listeners.get('keydown')!({ target: active!, key, preventDefault: () => {
      prevented = true
    } })
    return prevented
  }
  return {
    subtitle,
    opener,
    tree: document.getElementById(BUS_LIST_ID),
    row: (id: string) => body.querySelectorAll('[data-bus]').find(row => row.getAttribute('data-bus') === id)!,
    click: (target: Node) => listeners.get('click')!({ target }),
    press,
    focused: () => active?.getAttribute('data-bus') ?? (active === opener ? 'opener' : null),
    patched: () => observers.forEach(callback => callback()),
    location,
  }
}

function several(): ReturnType<typeof page> {
  return page({ current: ALPHA, rows: ROWS, folderKnown: true })
}

describe('the sub-net switcher in the board header', () => {
  it('shows no [v] and no tree with one live bus', () => {
    const board = page({ current: ALPHA, rows: ROWS.slice(0, 1), folderKnown: true })
    expect(board.subtitle.textContent).toBe('--- CONSTRUCT ENGINE v1.2.3 // ARASAKA SUB-NET ---')
    expect([board.opener, board.tree]).toEqual([null, null])
  })

  it('[v] turns into [^] and opens the tree of buses with ●/○ and their owner waits, and folds back', () => {
    const board = several()
    expect([board.opener!.textContent, board.tree!.hidden, board.opener!.getAttribute('aria-expanded')]).toEqual(['[v]', true, 'false'])
    board.click(board.opener!)
    expect([board.opener!.textContent, board.tree!.hidden, board.opener!.getAttribute('aria-expanded')]).toEqual(['[^]', false, 'true'])
    expect(ROWS.map(({ id }) => board.row(id).children.map(cell => cell.textContent))).toEqual([['●', 'own/alpha', '0 owner waits'], ['○', 'own/beta', '1 owner wait'], ['○', 'own/gamma', '0 owner waits']])
    expect(ROWS.map(({ id }) => board.row(id).children[2]!.attributes.has('data-waiting'))).toEqual([false, true, false])
    board.click(board.opener!)
    expect([board.opener!.textContent, board.tree!.hidden]).toEqual(['[v]', true])
    expect(board.location.search).toBe(ADDRESS)
  })

  it('a click on ○ switches the bus, keeps the rest of the address and folds to [v]', () => {
    const board = several()
    board.click(board.opener!)
    board.click(board.row(BETA).children[1]!)
    expect(board.location.search).toBe(`?token=t&repo=${BETA}`)
    expect([board.opener!.textContent, board.tree!.hidden]).toEqual(['[v]', true])
  })

  it('a click on ● only folds the tree', () => {
    const board = several()
    board.click(board.opener!)
    board.location.search = 'unchanged'
    board.click(board.row(ALPHA))
    expect([board.location.search, board.tree!.hidden]).toEqual(['unchanged', true])
  })

  it('arrows move through the rows and round the ends, Enter switches, Esc folds and returns to [v]', () => {
    const board = several()
    board.click(board.opener!)
    expect(board.focused()).toBe(ALPHA)
    expect(board.press('ArrowUp')).toBe(true)
    expect(board.focused()).toBe(GAMMA)
    board.press('ArrowDown')
    board.press('ArrowDown')
    expect(board.focused()).toBe(BETA)
    expect(ROWS.map(({ id }) => board.row(id).getAttribute('tabindex'))).toEqual(['-1', '0', '-1'])
    expect(board.press('x')).toBe(false)
    expect(board.press('Escape')).toBe(true)
    expect([board.focused(), board.tree!.hidden, board.location.search]).toEqual(['opener', true, ADDRESS])
    expect(board.press('Escape')).toBe(false)
    board.click(board.opener!)
    board.press('ArrowDown')
    expect(board.press('Enter')).toBe(true)
    expect([board.location.search, board.tree!.hidden]).toEqual([`?token=t&repo=${BETA}`, true])
  })

  it('stays open when a board update writes the header again', () => {
    const board = several()
    board.click(board.opener!)
    board.opener!.textContent = '[v]'
    board.tree!.hidden = true
    board.patched()
    expect([board.opener!.textContent, board.tree!.hidden]).toEqual(['[^]', false])
  })

  it('draws the branches of the CONFIG tree, the current bus turquoise and waits red, with no frame and no fill', () => {
    expect(STYLE).toContain('.dtree :is(.daemon-rows, .daemon-mutations) > :is(li, .bus-row)::before {')
    expect(STYLE).toContain('[aria-checked="true"] > &.bus-mark { color: var(--daemon-on); }')
    expect(STYLE).toContain('&[data-waiting] { color: var(--signal); }')
    const own = STYLE.split('\n').filter(line => /^(?::is\()?\.bus-(?:tree|row|mark)/.test(line))
    expect(own).toHaveLength(3)
    expect(own.join('\n')).not.toMatch(/background|border/)
    expect(STYLE).not.toContain('.bus-list')
  })
})
