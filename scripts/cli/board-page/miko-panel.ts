import type { Daemon, WindowGrants } from './daemon-catalog.js'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { DAEMON_READER, daemonCatalog, DISK_CATALOG, installedDaemons, LOADED_SOURCE, windowGrants } from './daemon-catalog.js'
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
}

export interface MikoBay {
  mode: MikoMode
  daemons: DaemonsReading
  lore: DaemonWords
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

export function mikoBay(root: string, loadedSkills: readonly string[], lore: DaemonWords, exists: (file: string) => boolean = existsSync, home: string = homedir(), grants: WindowGrants = windowGrants(root, home)): MikoBay {
  return { mode: mikoMode(root, exists, home), daemons: { daemons: installedDaemons(daemonCatalog(root, DISK_CATALOG, home), loadedSkills, grants), reader: DAEMON_READER, loadedIn: LOADED_SOURCE }, lore }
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
  return `<span class="daemon-pane" id="${paneId(daemon)}" role="tooltip" data-daemon-pane="${escaped(daemon.daemon)}" data-state="${daemonState(daemon)}"${installedMark(daemon)}><span class="pane-name">${escaped(daemon.daemon)}</span><span class="pane-tag">${escaped(lore.boardDaemonState(runs(daemon)))}</span><span class="pane-description"${daemon.description === null ? ' data-none' : ''}>${escaped(daemon.description ?? lore.boardDaemonPane.noDescription)}</span><span class="pane-head">${escaped(lore.boardDaemonPane.mutations(daemon.mutations.length))}</span><ul class="pane-mutations">${mutations}</ul></span>`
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
  const installed = daemons.filter(daemon => daemon.installed).length
  const loaded = daemons.filter(runs).length
  const none = loaded === 0 ? `<span class="none-chip">${escaped(lore.boardDaemonsHead.loaded(loaded))}</span>` : ''
  return `<summary class="daemons-head"><span class="head-d">${escaped(lore.boardDaemonsHead.title)}</span><span class="daemons-chip">${escaped(lore.boardDaemonsHead.installed(installed))}</span>${none}</summary>`
}

export function daemonsCell(reading: DaemonsReading, lore: DaemonWords): string {
  const { daemons } = reading
  const body = daemons.length === 0
    ? `<div class="svc-line daemons-unread">${escaped(lore.boardDaemonsUnread(reading.reader, reading.loadedIn))}</div>`
    : `<ul class="daemon-rows" style="--_chars: ${longestName(daemons)}">${daemons.map(daemon => daemonRow(daemon, lore)).join('')}</ul>`
  return `<div class="miko-daemons dtree bevel"><details open>${daemonsHead(daemons, lore)}${body}</details></div>`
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

export function mikoPanel<Window>(parts: MikoPanelParts<Window>): string {
  const { bay } = parts
  const mode = bay === undefined ? '' : ` data-mode="${bay.mode.hijacked ? 'hijack' : 'init'}"`
  const daemons = bay === undefined ? '' : daemonsCell(bay.daemons, bay.lore)
  return `<div class="svc bevel" data-role="window"${parts.opener}${mode} data-strip>${mikoTree(parts)}${daemons}</div>`
}
