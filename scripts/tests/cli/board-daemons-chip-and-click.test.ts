import type { Daemon } from '../../cli/board-page/daemon-catalog.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { LORE } from '../../../src/ui/lore/index.js'
import { daemonOf } from '../../cli/board-page/daemon-catalog.js'
import { daemonsCell } from '../../cli/board-page/miko-panel.js'

const SCRIPT = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/script.js'), 'utf8')
const ATTRIBUTE = /^\[data-([a-z-]+)\]$/
const BLOCK = 'miko'

function datasetKey(attribute: string): string {
  return attribute.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

class Node {
  readonly dataset: Record<string, string>
  readonly tagName: string
  parent: Node | null = null

  constructor(tag: string, dataset: Record<string, string> = {}, parent: Node | null = null) {
    this.tagName = tag.toUpperCase()
    this.dataset = { ...dataset }
    this.parent = parent
  }

  matches(selector: string): boolean {
    return selector.split(',').map(part => part.trim()).some((part) => {
      const attribute = ATTRIBUTE.exec(part)
      return attribute === null ? this.tagName === part.toUpperCase() : datasetKey(attribute[1]!) in this.dataset
    })
  }

  closest(selector: string): Node | null {
    if (this.matches(selector))
      return this
    return this.parent === null ? null : this.parent.closest(selector)
  }

  setAttribute(): void {}
  removeAttribute(): void {}
  hasAttribute(): boolean {
    return false
  }

  addEventListener(): void {}
}

class Dialog extends Node {
  open = false

  showModal(): void {
    this.open = true
  }

  close(): void {
    this.open = false
  }
}

type Listener = (event: Record<string, unknown>) => void

function page() {
  const listeners = new Map<string, Listener[]>()
  const block = new Node('div', { open: BLOCK })
  const details = new Node('details', {}, block)
  const summary = new Node('summary', {}, details)
  const plus = new Node('span', {}, summary)
  const link = new Node('a', {}, block)
  const button = new Node('button', {}, block)
  const label = new Node('label', {}, block)
  const input = new Node('input', {}, label)
  const slot = new Node('span', { daemonSlot: 'LAB' }, block)
  const empty = new Node('span', {}, block)
  const opener = new Node('button', { open: BLOCK })
  const dialog = new Dialog('dialog')
  const template = Object.assign(new Node('template'), { innerHTML: '<p>miko</p>' })
  const content = Object.assign(new Node('div'), { innerHTML: '' })
  const elements: Record<string, Node> = { drill: dialog, drillContent: content, [`dialog-${BLOCK}`]: template }
  const document = {
    body: { dataset: { written: '2026-12-05T12:00:00.000Z', tickMs: '' } },
    getElementById: (id: string) => elements[id] ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type: string, listener: Listener) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
  }
  const names = { drill: 'drill', drillContent: 'drillContent', dialogPrefix: 'dialog-', backlog: 'backlog', viewKey: 'view', round: {} }
  const context: Record<string, unknown> = { BOARD_NAMES: names, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '' }, addEventListener: () => {}, setTimeout: () => 0, Date }
  context.window = context
  vm.runInNewContext(SCRIPT, context)
  const click = (target: Node): boolean => {
    dialog.open = false
    listeners.get('pointerdown')!.forEach(listener => listener({ target, pointerType: 'mouse' }))
    listeners.get('click')!.forEach(listener => listener({ target }))
    return dialog.open
  }
  return { click, inside: { summary, plus, link, button, input, label, slot }, block, empty, opener }
}

function daemon(skill: string, name: string, installed: boolean): Daemon {
  return { ...daemonOf(skill, `---\nname: ${skill}\ndaemon: ${name}\n---\n`)!, loaded: false, installed }
}

describe('the daemon block chip and the click on a data-open block', () => {
  it('the installed chip counts every drawn daemon row', () => {
    const html = daemonsCell({ daemons: [daemon('browser-lab', 'BROWSER_LAB', false)], reader: 'reader', loadedIn: 'heartbeat' }, LORE)
    expect(html.match(/<li class="daemon-row">/g)).toHaveLength(1)
    expect(html).toContain('BROWSER_LAB')
    expect(html).toContain(`<span class="daemons-chip">${LORE.boardDaemonsHead.installed(1)}</span>`)
    expect(html).toContain('INSTALLED · 1')
    expect(html).toContain(`<span class="none-chip">${LORE.boardDaemonsHead.loaded(0)}</span>`)
    expect(html).toContain('0 LOADED')
  })

  it('a click on an interactive element inside a data-open block does not open its dialog', () => {
    const board = page()
    for (const [name, target] of Object.entries(board.inside))
      expect({ name, opened: board.click(target) }).toEqual({ name, opened: false })
    expect(board.click(board.empty)).toBe(true)
    expect(board.click(board.block)).toBe(true)
    expect(board.click(board.opener)).toBe(true)
  })
})
