import type { WaitsTab } from '../../cli/board-page/live-cards.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { WAITS_FOLD, WAITS_RADIO_NAME, waitsBlock } from '../../cli/board-page/live-cards.js'
import { PAGE_SCRIPTS as SCRIPT } from '../../cli/board-page/page-scripts.js'

const BOARD_DIR = path.resolve(import.meta.dirname, '../../cli/board-page')
const STYLE = readFileSync(path.join(BOARD_DIR, 'style.css'), 'utf8')
const WRITTEN = '2026-12-02T08:00:00.000Z'
const TICK_MS = 10_000
const NAMES = { drill: 'drill', drillContent: 'drill-content', backlogScroll: 'backlog-scroll', viewKey: 'board:view', dialogPrefix: 'dialog-', busLive: 'bus-live', pulse: 'pulse', titlePrefix: 'board · ', slotPrefix: 'slot-', backlog: 'backlog', staleTicks: 3, dataFile: 'board-data.js', refreshIn: 'refresh-in', round: {} }
const TOKEN = /<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g
const ATTRIBUTE = /([\w:-]+)(?:="([^"]*)")?/g
const VOID_TAGS = new Set(['INPUT'])
const MOCKUP_CLASSES = ['waits-block', 'bevel', 'wA', 'wtabs', 'wtab', 'wtab-you', 'wtab-miko', 'wtab-warn', 'vh', 'to-open', 'to-fold', 'wfold-r', 'wpane', 'l', 'n']
const BOARD_TIMERS = { 'setTimeout(': 2, 'setInterval(': 0, 'requestAnimationFrame(': 2 }
const KEYFRAMES_BEFORE = ['--animation-board-banner-flicker', '--animation-blink', '--animation-bevel-sweep', '--animation-bevel-pass', '--animation-bus-pulse', '--animation-seg-in', '--animation-seg-out', '--animation-flow-shift', '--animation-flow-new', '--animation-rank-in', '--animation-rank-out', '--animation-share-up', '--animation-warnings-glow', '--animation-svc-noise', '--animation-svc-in', '--animation-svc-out']

const YOU: WaitsTab = { tab: 'you', label: 'waits for you', items: ['<span class="ask" data-static>Q1</span>', '<span class="ask" data-static>Q2</span>'] }
const MIKO: WaitsTab = { tab: 'miko', label: 'waits for Miko', items: ['<span class="ask" data-static>Q3</span>'] }
const WARN: WaitsTab = { tab: 'warn', label: 'warnings', items: ['<span class="warning" data-level="red">main is red</span>'] }

interface Dom {
  root: MiniElement
}

class MiniNode {
  parentNode: MiniElement | null = null
  constructor(readonly nodeType: number, readonly nodeName: string, public nodeValue: string | null = null) {}

  remove(): void {
    if (this.parentNode !== null)
      this.parentNode.childNodes = this.parentNode.childNodes.filter(child => child !== this)
    this.parentNode = null
  }
}

class MiniElement extends MiniNode {
  childNodes: MiniNode[] = []
  readonly attrs = new Map<string, string>()
  onload: (() => void) | null = null
  private explicit: boolean | null = null

  constructor(tag: string, private readonly dom: Dom) {
    super(1, tag.toUpperCase())
  }

  get dataset(): Record<string, string> {
    return Object.fromEntries([...this.attrs].filter(([name]) => name.startsWith('data-')).map(([name, value]) => [name.slice(5).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value]))
  }

  get checked(): boolean {
    return this.explicit ?? this.attrs.has('checked')
  }

  set checked(value: boolean) {
    if (value) {
      for (const radio of this.dom.root.descendants().filter(node => node.attrs.get('name') === this.attrs.get('name')))
        radio.explicit = false
    }
    this.explicit = value
  }

  get attributes(): { name: string, value: string }[] {
    return [...this.attrs].map(([name, value]) => ({ name, value }))
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null
  }

  get innerHTML(): string {
    return ''
  }

  set innerHTML(markup: string) {
    this.childNodes = []
    const open: MiniElement[] = [this]
    for (const [, closing, tag, attributes, text] of markup.matchAll(TOKEN)) {
      if (text !== undefined) {
        open.at(-1)!.append(new MiniNode(3, '#text', text))
        continue
      }
      if (closing !== undefined) {
        open.pop()
        continue
      }
      const element = new MiniElement(tag!, this.dom)
      for (const [, name, value] of (attributes ?? '').matchAll(ATTRIBUTE))
        element.attrs.set(name!, value ?? '')
      open.at(-1)!.append(element)
      if (!VOID_TAGS.has(element.nodeName))
        open.push(element)
    }
  }

  append(child: MiniNode): void {
    this.childNodes.push(child)
    child.parentNode = this
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name)
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  addEventListener(): void {}

  descendants(): MiniElement[] {
    return this.childNodes.filter(child => child instanceof MiniElement).flatMap(child => [child, ...child.descendants()])
  }

  querySelectorAll(selector: string): MiniElement[] {
    const attribute = /^\[([\w-]+)\]$/.exec(selector)?.[1]
    return attribute === undefined ? [] : this.descendants().filter(node => node.hasAttribute(attribute))
  }

  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  closest(selector: string): MiniElement | null {
    const attribute = /^\[([\w-]+)\]$/.exec(selector)?.[1]
    if (attribute !== undefined && this.hasAttribute(attribute))
      return this
    return this.parentNode?.closest(selector) ?? null
  }
}

interface Page {
  checkedTab: () => string | undefined
  pick: (tab: string) => void
  rewrite: (tabs: readonly WaitsTab[]) => void
  stored: () => Record<string, unknown>
}

function openPage(tabs: readonly WaitsTab[], stored: Record<string, unknown> = {}): Page {
  const dom = {} as Dom
  const root = new MiniElement('body', dom)
  dom.root = root
  root.innerHTML = `<div id="slot-waits">${waitsBlock(tabs)}</div><dialog id="drill"></dialog><div id="drill-content"></div>`
  const timeouts: (() => void)[] = []
  const appended: MiniElement[] = []
  const listeners = new Map<string, ((event: { target: MiniElement }) => void)[]>()
  const storage = new Map([[NAMES.viewKey, JSON.stringify(stored)]])
  const document = {
    title: '',
    body: { dataset: { written: WRITTEN, tickMs: String(TICK_MS) } },
    head: { appendChild: (child: MiniElement) => appended.push(child) },
    getElementById: (id: string) => root.descendants().find(node => node.getAttribute('id') === id) ?? null,
    createElement: (tag: string) => new MiniElement(tag, dom),
    querySelector: (selector: string) => root.querySelector(selector),
    querySelectorAll: (selector: string) => root.querySelectorAll(selector),
    addEventListener: (name: string, listener: (event: { target: MiniElement }) => void) => listeners.set(name, [...listeners.get(name) ?? [], listener]),
  }
  const context: Record<string, unknown> = {
    BOARD_NAMES: NAMES,
    document,
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    location: { hash: '' },
    addEventListener: () => {},
    setTimeout: (callback: () => void) => timeouts.push(callback),
    Date: { now: () => Date.parse(WRITTEN), parse: Date.parse },
    matchMedia: () => ({ matches: true }),
  }
  context.window = context
  vm.createContext(context)
  vm.runInContext(SCRIPT, context)
  const radios = (): MiniElement[] => root.querySelectorAll('[data-waits-tab]')
  const radio = (tab: string): MiniElement => radios().find(node => node.dataset.waitsTab === tab)!
  let minute = 0
  return {
    checkedTab: () => radios().find(node => node.checked)?.dataset.waitsTab,
    pick: (tab) => {
      const target = radio(tab)
      target.checked = true
      for (const listener of listeners.get('change') ?? [])
        listener({ target })
    },
    rewrite: (next) => {
      minute += 1
      timeouts.at(-1)!()
      context.BOARD = { written: new Date(Date.parse(WRITTEN) + minute * 60_000).toISOString(), tickMs: TICK_MS, slots: { waits: waitsBlock(next) }, filters: [] }
      appended.at(-1)!.onload!()
    },
    stored: () => JSON.parse(storage.get(NAMES.viewKey)!) as Record<string, unknown>,
  }
}

function classesOf(markup: string): Set<string> {
  return new Set([...markup.matchAll(/class="([^"]*)"/g)].flatMap(match => match[1]!.split(' ')))
}

function cssBetween(start: string, end: string): string {
  return STYLE.slice(STYLE.indexOf(start), STYLE.indexOf(end))
}

describe('the waits block: you, Miko and warnings as tabs of one section', () => {
  it('renders one section with a tab and a pane per non-empty list, the first one open, and the mockup classes', () => {
    const markup = waitsBlock([YOU, MIKO, WARN])
    expect(markup.match(/<section /g)).toHaveLength(1)
    expect(markup.startsWith('<section class="waits-block bevel wA" aria-label="Waits"><div class="wtabs">')).toBe(true)
    expect(markup).toContain(`<span class="wtab" data-tab="you"><input class="vh wtab-you" id="${WAITS_RADIO_NAME}-you" type="radio" name="${WAITS_RADIO_NAME}" data-waits-tab="you" checked><label for="${WAITS_RADIO_NAME}-you" class="to-open"><span class="l">waits for you<span class="n">2</span></span></label><label for="${WAITS_RADIO_NAME}-${WAITS_FOLD}" class="to-fold"><span class="l">waits for you<span class="n">2</span></span></label></span>`)
    expect(markup).toContain('<span class="l">waits for Miko<span class="n">1</span></span>')
    expect(markup).toContain('<span class="l">warnings<span class="n">1</span></span>')
    expect(markup).toContain(`<input class="vh wfold-r" id="${WAITS_RADIO_NAME}-${WAITS_FOLD}" type="radio" name="${WAITS_RADIO_NAME}" data-waits-tab="${WAITS_FOLD}"></div>`)
    expect(markup.match(/ checked/g)).toHaveLength(1)
    expect(markup).toContain(`<div class="wpane" data-tab="warn">${WARN.items[0]}</div></section>`)
    expect([...classesOf(markup)].sort()).toEqual([...MOCKUP_CLASSES, 'ask', 'warning'].sort())
  })

  it('a list with no items gets no tab and no pane, the first shown tab is the open one, and no list renders nothing', () => {
    const onlyWarnings = waitsBlock([{ ...YOU, items: [] }, { ...MIKO, items: [] }, WARN])
    expect(onlyWarnings).not.toContain('data-tab="you"')
    expect(onlyWarnings).not.toContain('data-tab="miko"')
    expect(onlyWarnings).not.toContain('wtab-you')
    expect(onlyWarnings).toContain('data-waits-tab="warn" checked')
    expect(onlyWarnings).toContain('wfold-r')
    expect(waitsBlock([{ ...YOU, items: [] }, { ...MIKO, items: [] }, { ...WARN, items: [] }])).toBe('')
  })

  it('the fold and the tabs are radio and label markup in CSS: the open tab folds, any tab unfolds, the fold keeps counters and glow', () => {
    const css = cssBetween('.waits-block::before {', '\n.warning {')
    expect(css).toContain('.waits-block:has(.wtab-you:checked) .wpane[data-tab="you"]')
    expect(css).toContain('.waits-block:has(.wtab-warn:checked) .wtab[data-tab="warn"] {')
    expect(css).toMatch(/& \.to-open \{ display: none; \}\n {2}& \.to-fold \{ display: contents; \}/)
    expect(css).toContain('& .to-fold { display: none; }')
    expect(css).toContain('.waits-block:has(.wfold-r:checked) {\n  --edge: 2px;\n  inline-size: fit-content;')
    expect(css).toContain('.waits-block:has(.wfold-r:checked)::before { background: conic-gradient(from var(--a), var(--signal), var(--amber), var(--signal)); animation: --animation-warnings-glow 4s linear infinite; }')
    expect(css).not.toMatch(/\.waits-block:has\(\.wfold-r:checked\)[^{]*\.(?:n|wtab|l)\b[^{]*\{[^}]*display: none/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|oklch\(\d/i)
    expect(STYLE).toContain('.waits-block:has(.wfold-r:checked)::before { animation: none; }')
    expect(STYLE).not.toContain('warning-strip')
    expect([...STYLE.matchAll(/@keyframes (\S+)/g)].map(match => match[1])).toEqual(KEYFRAMES_BEFORE)
    for (const [timer, count] of Object.entries(BOARD_TIMERS))
      expect(SCRIPT.split(timer).length - 1, timer).toBe(count)
    expect(SCRIPT).not.toContain('warningsCollapsed')
    expect(SCRIPT).not.toContain('data-warnings-toggle')
  })

  it('the open tab and the fold survive the section being rewritten, and a stored state is stamped on load', () => {
    const page = openPage([YOU, MIKO, WARN])
    expect(page.checkedTab()).toBe('you')
    page.pick('warn')
    expect(page.stored()).toMatchObject({ waitsTab: 'warn' })
    page.rewrite([YOU, MIKO, WARN])
    expect(page.checkedTab()).toBe('warn')
    page.pick(WAITS_FOLD)
    expect(page.stored()).toMatchObject({ waitsTab: WAITS_FOLD })
    page.rewrite([YOU, WARN])
    expect(page.checkedTab()).toBe(WAITS_FOLD)
    page.pick('you')
    page.rewrite([{ ...YOU, items: [...YOU.items, '<span class="ask" data-static>Q4</span>'] }, WARN])
    expect(page.checkedTab()).toBe('you')
    page.pick('warn')
    page.rewrite([YOU])
    expect(page.checkedTab()).toBe('you')
    expect(openPage([YOU, MIKO, WARN], { waitsTab: WAITS_FOLD }).checkedTab()).toBe(WAITS_FOLD)
    expect(openPage([YOU, MIKO], { waitsTab: 'warn' }).checkedTab()).toBe('you')
  })
})
