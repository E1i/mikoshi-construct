import type { SourceLinks } from '../src/atlas/source-link.js'
import type { AtlasMechanics } from '../src/atlas/view.js'
import { tmpdir } from 'node:os'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { renderAtlas } from '../src/atlas/page.js'
import { editorTemplate, RELATIVE_LINKS } from '../src/atlas/source-link.js'
import { THEME_BUTTON_ID, THEME_KEY, THEME_SCRIPT } from '../src/atlas/theme.js'
import { repositoryFilesAt } from '../src/detect/repository-files.js'
import { parseModel } from '../src/model/schema.js'
import { deriveModelState } from '../src/model/state.js'

type Listener = (event: FakeEvent) => void

class FakeEvent {
  target: FakeElement | null = null
  constructor(readonly type: string, readonly init: { bubbles?: boolean } = {}) {}
  get bubbles(): boolean {
    return this.init.bubbles === true
  }

  preventDefault(): void {}
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' }

class FakeElement {
  readonly attributes = new Map<string, string>()
  readonly listeners = new Map<string, Listener[]>()
  children: FakeElement[] = []
  hidden = false
  value = ''
  private html = ''

  constructor(readonly parent: FakeElement | null = null) {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener])
  }

  set innerHTML(html: string) {
    this.html = html
    this.children = [...html.matchAll(/<(?:g|button)\s([^>]*)>/g)].map((match) => {
      const element = new FakeElement(this)
      for (const [, name, value] of match[1]!.matchAll(/([\w-]+)="([^"]*)"/g))
        element.setAttribute(name!, value!.replaceAll(/&(?:amp|lt|gt|quot);/g, entity => ENTITIES[entity]!))
      return element
    })
  }

  get innerHTML(): string {
    return this.html
  }

  querySelectorAll(selector: string): FakeElement[] {
    const name = /^\[([\w-]+)\]$/.exec(selector)![1]!
    return this.children.filter(child => child.attributes.has(name))
  }

  closest(selector: string): FakeElement | null {
    const names = selector.split(',').map(part => /\[([\w-]+)\]/.exec(part)![1]!)
    return names.some(name => this.attributes.has(name)) ? this : null
  }

  dispatchEvent(event: FakeEvent): boolean {
    event.target ??= this
    this.listeners.get(event.type)?.forEach(listener => listener(event))
    if (event.bubbles)
      this.parent?.dispatchEvent(event)
    return true
  }

  getBoundingClientRect(): { left: number, top: number, width: number, height: number } {
    return { left: 0, top: 0, width: 1200, height: 800 }
  }

  getBBox(): { width: number, height: number } {
    return { width: 900, height: 600 }
  }
}

interface Run {
  page: Record<string, FakeElement>
  delivered: string[]
  window: FakeElement
  location: { hash: string, href?: string }
}

const IDS = ['atlas-svg', 'atlas-viewport', 'atlas-panel', 'atlas-tip', 'atlas-search', 'atlas-results', 'atlas-legend', 'atlas-hidden', 'atlas-sort', THEME_BUTTON_ID]

function run(script: string, hash: string, href?: string): Run {
  const page = Object.fromEntries(IDS.map(id => [id, new FakeElement()])) as Record<string, FakeElement>
  const viewport = page['atlas-viewport']!
  const delivered: string[] = []
  const register = viewport.addEventListener.bind(viewport)
  viewport.addEventListener = (type, listener) => register(type, type === 'click'
    ? (event) => {
        delivered.push(event.target?.getAttribute('data-file') ?? event.target?.getAttribute('data-node') ?? '')
        listener(event)
      }
    : listener)
  const context = {
    document: { getElementById: (id: string) => page[id] },
    window: new FakeElement(),
    location: { hash, href },
    MouseEvent: FakeEvent,
  }
  vm.runInNewContext(script, context)
  return { page, delivered, window: context.window, location: context.location }
}

function click(target: Run, attribute: string, value: string): void {
  const element = target.page['atlas-viewport']!.querySelectorAll(`[${attribute}]`).find(candidate => candidate.getAttribute(attribute) === value)
  expect(element, `${attribute}=${value} is drawn`).toBeDefined()
  element!.dispatchEvent(new FakeEvent('click', { bubbles: true }))
}

const DOCUMENT = { modelVersion: 6, facts: [], claims: [], hypotheses: [], stages: [], nodes: [], links: [] }

const FILES = ['packages/app/src/main.ts', 'packages/core/src/index.ts', 'packages/core/src/price.ts', 'packages/core/src/tax.ts']

const MECHANICS: AtlasMechanics = {
  contours: [
    { id: '.', name: 'shop', kind: 'package', declaredBy: 'package.json', entries: [] },
    { id: 'packages/core', name: '@shop/core', kind: 'workspace', declaredBy: 'packages/core/package.json', entries: ['packages/core/src/index.ts'] },
  ],
  components: FILES.map(file => ({ id: file, path: file, relations: 'found' as const })),
  relations: [
    { from: 'packages/app/src/main.ts', to: 'packages/core/src/price.ts', kind: 'imports', specifier: '../../core/src/price.js', status: 'found', source: { path: 'packages/app/src/main.ts', line: 2 } },
    { from: 'packages/core/src/price.ts', to: 'packages/core/src/tax.ts', kind: 'imports', specifier: './tax.js', status: 'found', source: { path: 'packages/core/src/price.ts', line: 1 } },
  ],
}

function pageOf(interpretation?: unknown, mechanics: AtlasMechanics = MECHANICS): string {
  const model = parseModel(JSON.stringify(interpretation == null ? DOCUMENT : { ...DOCUMENT, interpretation }), 'M')
  return renderAtlas({ repo: { name: { text: 'shop', from: 'package.json' } }, model, states: deriveModelState(model, repositoryFilesAt(tmpdir())), mechanics }, 'construct.model.json')
}

function scriptOf(html: string): string {
  return /<script>([\s\S]*?)<\/script>/.exec(html)![1]!
}

const TARGET = 'packages/core/src/price.ts'

describe('the page script reaches a file by the same handler a reader\'s click runs', () => {
  it('a click on a file and a navigation to its hash run the same handler', () => {
    const script = scriptOf(pageOf())
    const navigated = run(script, `#${TARGET}`)
    expect(navigated.delivered.at(-1)).toBe(TARGET)

    const clicked = run(script, '')
    expect(clicked.page['atlas-panel']!.getAttribute('data-file')).toBeNull()
    const steps = navigated.delivered
    for (const step of steps)
      click(clicked, step === TARGET ? 'data-file' : 'data-node', step)
    expect(clicked.delivered).toEqual(steps)

    for (const reached of [navigated, clicked]) {
      const panel = reached.page['atlas-panel']!
      expect(panel.getAttribute('data-file')).toBe(TARGET)
      expect(panel.innerHTML).toContain('data-at="packages/app/src/main.ts:2"')
      expect(panel.innerHTML).toContain('data-at="packages/core/src/price.ts:1"')
    }
    expect(navigated.page['atlas-panel']!.innerHTML).toBe(clicked.page['atlas-panel']!.innerHTML)
  })

  it('reaches the file a changed hash names by the same handler the load runs', () => {
    const script = scriptOf(pageOf())
    const changed = run(script, '')
    changed.location.hash = `#${TARGET}`
    changed.window.dispatchEvent(new FakeEvent('hashchange'))
    expect(changed.delivered).toEqual(run(script, `#${TARGET}`).delivered)
    expect(changed.page['atlas-panel']!.getAttribute('data-file')).toBe(TARGET)
  })

  it('opens a file another contour\'s component names by its real state, in the contour that holds it', () => {
    const misplaced = 'packages/app/src/main.ts'
    const html = pageOf({ authoredBy: 'discovery', components: [{ id: 'wrong', contour: 'packages/core', name: 'Wrong', purpose: 'Names a file the root holds', files: [misplaced] }] })
    const navigated = run(scriptOf(html), `#${misplaced}`)
    const panel = navigated.page['atlas-panel']!
    expect(panel.getAttribute('data-file')).toBe(misplaced)
    expect(panel.innerHTML).toContain('<p data-state="held">held</p>')
    expect(navigated.delivered).toEqual(['c:.', 'k:.:dir:packages', misplaced])
    click(navigated, 'data-node', 'k:packages/core:wrong')
    expect(panel.innerHTML).toContain(`data-misplaced="${misplaced}"`)
  })

  it('reaches no file and draws no panel for a hash that names none', () => {
    const navigated = run(scriptOf(pageOf()), '#no/such/file.ts')
    expect(navigated.delivered).toEqual([])
    expect(navigated.page['atlas-panel']!.getAttribute('data-file')).toBeNull()
  })

  it('finds a file by name and opens it through the same handler', () => {
    const searched = run(scriptOf(pageOf()), '')
    const search = searched.page['atlas-search']!
    search.value = 'price'
    search.dispatchEvent(new FakeEvent('input'))
    const results = searched.page['atlas-results']!
    expect(results.children.map(child => child.getAttribute('data-reveal'))).toEqual([TARGET])
    results.children[0]!.dispatchEvent(new FakeEvent('click', { bubbles: true }))
    expect(searched.delivered.at(-1)).toBe(TARGET)
    expect(searched.page['atlas-panel']!.getAttribute('data-file')).toBe(TARGET)
  })
})

const SRC_A = 'packages/a/src/x.ts'
const LIB_A = 'packages/a/lib/y.ts'
const INDEX_B = 'packages/b/src/index.ts'
const INNER_B = 'packages/b/src/inner.ts'
const SRC_C = 'packages/c/src/q.ts'
const COMPONENT_A = 'k:packages/a:dir:packages/a/src'
const COMPONENT_B = 'k:packages/b:dir:packages/b/src'
const KINDS = ['inside', 'through', 'bypass', 'direct', 'runs', 'file']

function found(from: string, to: string, line: number, kind: 'imports' | 'runs' = 'imports', specifier = './x.js'): AtlasMechanics['relations'][number] {
  return { from, to, kind, specifier, status: 'found', source: { path: from, line } }
}

const SPREAD: AtlasMechanics = {
  contours: [
    { id: '.', name: 'shop', kind: 'package', declaredBy: 'package.json', entries: [] },
    { id: 'packages/a', name: 'a', kind: 'workspace', declaredBy: 'packages/a/package.json', entries: [] },
    { id: 'packages/b', name: 'b', kind: 'workspace', declaredBy: 'packages/b/package.json', entries: [INDEX_B] },
    { id: 'packages/c', name: 'c', kind: 'workspace', declaredBy: 'packages/c/package.json', entries: [] },
  ],
  components: ['package.json', SRC_A, LIB_A, INDEX_B, INNER_B, 'packages/b/lib/z.ts', SRC_C, 'packages/c/lib/r.ts'].map(file => ({ id: file, path: file, relations: 'found' as const })),
  relations: [
    found(SRC_A, INNER_B, 1),
    found(LIB_A, INDEX_B, 1),
    { from: SRC_C, to: null, kind: 'imports', specifier: './gone.js', status: 'unknown', source: { path: SRC_C, line: 1 } },
    found('package.json', INDEX_B, 3, 'runs', 'build'),
  ],
}

function boxes(target: Run): FakeElement[] {
  return target.page['atlas-viewport']!.querySelectorAll('[data-node]').filter(element => element.getAttribute('class') === 'box')
}

function edges(target: Run): FakeElement[] {
  return target.page['atlas-viewport']!.querySelectorAll('[data-arrow]')
}

function toggle(target: Run, kind: string): void {
  const button = new FakeElement(target.page['atlas-legend']!)
  button.setAttribute('data-filter', kind)
  button.dispatchEvent(new FakeEvent('click', { bubbles: true }))
}

function problems(target: Run): Record<string, string | null> {
  return Object.fromEntries(boxes(target).filter(element => element.getAttribute('data-kind') !== 'component').map(element => [element.getAttribute('data-node')!, element.getAttribute('data-problem')]))
}

describe('the map reads as a selection, a filter and a search', () => {
  it('a selected node lights its edges and neighbours and dims the rest', () => {
    const selected = run(scriptOf(pageOf(undefined, SPREAD)), '')
    expect(edges(selected).every(edge => !edge.attributes.has('data-near') && !edge.attributes.has('data-dim'))).toBe(true)
    click(selected, 'data-node', COMPONENT_A)
    const lit = (elements: FakeElement[]): string[] => elements.filter(element => element.attributes.has('data-near')).map(element => element.getAttribute('data-node') ?? element.getAttribute('data-arrow')!)
    expect(lit(boxes(selected)).sort()).toEqual([COMPONENT_A, COMPONENT_B])
    expect(boxes(selected).filter(element => element.attributes.has('data-dim')).length).toBe(boxes(selected).length - 2)
    expect(lit(edges(selected))).toHaveLength(1)
    expect(edges(selected).filter(edge => edge.attributes.has('data-dim'))).toHaveLength(edges(selected).length - 1)
  })

  it('a folded group keeps its unknown or bypass mark under every filter', () => {
    const folded = run(scriptOf(pageOf(undefined, SPREAD)), '')
    click(folded, 'data-node', 'c:packages/b')
    click(folded, 'data-node', 'c:packages/c')
    const expected = { 'c:packages/b': 'bypass', 'c:packages/c': 'unknown' }
    expect(Object.fromEntries(Object.entries(problems(folded)).filter(([, mark]) => mark !== null))).toEqual(expected)
    const drawn = edges(folded).length
    expect(drawn).toBeGreaterThan(0)
    for (const kind of KINDS) {
      toggle(folded, kind)
      expect(Object.fromEntries(Object.entries(problems(folded)).filter(([, mark]) => mark !== null))).toEqual(expected)
      expect(folded.page['atlas-hidden']!.innerHTML).toContain(kind)
    }
    expect(edges(folded)).toHaveLength(0)
    expect(folded.page['atlas-hidden']!.hidden).toBe(false)
    for (const kind of KINDS)
      toggle(folded, kind)
    expect(edges(folded)).toHaveLength(drawn)
    expect(folded.page['atlas-hidden']!.hidden).toBe(true)
  })

  it('search finds an entry point and reveal focuses it', () => {
    const searched = run(scriptOf(pageOf(undefined, SPREAD)), '')
    const search = searched.page['atlas-search']!
    search.value = 'build'
    search.dispatchEvent(new FakeEvent('input'))
    const results = searched.page['atlas-results']!
    expect(results.children.map(child => child.getAttribute('data-reveal-node'))).toEqual(['e:package.json#build'])
    const before = searched.page['atlas-viewport']!.getAttribute('transform')
    results.children[0]!.dispatchEvent(new FakeEvent('click', { bubbles: true }))
    expect(searched.page['atlas-viewport']!.getAttribute('transform')).not.toBe(before)
    expect(searched.page['atlas-panel']!.innerHTML).toContain(`data-runs="${INDEX_B}"`)
    expect(boxes(searched).find(element => element.getAttribute('data-node') === 'e:package.json#build')!.getAttribute('aria-current')).toBe('true')

    search.value = 'index'
    search.dispatchEvent(new FakeEvent('input'))
    results.children.find(child => child.getAttribute('data-reveal') === INDEX_B)!.dispatchEvent(new FakeEvent('click', { bubbles: true }))
    expect(searched.page['atlas-panel']!.getAttribute('data-file')).toBe(INDEX_B)
  })

  it('search finds a contour and a component by name', () => {
    const searched = run(scriptOf(pageOf(undefined, SPREAD)), '')
    const search = searched.page['atlas-search']!
    search.value = 'packages/c/lib'
    search.dispatchEvent(new FakeEvent('input'))
    const results = searched.page['atlas-results']!
    expect(results.children.map(child => child.getAttribute('data-reveal-node'))).toEqual(['k:packages/c:dir:packages/c/lib'])
    results.children[0]!.dispatchEvent(new FakeEvent('click', { bubbles: true }))
    expect(boxes(searched).find(element => element.getAttribute('data-node') === 'k:packages/c:dir:packages/c/lib')!.getAttribute('aria-current')).toBe('true')
  })

  it('sorts the parts of a contour by edge count and back to the declared order', () => {
    const sorted = run(scriptOf(pageOf(undefined, SPREAD)), '')
    const order = (): string[] => boxes(sorted).filter(element => element.getAttribute('data-node')!.startsWith('k:packages/b:')).map(element => element.getAttribute('data-node')!)
    const declared = order()
    const press = (key: string): void => {
      const button = new FakeElement(sorted.page['atlas-sort']!)
      button.setAttribute('data-sort', key)
      button.dispatchEvent(new FakeEvent('click', { bubbles: true }))
    }
    press('name')
    expect(order()).toEqual([...declared].sort())
    press('edges')
    expect(order()[0]).toBe(COMPONENT_B)
    press('edges')
    expect(order()).toEqual(declared)
  })
})

describe('the data the script carries', () => {
  it('keeps a hostile name and purpose inside the one data block', () => {
    const html = pageOf({ authoredBy: 'discovery', components: [{ id: 'x', contour: 'packages/core', name: '</script><script>alert(1)</script>', purpose: `<!-- ${String.fromCharCode(0x2028)} & </SCRIPT>`, files: ['packages/core/src/tax.ts'] }] })
    expect(html.match(/<script/gi)).toHaveLength(1)
    expect(html.match(/<\/script/gi)).toHaveLength(1)
    const navigated = run(scriptOf(html), '#packages/core/src/tax.ts')
    expect(navigated.page['atlas-panel']!.getAttribute('data-file')).toBe('packages/core/src/tax.ts')
  })
})

describe('a source link opens where the manifest and the remote say', () => {
  const SOURCE = 'src/x.ts'
  const LINKED: AtlasMechanics = {
    components: [SOURCE, 'src/y.ts'].map(file => ({ id: file, path: file, relations: 'found' as const })),
    relations: [found(SOURCE, 'src/y.ts', 7, 'imports', './y.js')],
  }

  function linkedPage(links: SourceLinks): string {
    const model = parseModel(JSON.stringify(DOCUMENT), 'M')
    return renderAtlas({ repo: { name: { text: 'shop', from: 'package.json' } }, model, states: deriveModelState(model, repositoryFilesAt(tmpdir())), mechanics: LINKED, links }, 'construct.model.json', '..')
  }

  it('with the vscode template a source link is vscode://file/<root from location>/src/x.ts:N', () => {
    const opened = run(scriptOf(linkedPage({ template: editorTemplate('vscode'), remote: null })), `#${SOURCE}`, `file:///Users/someone/my%20shop/.construct/atlas.html#${SOURCE}`)
    const panel = opened.page['atlas-panel']!.innerHTML
    expect(panel).toContain(`href="vscode://file/Users/someone/my%20shop/${SOURCE}:7"`)
    expect(panel).toContain(`href="vscode://file/Users/someone/my%20shop/${SOURCE}:1" data-source=""`)
  })

  it('a page opened over http skips the editor template for the remote, then for the relative link', () => {
    const remote = 'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567'
    const served = run(scriptOf(linkedPage({ template: editorTemplate('vscode'), remote })), `#${SOURCE}`, `http://localhost/atlas.html#${SOURCE}`)
    expect(served.page['atlas-panel']!.innerHTML).toContain(`href="${remote}/${SOURCE}#L7"`)
    const relative = run(scriptOf(linkedPage(RELATIVE_LINKS)), `#${SOURCE}`, `file:///Users/someone/shop/.construct/atlas.html#${SOURCE}`)
    expect(relative.page['atlas-panel']!.innerHTML).toContain(`href="../${SOURCE}" data-source=""`)
  })

  it('refuses a template whose scheme runs script, and keeps the relative link', () => {
    expect(editorTemplate('javascript:alert({abs})')).toBeNull()
    expect(editorTemplate('vscode://file/{abs}:{line}')).toBe('vscode://file/{abs}:{line}')
    expect(editorTemplate(undefined)).toBeNull()
  })
})

function themed(stored: string | null, prefersLight: boolean): { root: FakeElement, button: FakeElement, storage: Map<string, string> } {
  const root = new FakeElement()
  const button = new FakeElement()
  const storage = new Map(stored == null ? [] : [[THEME_KEY, stored]])
  const context = {
    document: { documentElement: root, getElementById: (id: string) => (id === THEME_BUTTON_ID ? button : undefined) },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    matchMedia: () => ({ matches: prefersLight }),
  }
  vm.runInNewContext(THEME_SCRIPT, context)
  return { root, button, storage }
}

describe('the theme button switches the scheme and remembers it', () => {
  it('follows the system scheme until clicked, then flips it and stores the choice', () => {
    for (const [prefersLight, next] of [[false, 'light'], [true, 'dark']] as const) {
      const page = themed(null, prefersLight)
      expect(page.root.getAttribute('data-theme')).toBeNull()
      page.button.dispatchEvent(new FakeEvent('click'))
      expect(page.root.getAttribute('data-theme')).toBe(next)
      expect(page.storage.get(THEME_KEY)).toBe(next)
    }
  })

  it('a reload applies the stored choice and ignores a value that is no theme', () => {
    expect(themed('light', false).root.getAttribute('data-theme')).toBe('light')
    expect(themed('neon', false).root.getAttribute('data-theme')).toBeNull()
  })

  it('the map page runs the theme switch inside its one hashed script', () => {
    expect(scriptOf(pageOf())).toContain(THEME_SCRIPT)
  })
})
