import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { renderShell } from '../../cli/board-page.js'
import { BOARD_SERVER_DAEMON, boardServerDaemon, daemonOf, installedDaemons } from '../../cli/board-page/daemon-catalog.js'
import { daemonsCell, mikoBay } from '../../cli/board-page/miko-panel.js'
import { PAGE_SCRIPTS } from '../../cli/board-page/page-scripts.js'

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../..')
const NAMES = JSON.parse(/window\.BOARD_NAMES = (\{.*\});\n/.exec(renderShell('0.0.0', null))![1]!) as Record<string, unknown>
const TICK_MS = 10_000
const START = Date.parse('2026-12-26T12:00:00.000Z')
const NO_GRANTS = { allow: new Set<string>(), excluded: new Set<string>() }
const SKILL = daemonOf('lab', '---\nname: lab\ndaemon: LAB\n---\n')!
const TOKEN = /<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g
const ATTRIBUTE = /([\w:-]+)(?:="([^"]*)")?/g
const SIMPLE = /^(?:\.([\w-]+)|\[([\w-]+)\])$/

class PageText {
  readonly nodeType = 3
  readonly nodeName = '#text'
  parentNode: PageElement | null = null

  constructor(public nodeValue: string) {}

  get textContent(): string {
    return this.nodeValue
  }

  get nextSibling(): PageNode | null {
    return after(this)
  }

  remove(): void {
    this.parentNode?.drop(this)
  }
}

class PageElement {
  readonly nodeType = 1
  readonly nodeName: string
  readonly attrs = new Map<string, string>()
  readonly style = { setProperty: (): void => {} }
  childNodes: PageNode[] = []
  parentNode: PageElement | null = null
  src = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(tag: string) {
    this.nodeName = tag.toUpperCase()
  }

  get content(): PageElement {
    return this
  }

  get attributes(): { name: string, value: string }[] {
    return [...this.attrs].map(([name, value]) => ({ name, value }))
  }

  get dataset(): Record<string, string> {
    return Object.fromEntries([...this.attrs].filter(([name]) => name.startsWith('data-')).map(([name, value]) => [name.slice('data-'.length).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value]))
  }

  get hidden(): boolean {
    return this.attrs.has('hidden')
  }

  set hidden(on: boolean) {
    if (on)
      this.attrs.set('hidden', '')
    else
      this.attrs.delete('hidden')
  }

  get firstChild(): PageNode | null {
    return this.childNodes[0] ?? null
  }

  get nextSibling(): PageNode | null {
    return after(this)
  }

  get textContent(): string {
    return this.childNodes.map(child => child.textContent).join('')
  }

  set textContent(text: string) {
    this.childNodes = []
    this.insertBefore(new PageText(text), null)
  }

  get innerHTML(): string {
    return ''
  }

  set innerHTML(markup: string) {
    this.childNodes = []
    parseInto(this, markup)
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

  getBoundingClientRect(): { height: number } {
    return { height: 0 }
  }

  addEventListener(): void {}

  drop(child: PageNode): void {
    this.childNodes = this.childNodes.filter(each => each !== child)
    child.parentNode = null
  }

  insertBefore(child: PageNode, before: PageNode | null): void {
    child.remove()
    this.childNodes.splice(before === null ? this.childNodes.length : this.childNodes.indexOf(before), 0, child)
    child.parentNode = this
  }

  remove(): void {
    this.parentNode?.drop(this)
  }

  descendants(): PageElement[] {
    return this.childNodes.filter(child => child instanceof PageElement).flatMap(child => [child, ...child.descendants()])
  }

  matches(selector: string): boolean {
    return selector.split(',').some((each) => {
      const [, name, attribute] = SIMPLE.exec(each.trim()) ?? []
      if (name !== undefined)
        return (this.getAttribute('class') ?? '').split(' ').includes(name)
      return attribute !== undefined && this.hasAttribute(attribute)
    })
  }

  querySelectorAll(selector: string): PageElement[] {
    return this.descendants().filter(node => node.matches(selector))
  }

  querySelector(selector: string): PageElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  closest(selector: string): PageElement | null {
    return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null
  }
}

type PageNode = PageElement | PageText

function after(node: PageNode): PageNode | null {
  const siblings = node.parentNode?.childNodes ?? []
  return siblings[siblings.indexOf(node) + 1] ?? null
}

function parseInto(root: PageElement, markup: string): void {
  let at = root
  for (const [, closing, tag, attributes, selfClosing, text] of markup.matchAll(TOKEN)) {
    if (text !== undefined) {
      at.insertBefore(new PageText(text), null)
      continue
    }
    if (closing !== undefined) {
      at = at.parentNode!
      continue
    }
    const element = new PageElement(tag!)
    for (const [, name, value] of attributes!.matchAll(ATTRIBUTE))
      element.setAttribute(name!, value ?? '')
    at.insertBefore(element, null)
    if (selfClosing === '')
      at = element
  }
}

function cell(loadedSkills: readonly string[] = [], mutations: string[] = []): string {
  const daemons = installedDaemons([{ ...SKILL, mutations }, boardServerDaemon('serves the page')], loadedSkills, NO_GRANTS)
  return daemonsCell({ daemons, reader: 'reader', loadedIn: 'heartbeat' }, LORE)
}

function rowOf(root: PageElement, daemon: string): PageElement {
  return root.querySelectorAll('.daemon-row').find(row => row.querySelector('.nm')?.textContent === daemon)!
}

function shownState(root: PageElement, daemon: string): { states: (string | null)[], words: string[] } {
  const row = rowOf(root, daemon)
  const places = ['.dsum', '.daemon-slot', '.daemon-pane', '.tagd'].map(selector => row.querySelector(selector)!)
  return { states: places.map(node => node.getAttribute('data-state')), words: ['.tagd', '.pane-tag'].map(selector => row.querySelector(selector)!.textContent) }
}

function everywhere(state: string, word: string): { states: string[], words: string[] } {
  return { states: [state, state, state, state], words: [word, word] }
}

const LOADED = everywhere('loaded', 'LOADED')
const SLEEPING = everywhere('sleep', 'SLEEPING')
const NOT_READ = everywhere('unread', 'NOT READ')

function openPage(protocol: string, html: string) {
  const root = new PageElement('body')
  root.innerHTML = `<div id="slot-services">${html}</div><dialog id="${String(NAMES.drill)}"></dialog>`
  const requests: PageElement[] = []
  const timers: (() => void)[] = []
  let now = START
  const document = {
    title: '',
    body: { dataset: { written: new Date(START).toISOString(), tickMs: String(TICK_MS) } },
    head: { appendChild: (script: PageElement) => requests.push(script) },
    getElementById: (id: string) => root.descendants().find(node => node.getAttribute('id') === id) ?? null,
    createElement: (tag: string) => new PageElement(tag),
    querySelector: (selector: string) => root.querySelector(selector),
    querySelectorAll: (selector: string) => root.querySelectorAll(selector),
    addEventListener: () => {},
  }
  const context: Record<string, unknown> = { BOARD_NAMES: NAMES, document, localStorage: { getItem: () => null, setItem: () => {} }, location: { protocol, hash: '', search: '' }, addEventListener: () => {}, setTimeout: (run: () => void) => timers.push(run), Date: { now: () => now, parse: Date.parse } }
  context.window = context
  vm.runInNewContext(PAGE_SCRIPTS, context)
  const tick = (): void => {
    now += TICK_MS
    timers.at(-1)!()
  }
  const written = (): string => new Date(now).toISOString()
  const whole = (next: string): void => {
    tick()
    context.BOARD = { written: written(), tickMs: TICK_MS, slots: { services: next }, filters: [], alarms: [], hashes: { services: 'first' } }
    requests.at(-1)!.onload!()
  }
  const stamp = (hashes: Record<string, string>): PageElement[] => {
    tick()
    const asked = requests.length
    context.BOARD_STAMP = { written: written(), tickMs: TICK_MS, filters: [], alarms: [], hashes }
    requests.at(-1)!.onload!()
    return requests.slice(asked)
  }
  const section = (script: PageElement, name: string, hash: string, next: string): void => {
    (context.BOARD_SECTION as (name: string, hash: string, html: string) => void)(name, hash, next)
    script.onload!()
  }
  const fail = (): void => {
    tick()
    requests.at(-1)!.onerror!()
  }
  const noneLoadedShown = (): boolean => root.querySelectorAll('.none-chip').some(chip => !chip.hidden)
  return { root, requests, timers, whole, stamp, section, fail, noneLoadedShown }
}

describe('the state of a process is read by the open page', () => {
  it('a server that answers is shown LOADED with an empty list of skills, and the count of the head agrees', () => {
    for (const protocol of ['http:', 'https:']) {
      const page = openPage(protocol, cell())
      expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(NOT_READ)
      expect(page.noneLoadedShown()).toBe(true)
      page.whole(cell())
      expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(LOADED)
      expect(shownState(page.root, 'LAB')).toEqual(SLEEPING)
      expect(page.noneLoadedShown()).toBe(false)
      expect(page.root.querySelector('.daemons-chip')!.textContent).toBe('INSTALLED · 2')
    }
  })

  it('a skill named board does not make the board server LOADED', () => {
    const bay = mikoBay(REPOSITORY_ROOT, ['board', BOARD_SERVER_DAEMON], LORE, undefined, () => false, '', NO_GRANTS)
    const server = bay.daemons.daemons.find(daemon => daemon.daemon === BOARD_SERVER_DAEMON)!
    expect(server).toEqual({ kind: 'process', daemon: BOARD_SERVER_DAEMON, sketch: null, description: LORE.boardTerminal.daemon, state: 'unread', installed: true })
    const page = openPage('file:', daemonsCell(bay.daemons, LORE))
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(NOT_READ)
    expect(page.noneLoadedShown()).toBe(true)
  })

  it('the mark turns to SLEEPING when the server stops answering and survives a board update', () => {
    const page = openPage('http:', cell())
    page.whole(cell())
    const [services] = page.stamp({ services: 'second' })
    page.section(services!, 'services', 'second', cell([], ['ver_new']))
    expect(rowOf(page.root, 'LAB').querySelector('.mut')!.textContent).toBe('ver_new')
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(LOADED)
    expect(page.noneLoadedShown()).toBe(false)

    const [updated, lost] = page.stamp({ services: 'third', flow: 'lost' })
    page.section(updated!, 'services', 'third', cell([], ['ver_newer']))
    lost!.onerror!()
    expect(rowOf(page.root, 'LAB').querySelector('.mut')!.textContent).toBe('ver_newer')
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(SLEEPING)
    expect(page.noneLoadedShown()).toBe(true)

    page.stamp({ services: 'third' })
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(LOADED)
    page.fail()
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(SLEEPING)
    page.fail()
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(SLEEPING)
    expect(page.noneLoadedShown()).toBe(true)
  })

  it('a page opened from disk says the state was not read, and a process shows no mutation line', () => {
    const page = openPage('file:', cell())
    page.whole(cell())
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(NOT_READ)
    page.fail()
    expect(shownState(page.root, BOARD_SERVER_DAEMON)).toEqual(NOT_READ)
    expect(page.noneLoadedShown()).toBe(true)
    const mutationLines = (daemon: string): number => rowOf(page.root, daemon).querySelectorAll('.d, .pane-head, .pane-mutations, .daemon-mutations').length
    expect([mutationLines(BOARD_SERVER_DAEMON), mutationLines('LAB')]).toEqual([0, 4])
    expect(rowOf(page.root, BOARD_SERVER_DAEMON).textContent).not.toMatch(/mutation/i)
  })

  it('the head draws no chip that says none is loaded while a skill is loaded, whatever the server does', () => {
    const page = openPage('http:', cell(['lab']))
    expect(page.noneLoadedShown()).toBe(false)
    page.whole(cell(['lab']))
    page.fail()
    expect(shownState(page.root, 'LAB')).toEqual(LOADED)
    expect(page.noneLoadedShown()).toBe(false)
  })

  it('the mark adds no request and no timer to those the page makes from disk', () => {
    const counts = ['http:', 'file:'].map((protocol) => {
      const page = openPage(protocol, cell())
      page.whole(cell())
      page.stamp({ services: 'first' })
      page.fail()
      return [page.requests.length, page.timers.length]
    })
    expect(counts[0]).toEqual(counts[1])
    expect(counts[0]![0]).toBe(3)
  })

  it('the words of the three states are the same in the lore and in its plain twin', () => {
    for (const lore of [LORE, PLAIN_LORE])
      expect((['loaded', 'sleep', 'unread'] as const).map(state => lore.boardDaemonState(state))).toEqual(['LOADED', 'SLEEPING', 'NOT READ'])
    expect(NAMES.process).toEqual({ attribute: 'data-process', words: { loaded: 'LOADED', sleep: 'SLEEPING' } })
  })
})
