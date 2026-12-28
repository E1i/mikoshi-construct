import type { DaemonEntry } from '../../cli/board-page/daemon-catalog.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { daemonOf, installedDaemons } from '../../cli/board-page/daemon-catalog.js'
import { daemonsCell } from '../../cli/board-page/miko-panel.js'

const STYLE = readFileSync(path.resolve(import.meta.dirname, '../../cli/board-page/style.css'), 'utf8')
const NO_GRANTS = { allow: new Set<string>(), excluded: new Set<string>() }
const ADAPTERS = ['ver_extension-smoke-v1', 'ver_config-doc-v1']
const DAEMONS = [
  { skill: 'browser-lab', daemon: 'BROWSER_LAB', sketch: 'hex-iris' },
  { skill: 'mcp-devkit', daemon: 'MCP_DEVKIT', sketch: 'adapter-chip' },
]
const MOCKUP_COLOURS = ['#080c16', '#232c40', '#1a2236', '#0f1525', '#121c2c', '#1f3a46']

function catalog(): DaemonEntry[] {
  return DAEMONS.map(each => ({ ...daemonOf(each.skill, `---\nname: ${each.skill}\ndaemon: ${each.daemon}\ndaemon-sketch: ${each.sketch}\n---\n`)!, mutations: each.daemon === 'BROWSER_LAB' ? ADAPTERS : [] }))
}

function treeOf(loaded: readonly string[], lore = LORE): string {
  return daemonsCell({ daemons: installedDaemons(catalog(), loaded, NO_GRANTS), reader: 'reader', loadedIn: 'heartbeat' }, lore)
}

function rowOf(html: string, daemon: string): string {
  return new RegExp(`<li class="daemon-row"><details><summary class="dsum"[^>]*><span class="sd-mini daemon-slot" data-daemon-slot="${daemon}"[\\s\\S]*?</details></li>`).exec(html)![0]
}

function ruleOf(selector: string): string {
  return new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^\\n]*`).exec(STYLE)![0]
}

describe('the DAEMONS tree', () => {
  it('the head reads INSTALLED · N and adds the 0 LOADED chip only when nothing is loaded', () => {
    const one = treeOf(['browser-lab'])
    expect(one).toContain('<div class="miko-daemons dtree bevel"><details open><summary class="daemons-head"><span class="head-d">DAEMONS</span><span class="daemons-chip">INSTALLED · 2</span></summary>')
    expect(one).not.toContain('none-chip')
    for (const lore of [LORE, PLAIN_LORE])
      expect(treeOf([], lore)).toContain('<span class="daemons-chip">INSTALLED · 2</span><span class="none-chip">0 LOADED</span></summary>')
    expect(daemonsCell({ daemons: [], reader: 'reader', loadedIn: 'heartbeat' }, LORE)).toContain('INSTALLED · 0</span><span class="none-chip">0 LOADED</span>')
  })

  it('one bay per daemon: a loaded card sits fully in with its LED lit, a sleeping one sticks out with its LED off', () => {
    const html = treeOf(['browser-lab'])
    expect(html.match(/<li class="daemon-row">/g)).toHaveLength(2)
    expect(html.match(/<span class="sd-mini daemon-slot"/g)).toHaveLength(2)
    const loaded = rowOf(html, 'BROWSER_LAB')
    const sleeping = rowOf(html, 'MCP_DEVKIT')
    expect(loaded).toContain('<summary class="dsum" data-state="loaded"><span class="sd-mini daemon-slot" data-daemon-slot="BROWSER_LAB" data-state="loaded"')
    expect(loaded).toContain('<i class="led"></i><div class="sd-card">')
    expect(loaded).toContain('<span class="nm">BROWSER_LAB</span><span class="tagd" data-state="loaded">LOADED</span><span class="d">2 mutations</span></summary>')
    expect(sleeping).toContain('<summary class="dsum" data-state="sleep"><span class="sd-mini daemon-slot" data-daemon-slot="MCP_DEVKIT" data-state="sleep"')
    expect(sleeping).toContain('<span class="tagd" data-state="sleep">SLEEPING</span><span class="d">0 mutations</span>')

    const slot = /\.daemon-slot \{[\s\S]*?\n\}/.exec(STYLE)![0]
    expect(slot).toContain('--_ride: 0px;')
    expect(slot).toContain('--_led: var(--led-on);')
    expect(slot).toContain('--_glow: 0 0 6px var(--_led);')
    expect(slot).toContain('&[data-state="sleep"] {')
    expect(slot).toMatch(/&\[data-state="sleep"\] \{[^}]*--_led: var\(--daemon-off\);[^}]*--_ride: 22px;[^}]*--_glow: none;/)
    expect(ruleOf('.sd-card')).toContain('translate: calc(-50% + var(--_ride)) -50%; transform: rotate(-90deg) scale(0.42);')
    expect(ruleOf('.sd-mini .led')).toContain('background: var(--_led); box-shadow: var(--_glow);')
    expect(ruleOf('.sd-mini')).toContain('inline-size: 84px; block-size: 56px; margin-inline-end: 24px; overflow: visible;')
  })

  it('a daemon row has only its mutations as child nodes, and the hover pane stays in its bay', () => {
    const html = treeOf(['browser-lab'])
    const loaded = rowOf(html, 'BROWSER_LAB')
    const children = /<ul class="daemon-mutations">([\s\S]*?)<\/ul><\/details><\/li>$/.exec(loaded)![1]!
    expect(children).toBe(ADAPTERS.map(mutation => `<li><span class="mut">${mutation}</span></li>`).join(''))
    expect(rowOf(html, 'MCP_DEVKIT')).toContain('<ul class="daemon-mutations"></ul></details></li>')
    expect(loaded).toContain('<span class="daemon-pane" id="daemon-pane-BROWSER_LAB" role="tooltip" data-daemon-pane="BROWSER_LAB" data-state="loaded" popover="manual"><span class="pane-name">BROWSER_LAB</span><span class="pane-tag">LOADED</span>')
    expect(loaded).toContain(`<ul class="pane-mutations">${ADAPTERS.map(mutation => `<li>${mutation}</li>`).join('')}</ul></span></span>`)
    expect(LORE.boardDaemonPane.count(1)).toBe('1 mutation')
    expect(PLAIN_LORE.boardDaemonPane.count(3)).toBe('3 mutations')
  })

  it('a closed node shows the [+] fold mark and an open one the [-] mark, so the open head reads [-] and a folded row [+]', () => {
    const html = treeOf(['browser-lab'])
    expect(html).toContain('<div class="miko-daemons dtree bevel"><details open><summary class="daemons-head">')
    expect(rowOf(html, 'MCP_DEVKIT').startsWith('<li class="daemon-row"><details><summary class="dsum"')).toBe(true)
    expect(ruleOf('.dtree summary::before')).toContain('content: "[+]";')
    expect(ruleOf('.dtree details[open] > summary::before')).toBe('\n.dtree details[open] > summary::before { content: "[-]"; }')
  })

  it('a sleeping row draws its tag in the off colour and its name dimmed, a loaded one its tag lit and its name in full ink', () => {
    const tag = ruleOf('.tagd')
    expect(tag).toMatch(/^\n\.tagd \{[^&]*background: var\(--led-on\);/)
    expect(tag).toContain('&[data-state="sleep"] { background: var(--daemon-off); }')
    expect(tag).toContain('&[data-state="unread"] { outline: 1px dashed var(--daemon-off); background: none; color: var(--daemon-ink-off); }')
    expect(STYLE).toMatch(/\n {2}&\[data-state="unread"\] \{[^}]*--_led: transparent;[^}]*--_glow: none; \}\n\}/)
    expect(ruleOf('.dsum[data-state="unread"] .nm')).toContain('color: var(--daemon-ink-off);')
    expect(ruleOf('.dsum .nm')).toContain('color: var(--daemon-ink);')
    expect(ruleOf('.dsum[data-state="sleep"] .nm')).toBe('\n.dsum[data-state="sleep"] .nm { color: var(--daemon-ink-off); }')
  })

  it('the tree draws in the mockup colours and adds none of its own', () => {
    const start = STYLE.indexOf('.miko-daemons {')
    const end = STYLE.indexOf('.why {')
    const colours = new Set(STYLE.slice(start, end).match(/#[0-9a-f]{6}\b/gi))
    expect([...colours].filter(colour => !MOCKUP_COLOURS.includes(colour))).toEqual([])
    expect(STYLE.slice(start, end)).not.toMatch(/font:[^;]*"/)
  })
})
