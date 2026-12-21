import type { ConfigTreeWords } from '../../../src/ui/limit-lore.js'
import type { ConfigReading } from './config-tree.js'
import type { Daemon, DaemonEntry, WindowGrants } from './daemon-catalog.js'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { DROP_PATH, REPO_PARAMETER, SHELL_PATH, TERMINAL_PROTOCOL, TOKEN_PARAMETER, XTERM_ROUTES } from '../../../src/commands/board/server.js'
import { CONFIG_COMMAND, configCell, machineConfig } from './config-tree.js'
import { boardServerDaemon, DAEMON_READER, daemonCatalog, DISK_CATALOG, installedDaemons, LOADED_SOURCE, windowGrants, withBuiltIn } from './daemon-catalog.js'
import { compact, escaped, minutesBetween } from './session-card.js'

export interface MikoWords {
  role: string
  name: string
  plainTitle: string
  tree: MikoTreeLore
}

export interface MikoTreeLore {
  where: string
  window: string
  shard: string
  ctx: string
  spent: string
  skills: string
  task: string
  crawlers: string
  handoff: string
  tokens: (count: string) => string
  ends: string
  left: (span: string) => string
  noHandoff: string
  noShard: string
  noShardLine: string
  noSkills: string
  liveCrawlers: (count: number) => string
  flatlined: string
}

export interface MikoShard {
  scope: string
  until: string
}

export interface MikoGauges {
  ctx: string
  spent: string
}

export interface MikoCrawler {
  kind: string
  description: string | null
  startedAt: string | null
  state: string
  context: number | null
  spent: number | null
}

export interface MikoPresence {
  model: string | null
  core: number | null
  status: string | null
  handoffBytes: number | null
  handoffTokens: number | null
  shard: MikoShard | null
  skills: readonly string[]
  crawlers: readonly MikoCrawler[]
}

export interface MikoMode {
  hijacked: boolean
  path: string
}

export interface DaemonWords {
  boardMikoChip: string
  boardMikoWhere: (hijacked: boolean, path: string) => string
  boardDaemonsHead: { title: string, installed: (count: number) => string, loaded: (count: number) => string }
  boardDaemonState: (loaded: boolean) => string
  boardDaemonPane: { mutations: (count: number) => string, count: (count: number) => string, noDescription: string }
  boardDaemonsUnread: (reader: string, loadedIn: string) => string
  boardTerminal: { daemon: string }
  boardConfigTree: ConfigTreeWords
}

export interface DaemonsReading {
  daemons: readonly Daemon[]
  reader: string
  loadedIn: string
}

export interface MikoPanelParts<Window = unknown> {
  windows: readonly Window[]
  bars: (service: Window) => MikoGauges
  presence: MikoPresence
  now: string
  words: MikoWords
  opener: string
  hint: string
  idle: string | null
  bay?: MikoBay
  terminal?: MikoTerminal
}

export interface TerminalWords {
  ptyInstall: string
  newTerminal: string
  noShell: string
  noneRunning: { before: string, after: string }
  needsPty: (install: string) => string
  unreachable: (command: string) => string
  shellFailed: (reason: string) => string
  xtermMissing: string
  title: string
  link: { live: string, reconnecting: string, lost: (reason: string) => string, unanswered: string, taken: string }
  closeTab: string
  openLive: string
  offline: (command: string) => string
  helpHead: string
  help: readonly { term: string, line: string, note?: string }[]
}

export interface MikoTerminal {
  folder: string
  startCommand: string
  words: TerminalWords
}

export function folderLabel(folder: string): string {
  return path.basename(folder) || folder
}

export function mikoTerminal(folder: string, words: TerminalWords, startCommand: string): MikoTerminal {
  return { folder: folderLabel(folder), startCommand, words }
}

export const TERMINAL_ID = 'miko-terminal'
export const TERMINAL_TREE = 'miko-terminal'
export const TERMINAL_ADD = '+'
export const TERMINAL_CLOSE = '×'
const NO_SHELL_STATUS = 501
export const REASON_MARK = '{reason}'
export const RESIZE_PREFIX = '\\u0000resize:'
export const ALIVE_PREFIX = '\\u0000alive'
export const EXIT_CLOSE_CODE = 4000
export const TAKEN_CLOSE_CODE = 4001
export const CLOSE_PREFIX = '\\u0000close'
export const LINK_SILENCE_MS = 12_000
export const RECONNECT_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000]

export interface TerminalNames {
  shell: string
  protocol: string
  tokenParameter: string
  tokenKey: string
  shellsKey: string
}

export const TERMINAL_TOKEN_KEY = 'construct-board:token'
export const TERMINAL_SHELLS_KEY = 'construct-board:shells'

export const TERMINAL_NAMES: TerminalNames = { shell: SHELL_PATH, protocol: TERMINAL_PROTOCOL, tokenParameter: TOKEN_PARAMETER, tokenKey: TERMINAL_TOKEN_KEY, shellsKey: TERMINAL_SHELLS_KEY }

export const XTERM_ASSETS = XTERM_ROUTES

export const TERMINAL_SCRIPT = String.raw`;(() => {
  const names = window.BOARD_NAMES
  const terminal = { xterm: null, tabs: [], pending: new Set(), token: null }
  const served = names.terminal && /^https?:$/.test(location.protocol)
  const tabStore = () => {
    try {
      return window.sessionStorage || null
    }
    catch {
      return null
    }
  }
  if (served) {
    const query = new URLSearchParams(location.search)
    terminal.token = query.get(names.terminal.tokenParameter)
    query.delete(names.terminal.tokenParameter)
    const store = tabStore()
    if (terminal.token !== null) {
      try {
        store && store.setItem(names.terminal.tokenKey, terminal.token)
      }
      catch {}
      history.replaceState(history.state, '', location.pathname + (query.toString() === '' ? '' : '?' + query) + location.hash)
    }
    else if (store) {
      try {
        terminal.token = store.getItem(names.terminal.tokenKey)
      }
      catch {}
    }
  }
  const endpoint = served && terminal.token ? { shell: location.origin + names.terminal.shell, socket: location.origin.replace(/^http/, 'ws') + names.terminal.shell + '/', protocols: [names.terminal.protocol, terminal.token], token: terminal.token } : null
  const blockOf = target => target.closest && target.closest('[data-terminal]')
  const why = (block, line) => {
    const plate = block.querySelector('[data-terminal-why]')
    if (plate)
      plate.textContent = line
  }
  const loadScript = src => new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.onload = resolve
    script.onerror = reject
    document.head.appendChild(script)
  })
  const loadXterm = () => {
    if (terminal.xterm !== null)
      return terminal.xterm
    const assets = names.xterm
    const style = document.createElement('link')
    style.rel = 'stylesheet'
    style.href = assets.style
    document.head.appendChild(style)
    terminal.xterm = (async () => {
      await Promise.all([loadScript(assets.script), loadScript(assets.fit)])
      if (!window.Terminal || !window.FitAddon || !window.FitAddon.FitAddon)
        throw new Error(assets.fit)
      return { Terminal: window.Terminal, FitAddon: window.FitAddon.FitAddon }
    })()
    return terminal.xterm
  }
  const remember = () => {
    const store = tabStore()
    try {
      store && store.setItem(names.terminal.shellsKey, JSON.stringify(terminal.tabs.filter(tab => tab.link !== 'lost').map(tab => tab.id)))
    }
    catch {}
  }
  const remembered = () => {
    const store = tabStore()
    try {
      const ids = JSON.parse((store && store.getItem(names.terminal.shellsKey)) || '[]')
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
    }
    catch {
      return []
    }
  }
  const refit = (tab) => {
    if (tab.screen.hidden || !tab.screen.clientWidth || !tab.screen.clientHeight)
      return
    tab.fit.fit()
  }
  const sendSize = tab => tab.link === 'live' && tab.socket.send('${RESIZE_PREFIX}' + tab.shell.cols + ',' + tab.shell.rows)
  const LINK_WORDS = { live: 'linkLive', reconnecting: 'linkReconnecting', lost: 'linkLost' }
  const linked = (block, tab, state, reason) => {
    tab.link = state
    tab.label.setAttribute('data-terminal-link', state)
    tab.label.title = block.dataset[LINK_WORDS[state]].replace('${REASON_MARK}', reason || '')
    if (state === 'lost')
      remember()
  }
  const show = (block, chosen) => {
    terminal.tabs.forEach((tab) => {
      tab.label.setAttribute('aria-selected', String(tab === chosen))
      tab.screen.hidden = tab !== chosen
    })
    block.toggleAttribute('data-terminal-live', terminal.tabs.length > 0)
    if (chosen)
      refit(chosen)
  }
  const release = (socket) => {
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    try {
      socket.close()
    }
    catch {}
  }
  const close = (block, tab) => {
    terminal.tabs = terminal.tabs.filter(other => other !== tab)
    clearTimeout(tab.silence)
    if (tab.socket)
      release(tab.socket)
    tab.socket = null
    tab.observer && tab.observer.disconnect()
    tab.label.remove()
    tab.screen.remove()
    remember()
    show(block, terminal.tabs[terminal.tabs.length - 1])
  }
  const connect = (block, tab) => {
    if (!terminal.tabs.includes(tab))
      return
    const socket = new WebSocket(endpoint.socket + tab.id, endpoint.protocols)
    tab.socket = socket
    const heard = () => {
      clearTimeout(tab.silence)
      tab.silence = setTimeout(() => dropped(block, tab, socket, {}), ${LINK_SILENCE_MS})
    }
    socket.onopen = () => {
      tab.tries = 0
      linked(block, tab, 'live')
      heard()
      refit(tab)
      sendSize(tab)
    }
    socket.onmessage = (event) => {
      heard()
      if (event.data !== '${ALIVE_PREFIX}')
        tab.shell.write(event.data)
    }
    socket.onclose = event => dropped(block, tab, socket, event || {})
  }
  const dropped = (block, tab, socket, event) => {
    if (tab.socket !== socket)
      return
    clearTimeout(tab.silence)
    tab.socket = null
    if (event.code === ${EXIT_CLOSE_CODE})
      return close(block, tab)
    release(socket)
    if (event.code === ${TAKEN_CLOSE_CODE})
      return linked(block, tab, 'lost', block.dataset.linkTaken)
    const delays = ${JSON.stringify(RECONNECT_DELAYS_MS)}
    if (tab.tries >= delays.length)
      return linked(block, tab, 'lost', event.reason || block.dataset.linkUnanswered)
    linked(block, tab, 'reconnecting')
    setTimeout(() => connect(block, tab), delays[tab.tries++])
  }
  const end = (block, tab) => {
    if (tab.link === 'live')
      return tab.socket.send('${CLOSE_PREFIX}')
    close(block, tab)
    const socket = new WebSocket(endpoint.socket + tab.id, endpoint.protocols)
    socket.onopen = () => socket.send('${CLOSE_PREFIX}')
  }
  const attachTab = async (block, id) => {
    if (terminal.pending.has(id) || terminal.tabs.some(tab => tab.id === id))
      return
    terminal.pending.add(id)
    let xterm
    try {
      xterm = await loadXterm()
    }
    catch {
      terminal.xterm = null
      return why(block, block.dataset.xtermMissing)
    }
    finally {
      terminal.pending.delete(id)
    }
    const label = document.createElement('span')
    label.className = 'tab'
    label.textContent = block.dataset.folder
    const shut = document.createElement('span')
    shut.className = 'shut'
    shut.textContent = '${TERMINAL_CLOSE}'
    shut.title = block.dataset.closeTitle
    shut.dataset.terminalClose = ''
    label.appendChild(shut)
    const screen = document.createElement('div')
    block.querySelector('[data-terminal-screens]').appendChild(screen)
    block.querySelector('[data-terminal-add]').before(label)
    if (!block.hasAttribute('data-terminal-keys')) {
      block.setAttribute('data-terminal-keys', '')
      block.addEventListener('keydown', event => event.stopPropagation())
    }
    const shell = new xterm.Terminal({ cursorBlink: true })
    const fit = new xterm.FitAddon()
    shell.loadAddon(fit)
    shell.open(screen)
    const tab = { id, label, screen, shell, fit, socket: null, link: 'connecting', tries: 0, silence: 0, observer: null }
    shell.onData(data => tab.link === 'live' && tab.socket.send(data))
    shell.onResize(() => sendSize(tab))
    if (typeof ResizeObserver === 'function') {
      tab.observer = new ResizeObserver(() => refit(tab))
      tab.observer.observe(screen)
    }
    terminal.tabs.push(tab)
    remember()
    show(block, tab)
    connect(block, tab)
  }
  const failed = (block, reason) => why(block, block.dataset.shellFailed.replace('${REASON_MARK}', reason))
  const open = async (block) => {
    let opened
    try {
      opened = await fetch(endpoint.shell, { method: 'POST', headers: { authorization: 'Bearer ' + endpoint.token } })
    }
    catch {
      return why(block, block.dataset.unreachable)
    }
    if (opened.status === ${NO_SHELL_STATUS})
      return why(block, block.dataset.needsPty)
    const answered = await opened.json().catch(() => null)
    if (!opened.ok || answered === null || typeof answered.id !== 'string')
      return failed(block, (answered && answered.reason) || String(opened.status))
    await attachTab(block, answered.id)
  }
  const reattach = async (block) => {
    for (const id of remembered())
      await attachTab(block, id)
  }
  const liven = () => {
    document.querySelectorAll('[data-terminal]:not([data-terminal-served])').forEach((block) => {
      block.setAttribute('data-terminal-served', '')
      const add = block.querySelector('[data-terminal-add]')
      if (add) {
        add.textContent = add.dataset.liveAdd
        add.title = block.dataset.liveTitle
      }
      why(block, block.dataset.liveWhy)
      reattach(block).catch(error => failed(block, error.message))
    })
  }
  document.addEventListener('toggle', ({ target }) => {
    if (!target || !target.hasAttribute || !target.hasAttribute('data-terminal-fold') || !target.open)
      return
    const tab = terminal.tabs.find(other => !other.screen.hidden)
    if (tab)
      refit(tab)
  }, true)
  const drops = {}
  const showDrop = (form) => {
    const kept = drops[form.dataset.cardDrop]
    if (!kept)
      return
    form.elements.reason.value = kept.reason
    form.elements.send.disabled = kept.closed
    const line = form.querySelector('[data-drop-line]')
    line.textContent = kept.line
    line.toggleAttribute('data-refused', kept.refused)
  }
  const keepDrop = (card, kept) => {
    drops[card] = { reason: '', line: '', refused: false, closed: false, ...drops[card], ...kept }
    document.querySelectorAll('[data-card-drop="' + card + '"]').forEach(showDrop)
  }
  const offerDrops = () => {
    document.querySelectorAll('[data-card-drop]:not([data-drop-offered])').forEach((form) => {
      form.setAttribute('data-drop-offered', '')
      form.hidden = false
      form.addEventListener('keydown', event => event.key !== 'Escape' && event.stopPropagation())
      form.addEventListener('input', () => {
        const kept = drops[form.dataset.cardDrop]
        drops[form.dataset.cardDrop] = { line: '', refused: false, closed: false, ...kept, reason: form.elements.reason.value }
      })
      form.addEventListener('submit', (event) => {
        event.preventDefault()
        sendDrop(form.dataset)
      })
      showDrop(form)
    })
  }
  const sendDrop = async (words) => {
    const card = words.cardDrop
    const reason = ((drops[card] && drops[card].reason) || '').trim()
    if (reason === '' || drops[card].closed)
      return
    const refused = why => keepDrop(card, { line: words.dropRefused.replace('${REASON_MARK}', () => why), refused: true, closed: false })
    keepDrop(card, { line: words.dropSending, refused: false, closed: true })
    const repo = new URLSearchParams(location.search).get('${REPO_PARAMETER}')
    let answered
    try {
      answered = await fetch(location.origin + '${DROP_PATH}' + (repo === null ? '' : '?' + new URLSearchParams({ ${REPO_PARAMETER}: repo })), { method: 'POST', headers: { 'authorization': 'Bearer ' + endpoint.token, 'content-type': 'application/json' }, body: JSON.stringify({ card: Number(card), reason }) })
    }
    catch {
      return refused(words.dropUnreachable)
    }
    const body = await answered.json().catch(() => null) || {}
    if (answered.ok && (body.drop === 'dropped' || body.drop === 'asked'))
      return keepDrop(card, { line: body.drop === 'dropped' ? words.dropDone : words.dropAsked, closed: true })
    refused(body.drop === 'absent' ? words.dropAbsent : body.reason || body.refused || String(answered.status))
  }
  if (endpoint !== null) {
    const serve = () => {
      liven()
      offerDrops()
    }
    serve()
    if (typeof MutationObserver === 'function')
      new MutationObserver(serve).observe(document.body, { childList: true, subtree: true })
  }
  document.addEventListener('click', (event) => {
    const row = event.target.closest && event.target.closest('[${CONFIG_COMMAND}]')
    if (!row)
      return
    const block = document.getElementById('${TERMINAL_ID}')
    const tab = terminal.tabs.find(other => !other.screen.hidden)
    if (!tab || tab.link !== 'live')
      return block && why(block, row.getAttribute('${CONFIG_COMMAND}'))
    tab.socket.send(row.getAttribute('${CONFIG_COMMAND}'))
    tab.shell.focus()
  })
  document.addEventListener('keydown', (event) => {
    const row = (event.key === 'Enter' || event.key === ' ') && event.target.closest && event.target.closest('[${CONFIG_COMMAND}]')
    if (!row)
      return
    event.preventDefault()
    row.click()
  })
  document.addEventListener('click', (event) => {
    const block = blockOf(event.target)
    if (!block)
      return
    event.stopPropagation()
    const label = event.target.closest('.tab')
    const chosen = label && terminal.tabs.find(tab => tab.label === label)
    if (chosen && event.target.closest('[data-terminal-close]'))
      return end(block, chosen)
    if (chosen && chosen.link === 'lost') {
      chosen.tries = 0
      linked(block, chosen, 'reconnecting')
      connect(block, chosen)
    }
    if (chosen)
      return show(block, chosen)
    if (!event.target.closest('[data-terminal-add]'))
      return
    if (endpoint === null)
      return why(block, block.dataset.offline)
    open(block).catch(error => failed(block, error.message))
  }, true)
})()`

export interface MikoBay {
  mode: MikoMode
  daemons: DaemonsReading
  lore: DaemonWords
  config?: ConfigReading
}

export const ATTACH_RECORD = '.construct/attach.json'
const HOME_MARK = '~'
const SD_TICK_COUNT = 5
const SD_TICKS = `<span class="sd-ticks">${'<i></i>'.repeat(SD_TICK_COUNT)}</span>`
const SD_VIEW = '4 14 40 34'
const SKETCHES: Readonly<Record<string, string>> = {
  'hex-iris': '<path class="sd-eye" d="M7 32 L15 24 H33 L41 32 L33 40 H15 Z"/><polygon class="sd-fill" points="24,24.5 30.5,28.2 30.5,35.8 24,39.5 17.5,35.8 17.5,28.2"/><circle class="sd-pupil" cx="24" cy="32" r="2.6"/><path class="sd-scan" d="M11 32 H17.5 M30.5 32 H37"/><path class="sd-bracket" d="M10 20 H14 V22 M38 20 H34 V22 M10 44 H14 V42 M38 44 H34 V42"/>',
  'adapter-chip': '<rect class="sd-fill" x="16" y="21" width="16" height="22"/><path d="M12 24 H16 M32 24 H36 M12 28 H16 M32 28 H36 M12 32 H16 M32 32 H36 M12 36 H16 M32 36 H36 M12 40 H16 M32 40 H36"/><path d="M21 29 L19 32 L21 35 M27 29 L29 32 L27 35"/><path class="sd-scan" d="M24 15 V21 M24 43 V48"/>',
}
const UNKNOWN_SKETCH = '<rect class="sd-fill" x="18" y="25" width="12" height="14"/>'

export function homeShort(file: string, home: string): string {
  if (home === '' || home === path.sep)
    return file
  if (file === home)
    return HOME_MARK
  return file.startsWith(`${home}${path.sep}`) ? `${HOME_MARK}${file.slice(home.length)}` : file
}

export function mikoMode(root: string, exists: (file: string) => boolean, home: string = homedir()): MikoMode {
  return { hijacked: exists(path.join(root, ATTACH_RECORD)), path: homeShort(root, home) }
}

export function mikoBay(root: string, loadedSkills: readonly string[], lore: DaemonWords, exists: (file: string) => boolean = existsSync, home: string = homedir(), grants: WindowGrants = windowGrants(root, home), builtIn: readonly DaemonEntry[] = [boardServerDaemon(lore.boardTerminal.daemon)], config: () => ConfigReading = machineConfig): MikoBay {
  return { mode: mikoMode(root, exists, home), daemons: { daemons: installedDaemons(withBuiltIn(daemonCatalog(root, DISK_CATALOG, home), builtIn), loadedSkills, grants), reader: DAEMON_READER, loadedIn: LOADED_SOURCE }, lore, config: config() }
}

function runs(daemon: Daemon): boolean {
  return daemon.installed && daemon.loaded
}

function daemonState(daemon: Daemon): string {
  return runs(daemon) ? 'loaded' : 'sleep'
}

function installedMark(daemon: Daemon): string {
  return daemon.installed ? '' : ' data-installed="false"'
}

export function sdCard(daemon: Daemon): string {
  const sketch = daemon.sketch === null ? UNKNOWN_SKETCH : SKETCHES[daemon.sketch] ?? UNKNOWN_SKETCH
  return `<div class="sd-card"><div class="sd-face">${SD_TICKS}<svg class="sd-art" viewBox="${SD_VIEW}" aria-hidden="true"><g class="sd-sketch" data-sketch="${escaped(daemon.sketch ?? '')}">${sketch}</g></svg><span class="sd-name">${escaped(daemon.daemon)}</span></div></div>`
}

export function longestName(daemons: readonly Daemon[]): number {
  return Math.max(0, ...daemons.map(daemon => daemon.daemon.length))
}

function paneId(daemon: Daemon): string {
  return `daemon-pane-${escaped(daemon.daemon)}`
}

function daemonPane(daemon: Daemon, lore: DaemonWords): string {
  const mutations = daemon.mutations.map(mutation => `<li>${escaped(mutation)}</li>`).join('')
  return `<span class="daemon-pane" id="${paneId(daemon)}" role="tooltip" data-daemon-pane="${escaped(daemon.daemon)}" data-state="${daemonState(daemon)}"${installedMark(daemon)} popover="manual"><span class="pane-name">${escaped(daemon.daemon)}</span><span class="pane-tag">${escaped(lore.boardDaemonState(runs(daemon)))}</span><span class="pane-description"${daemon.description === null ? ' data-none' : ''}>${escaped(daemon.description ?? lore.boardDaemonPane.noDescription)}</span><span class="pane-head">${escaped(lore.boardDaemonPane.mutations(daemon.mutations.length))}</span><ul class="pane-mutations">${mutations}</ul></span>`
}

function daemonSlot(daemon: Daemon, lore: DaemonWords): string {
  return `<span class="sd-mini daemon-slot" data-daemon-slot="${escaped(daemon.daemon)}" data-state="${daemonState(daemon)}"${installedMark(daemon)} tabindex="0" aria-describedby="${paneId(daemon)}"><i class="led"></i>${sdCard(daemon)}${daemonPane(daemon, lore)}</span>`
}

function daemonRow(daemon: Daemon, lore: DaemonWords): string {
  const state = daemonState(daemon)
  const mutations = daemon.mutations.map(mutation => `<li><span class="mut">${escaped(mutation)}</span></li>`).join('')
  const summary = `<summary class="dsum" data-state="${state}">${daemonSlot(daemon, lore)}<span class="nm">${escaped(daemon.daemon)}</span><span class="tagd" data-state="${state}">${escaped(lore.boardDaemonState(runs(daemon)))}</span><span class="d">${escaped(lore.boardDaemonPane.count(daemon.mutations.length))}</span></summary>`
  return `<li class="daemon-row"><details>${summary}<ul class="daemon-mutations">${mutations}</ul></details></li>`
}

function daemonsHead(daemons: readonly Daemon[], lore: DaemonWords): string {
  const loaded = daemons.filter(runs).length
  const none = loaded === 0 ? `<span class="none-chip">${escaped(lore.boardDaemonsHead.loaded(loaded))}</span>` : ''
  return `<summary class="daemons-head"><span class="head-d">${escaped(lore.boardDaemonsHead.title)}</span><span class="daemons-chip">${escaped(lore.boardDaemonsHead.installed(daemons.length))}</span>${none}</summary>`
}

export function daemonsCell(reading: DaemonsReading, lore: DaemonWords, config = ''): string {
  const { daemons } = reading
  const body = daemons.length === 0
    ? `<div class="svc-line daemons-unread">${escaped(lore.boardDaemonsUnread(reading.reader, reading.loadedIn))}</div>`
    : `<ul class="daemon-rows" style="--_chars: ${longestName(daemons)}">${daemons.map(daemon => daemonRow(daemon, lore)).join('')}</ul>`
  return `<div class="miko-daemons dtree bevel"><details open>${daemonsHead(daemons, lore)}${body}</details>${config}</div>`
}

const KILOBYTE = 1_024
const THOUSAND = 1_000
const MINUTES_PER_HOUR = 60
const MINUTE_MS = 60_000
const CLOCK_WIDTH = 2
const CRAWLER_NUMBER_WIDTH = 2
const PART_JOIN = ' · '
const SCOPE_JOIN = /\s*\+\s*/g
export const MIKO_ROOT_TREE = 'miko'
export const MIKO_CRAWLERS_TREE = 'miko-crawlers'

export function handoffSize(bytes: number): string {
  return bytes < KILOBYTE ? `${bytes} B` : `${Number((bytes / KILOBYTE).toFixed(1))} KB`
}

export function tokenCount(tokens: number): string {
  return tokens < THOUSAND ? String(tokens) : `${Number((tokens / THOUSAND).toFixed(1))}k`
}

export class HandoffTokens {
  private last: { file: string, mtimeMs: number, tokens: number } | null = null

  constructor(private readonly count: (text: string) => number) {}

  counted<Handoff extends { file: string, text: string | null, mtimeMs?: number | null }>(handoff: Handoff): Handoff & { tokens: number | null } {
    const { file, text, mtimeMs } = handoff
    if (text === null || mtimeMs == null)
      return { ...handoff, tokens: null }
    if (this.last === null || this.last.file !== file || this.last.mtimeMs !== mtimeMs)
      this.last = { file, mtimeMs, tokens: this.count(text) }
    return { ...handoff, tokens: this.last.tokens }
  }
}

function clock(stamp: string): string {
  const at = new Date(stamp)
  return [at.getHours(), at.getMinutes()].map(part => String(part).padStart(CLOCK_WIDTH, '0')).join(':')
}

export function spanLeft(until: string, now: string): string {
  const minutes = Math.max(0, Math.ceil((Date.parse(until) - Date.parse(now)) / MINUTE_MS))
  const [hours, rest] = [Math.floor(minutes / MINUTES_PER_HOUR), minutes % MINUTES_PER_HOUR]
  return hours === 0 ? `${rest}m` : `${hours}h ${rest}m`
}

function joined(parts: readonly (string | null)[]): string {
  return parts.filter(part => part !== null).join(PART_JOIN)
}

function leaf(body: string): string {
  return `<li>${body}</li>`
}

function row(key: string, value: string): string {
  return leaf(`<div class="row"><span class="k">${escaped(key)}</span>${value}</div>`)
}

function tree(key: string, open: boolean, summary: string, children: readonly string[], summaryAttributes = ''): string {
  return `<details${open ? ' open' : ''} data-tree="${escaped(key)}"><summary${summaryAttributes}>${summary}</summary><ul>${children.join('')}</ul></details>`
}

const dim = (text: string): string => `<span class="d">${escaped(text)}</span>`

function handoffValue(presence: MikoPresence, words: MikoTreeLore): string {
  if (presence.handoffBytes === null)
    return `<span class="none-chip">${escaped(words.noHandoff)}</span>`
  const tokens = presence.handoffTokens === null ? '' : ` ${dim('/')} <span class="tok">${escaped(words.tokens(tokenCount(presence.handoffTokens)))}</span>`
  return `${dim('[')}${escaped(handoffSize(presence.handoffBytes))}${tokens}${dim(']')}`
}

export function windowRow(presence: MikoPresence, words: MikoTreeLore): string {
  const version = presence.core === null ? '' : `<span class="ver">v${presence.core}</span> `
  const status = presence.status === null ? '' : `<span class="st-chip">${escaped(presence.status)}</span> `
  return row(words.window, `<span>${version}${status}${dim(`${PART_JOIN.trimStart()}${words.handoff}`)} ${handoffValue(presence, words)}</span>`)
}

export function shardRow(shard: MikoShard | null, now: string, words: MikoTreeLore): string {
  if (shard === null)
    return row(words.shard, `<span><span class="none-chip">${escaped(words.noShard)}</span> ${dim(`${PART_JOIN.trimStart()}${words.noShardLine}`)}</span>`)
  const scope = shard.scope.replace(SCOPE_JOIN, ' + ')
  return row(words.shard, `<span><span class="scope-chip">${escaped(scope)}</span> ${dim(`${PART_JOIN.trimStart()}${words.ends}`)} <b>${clock(shard.until)}</b> ${dim(`${PART_JOIN.trimStart()}${words.left(spanLeft(shard.until, now))}`)}</span>`)
}

function skillsRow(skills: readonly string[], words: MikoTreeLore): string {
  const value = skills.length === 0
    ? `<span class="none">${escaped(words.noSkills)}</span>`
    : `<span class="miko-skills">${skills.map(skill => `<span class="miko-skill">${escaped(skill)}</span>`).join('')}</span>`
  return row(words.skills, value)
}

function gaugeRows(gauges: MikoGauges | null, words: MikoTreeLore): string {
  if (gauges === null)
    return ''
  return [gauges.ctx === '' ? '' : row(words.ctx, gauges.ctx), gauges.spent === '' ? '' : row(words.spent, gauges.spent)].join('')
}

export function crawlerRow(crawler: MikoCrawler, index: number, now: string, words: MikoTreeLore): string {
  const number = String(index + 1).padStart(CRAWLER_NUMBER_WIDTH, '0')
  const minutes = crawler.startedAt === null ? null : `${minutesBetween(crawler.startedAt, now)} min`
  const task = joined([crawler.description, minutes])
  const summary = `<span><b>#${number}</b>${escaped(`${PART_JOIN}${crawler.kind}`)}</span><span class="chipd" data-state="${escaped(crawler.state.toLowerCase())}">${escaped(crawler.state)}</span>${minutes === null ? '' : dim(minutes)}`
  const children = [
    task === '' ? '' : row(words.task, `<span>${escaped(task)}</span>`),
    crawler.context === null ? '' : row(words.ctx, dim(compact(crawler.context))),
    crawler.spent === null ? '' : row(words.spent, dim(compact(crawler.spent))),
  ].filter(child => child !== '')
  return leaf(children.length === 0 ? `<div class="flat">${summary}</div>` : tree(`${MIKO_CRAWLERS_TREE}-${number}`, false, summary, children))
}

export function crawlersBranch(crawlers: readonly MikoCrawler[], now: string, words: MikoTreeLore): string {
  const live = crawlers.length
  const head = `<span class="head-c">${escaped(words.crawlers)}</span><span class="crawlers-live"${live > 0 ? ' data-live' : ''}>${escaped(words.liveCrawlers(live))}</span>`
  if (live === 0)
    return leaf(`<div class="flat">${head}<span class="flatline-stamp">${escaped(words.flatlined)}</span></div>`)
  return leaf(tree(MIKO_CRAWLERS_TREE, true, head, crawlers.map((crawler, index) => crawlerRow(crawler, index, now, words))))
}

function rootSummary<Window>(parts: MikoPanelParts<Window>, live: boolean): string {
  const { words, bay } = parts
  const model = live && parts.presence.model !== null ? `<span class="miko-model">(${escaped(parts.presence.model)})</span>` : ''
  const chip = bay?.mode.hijacked === true ? `<span class="mode-chip">${escaped(bay.lore.boardMikoChip)}</span>` : ''
  return `<span class="svc-kind">${words.role}</span><span class="lore">${words.name}</span>${model}${chip}${live ? parts.hint : ''}`
}

function mikoTree<Window>(parts: MikoPanelParts<Window>): string {
  const { presence, bay } = parts
  const lore = parts.words.tree
  const first = parts.windows[0]
  const where = bay === undefined ? '' : row(lore.where, `<span>${escaped(bay.lore.boardMikoWhere(bay.mode.hijacked, bay.mode.path))}</span>`)
  const idle = first === undefined && parts.idle !== null ? leaf(`<div class="svc-line">${escaped(parts.idle)}</div>`) : ''
  const children = [
    where,
    idle,
    windowRow(presence, lore),
    shardRow(presence.shard, parts.now, lore),
    gaugeRows(first === undefined ? null : parts.bars(first), lore),
    skillsRow(presence.skills, lore),
    crawlersBranch(presence.crawlers, parts.now, lore),
  ]
  return `<div class="mtree miko-tree">${tree(MIKO_ROOT_TREE, true, rootSummary(parts, first !== undefined), children, ` class="root-sum"${parts.words.plainTitle}`)}</div>`
}

function helpRows(words: TerminalWords): string {
  return words.help.map(row => `<dt>${escaped(row.term)}</dt><dd>${escaped(row.line)}${row.note === undefined ? '' : ` <i>${escaped(`${PART_JOIN.trimStart()}${row.note}`)}</i>`}</dd>`).join('')
}

export function terminalBlock(terminal: MikoTerminal): string {
  const { words } = terminal
  const live = `${words.noneRunning.before} ${TERMINAL_ADD} ${words.noneRunning.after}`
  const link = `data-link-live="${escaped(words.link.live)}" data-link-reconnecting="${escaped(words.link.reconnecting)}" data-link-lost="${escaped(words.link.lost(REASON_MARK))}" data-link-unanswered="${escaped(words.link.unanswered)}" data-link-taken="${escaped(words.link.taken)}" data-close-title="${escaped(words.closeTab)}"`
  const data = `data-folder="${escaped(terminal.folder)}" data-needs-pty="${escaped(words.needsPty(words.ptyInstall))}" data-unreachable="${escaped(words.unreachable(terminal.startCommand))}" data-shell-failed="${escaped(words.shellFailed(REASON_MARK))}" data-xterm-missing="${escaped(words.xtermMissing)}" data-offline="${escaped(words.offline(terminal.startCommand))}" data-live-why="${escaped(live)}" data-live-title="${escaped(words.newTerminal)}" ${link}`
  const bar = `<div class="tty-bar" data-terminal-tabs><span class="add" role="button" tabindex="0" title="${escaped(words.openLive)}" data-terminal-add data-live-add="${TERMINAL_ADD}">${escaped(words.openLive)}</span></div>`
  const off = `<div class="tty-off" data-terminal-off><span class="flatline-stamp">${escaped(words.noShell)}</span><span data-terminal-why>${escaped(words.offline(terminal.startCommand))}</span></div>`
  const help = `<div class="help"><span class="help-head">${escaped(words.helpHead)}</span><dl>${helpRows(words)}</dl></div>`
  const block = `<div class="tty2 tty bevel" id="${TERMINAL_ID}" data-terminal ${data}><div class="tty-main">${bar}${off}<div class="tty-screens" data-terminal-screens></div></div>${help}</div>`
  return `<details class="ttree" open data-tree="${TERMINAL_TREE}" data-terminal-fold><summary><span class="head-t">${escaped(words.title)}</span></summary>${block}</details>`
}

export function mikoPanel<Window>(parts: MikoPanelParts<Window>): string {
  const { bay } = parts
  const mode = bay === undefined ? '' : ` data-mode="${bay.mode.hijacked ? 'hijack' : 'init'}"`
  const daemons = bay === undefined ? '' : daemonsCell(bay.daemons, bay.lore, bay.config === undefined ? '' : configCell(bay.config, bay.lore.boardConfigTree))
  const terminal = parts.terminal === undefined ? '' : terminalBlock(parts.terminal)
  return `<div class="svc bevel" data-role="window"${parts.opener}${mode} data-strip>${mikoTree(parts)}${daemons}${terminal}</div>`
}
