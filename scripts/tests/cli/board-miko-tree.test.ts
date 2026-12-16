import type { MikoPanelParts, MikoPresence } from '../../cli/board-page/miko-panel.js'
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { HandoffTokens, MIKO_ROOT_TREE, mikoBay, mikoPanel } from '../../cli/board-page/miko-panel.js'
import { promptTokens } from '../../ports/client/claude/adapter.js'

const NOW = new Date('2026-12-02T15:02:00.000Z')
const UNTIL = '2026-12-03T00:55:00.000Z'
const SCRIPT = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/script.js'), 'utf8')
const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const WINDOW = { role: 'window', task: 'miko' }
const CTX_BAR = '<div class="edd" data-hot><span class="edd-k">ctx</span><span class="edd-bar" style="--_fill: 17%"></span><span class="edd-v">166k/1M</span></div>'
const SPENT_BAR = '<div class="edd"><span class="edd-k">spent</span><span class="edd-bar" style="--_fill: 50%"></span><span class="edd-v">1.5M/3M</span></div>'
const CRAWLERS = [
  { id: 'c1', kind: 'scan', description: 'measure the last 10 prepush runs', startedAt: '2026-12-02T14:58:00.000Z', state: 'CRAWLING', context: 38_000, spent: 112_000 },
  { id: 'c2', kind: 'architect', description: 'edge plan for gate:bus batches', startedAt: '2026-12-02T14:51:00.000Z', state: 'CRAWLING', context: 94_000, spent: 260_000 },
]
const FULL: MikoPresence = { model: 'OPUS 5.5', core: 7, status: 'CONTINUE', handoffBytes: 3_686, handoffTokens: 1_229, shard: { scope: 'merge+decisions', until: UNTIL }, skills: ['board', 'bus-read'], crawlers: CRAWLERS }
const EMPTY: MikoPresence = { model: null, core: 3, status: 'CONTINUE', handoffBytes: null, handoffTokens: null, shard: null, skills: [], crawlers: [] }
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'board-miko-tree-'))
  roots.push(root)
  return root
}

function panel(presence: MikoPresence, hijacked = true): string {
  const bay = mikoBay(scratch(), [], LORE, file => hijacked && file.endsWith('attach.json'), '')
  const parts: MikoPanelParts<typeof WINDOW> = { windows: [WINDOW], bars: () => ({ ctx: CTX_BAR, spent: SPENT_BAR }), presence, now: NOW.toISOString(), words: { role: 'FIXER', name: 'MIKO', plainTitle: '', tree: LORE.boardMikoTree }, opener: '', hint: '', idle: null, bay }
  return mikoPanel(parts)
}

function localClock(stamp: string): string {
  const at = new Date(stamp)
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

function rowOf(html: string, key: string): string {
  return new RegExp(`<div class="row"><span class="k">${key}</span>[\\s\\S]*?</div></li>`).exec(html)![0]
}

describe('the Miko block as a tree', () => {
  it('the root names FIXER MIKO with its model and the mode chip, open, with a [-]/[+] marker on every summary', () => {
    const html = panel(FULL)
    expect(html).toContain('<div class="mtree miko-tree"><details open data-tree="miko"><summary class="root-sum"><span class="svc-kind">FIXER</span><span class="lore">MIKO</span><span class="miko-model">(OPUS 5.5)</span><span class="mode-chip">HIJACK</span></summary><ul>')
    expect(STYLE).toContain('.mtree summary::before { flex: none; color: var(--wire); font-weight: 700; content: "[+]"; }')
    expect(STYLE).toContain('.mtree details[open] > summary::before { content: "[-]"; }')
  })

  it('the rows run where, window, shard, ctx, spent, skills, then the CRAWLERS branch', () => {
    const html = panel(FULL)
    const at = ['where', 'window', 'shard', 'ctx', 'spent', 'skills'].map(key => html.indexOf(`<span class="k">${key}</span>`))
    expect(at.every(index => index > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html.indexOf('<span class="head-c">CRAWLERS</span>')).toBeGreaterThan(at.at(-1)!)
  })

  it('window shows the version in bold, the status chip and the handoff as KB / tokens', () => {
    expect(rowOf(panel(FULL), 'window')).toBe('<div class="row"><span class="k">window</span><span><span class="ver">v7</span> <span class="st-chip">CONTINUE</span> <span class="d">· handoff</span> <span class="d">[</span>3.6 KB <span class="d">/</span> <span class="tok">1.2k tok</span><span class="d">]</span></span></div></li>')
    expect(STYLE).toContain('.mtree .ver { color: var(--text); font-weight: 700; }')
  })

  it('with no handoff the window row reads a dashed NONE chip', () => {
    expect(rowOf(panel(EMPTY), 'window')).toContain('<span class="d">· handoff</span> <span class="none-chip">NONE</span>')
    expect(STYLE).toContain('.none-chip { padding: 0 0.35rem; border: 1px dashed var(--off);')
  })

  it('shard shows the scope chip, the end in local time and what is left', () => {
    expect(rowOf(panel(FULL), 'shard')).toBe(`<div class="row"><span class="k">shard</span><span><span class="scope-chip">merge + decisions</span> <span class="d">· ends</span> <b>${localClock(UNTIL)}</b> <span class="d">· 9h 53m left</span></span></div></li>`)
  })

  it('with no shard the row reads a dashed NO SHARD chip', () => {
    expect(rowOf(panel(EMPTY), 'shard')).toContain('<span class="none-chip">NO SHARD</span> <span class="d">· every merge outside the shard waits on you</span>')
  })

  it('cTX and SPENT are the session cards\' gauges, one row each, with the label hidden', () => {
    const html = panel(FULL)
    expect(html).toContain(`<div class="row"><span class="k">ctx</span>${CTX_BAR}</div>`)
    expect(html).toContain(`<div class="row"><span class="k">spent</span>${SPENT_BAR}</div>`)
    expect(STYLE).toContain('.mtree .edd .edd-k { display: none; }')
  })

  it('skills list each loaded skill, and none reads none loaded', () => {
    expect(rowOf(panel(FULL), 'skills')).toContain('<span class="miko-skills"><span class="miko-skill">board</span><span class="miko-skill">bus-read</span></span>')
    expect(rowOf(panel(EMPTY), 'skills')).toContain('<span class="none">none loaded</span>')
  })

  it('cRAWLERS is a branch of the live crawlers, and at zero one line LIVE · 0 with FLATLINED', () => {
    const html = panel(FULL)
    expect(html).toContain('<li><details open data-tree="miko-crawlers"><summary><span class="head-c">CRAWLERS</span><span class="crawlers-live" data-live>LIVE · 2</span></summary><ul>')
    expect(html).toContain('<summary><span><b>#02</b> · architect</span><span class="chipd" data-state="crawling">CRAWLING</span><span class="d">11 min</span></summary>')
    expect(panel(EMPTY)).toContain('<li><div class="flat"><span class="head-c">CRAWLERS</span><span class="crawlers-live">LIVE · 0</span><span class="flatline-stamp">FLATLINED</span></div></li>')
  })

  it('the block is two columns, the tree 1.35fr and the daemons 1fr', () => {
    expect(STYLE).toContain('&[data-strip] { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);')
    const html = panel(FULL)
    expect(html.indexOf('<div class="miko-daemons dtree bevel">')).toBeGreaterThan(html.indexOf('<div class="mtree miko-tree">'))
  })

  it('every word of the tree has its plain twin', () => {
    expect(Object.keys(PLAIN_LORE.boardMikoTree).sort()).toEqual(Object.keys(LORE.boardMikoTree).sort())
    expect(PLAIN_LORE.boardMikoTree.noShardLine).not.toBe(LORE.boardMikoTree.noShardLine)
  })
})

describe('the handoff tokens', () => {
  it('are counted the way the bus counts a prompt, once per mtime, and not again on a tick with the same mtime', () => {
    const root = scratch()
    const file = path.join(root, 'miko.md')
    writeFileSync(file, `STATUS: CONTINUE\n${'x'.repeat(3_000)}\n`)
    utimesSync(file, NOW, NOW)
    const counted: string[] = []
    const tokens = new HandoffTokens((text) => {
      counted.push(text)
      return promptTokens(text)
    })
    const read = (at: string) => ({ file: at, text: readFileSync(at, 'utf8'), mtimeMs: statSync(at).mtimeMs })
    const first = tokens.counted(read(file)).tokens
    expect(first).toBe(Math.ceil(readFileSync(file).length / 3))
    expect(tokens.counted(read(file)).tokens).toBe(first)
    expect(tokens.counted(read(file)).tokens).toBe(first)
    expect(counted).toHaveLength(1)
    writeFileSync(file, 'STATUS: CONTINUE\nshort\n')
    utimesSync(file, NOW, new Date(NOW.getTime() + 1_000))
    expect(tokens.counted(read(file)).tokens).toBe(promptTokens('STATUS: CONTINUE\nshort\n'))
    expect(counted).toHaveLength(2)
    expect(tokens.counted({ file: path.join(root, 'absent.md'), text: null }).tokens).toBeNull()
    expect(counted).toHaveLength(2)
  })
})

class FoldNode {
  readonly dataset: Record<string, string>
  open: boolean

  constructor(tree: string, open: boolean) {
    this.dataset = { tree }
    this.open = open
  }
}

function foldPage(stored: Record<string, unknown>) {
  const listeners = new Map<string, ((event: { target: unknown }) => void)[]>()
  const nodes = [new FoldNode(MIKO_ROOT_TREE, true), new FoldNode('miko-crawlers', true)]
  const storage = new Map<string, string>([['view', JSON.stringify(stored)]])
  const document = {
    body: { dataset: { written: '2026-12-02T15:02:00.000Z', tickMs: '' } },
    getElementById: (id: string) => id === 'drill' ? { addEventListener: () => {} } : null,
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector === 'details[data-tree]' ? nodes : [],
    addEventListener: (type: string, listener: (event: { target: unknown }) => void) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
  }
  const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) }
  const context: Record<string, unknown> = { BOARD_NAMES: { drill: 'drill', backlog: 'backlog', viewKey: 'view', round: {} }, document, localStorage, location: { hash: '' }, addEventListener: () => {}, setTimeout: () => 0, Date }
  context.window = context
  vm.runInNewContext(SCRIPT, context)
  const toggle = (node: FoldNode): void => listeners.get('toggle')!.forEach(listener => listener({ target: node }))
  const saved = (): Record<string, boolean> => JSON.parse(storage.get('view')!).trees
  return { nodes, toggle, saved }
}

describe('the fold of the tree', () => {
  it('a closed branch is saved and comes back closed when the section is written again', () => {
    const page = foldPage({})
    expect(page.nodes.map(node => node.open)).toEqual([true, true])
    page.nodes[1]!.open = false
    page.toggle(page.nodes[1]!)
    expect(page.saved()).toEqual({ 'miko-crawlers': false })
    const again = foldPage({ trees: page.saved() })
    expect(again.nodes.map(node => node.open)).toEqual([true, false])
  })

  it('a click on a summary inside the handoff opener does not open the dialog', () => {
    expect(SCRIPT).toContain('event.target.closest(\'summary\')))\n      return\n    const hit = event.target.closest && event.target.closest(\'[data-open]\')')
  })
})
