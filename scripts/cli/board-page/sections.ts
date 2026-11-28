import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import path from 'node:path'
import { EITHER_JOURNAL, events, lastEventId } from '../../core/events-query.js'
import { BUS_PULSE, CARD_PULSE, NETWATCH_SKIPPED, NODE_DETECTED, NODE_EQUIVALENCE, PROCESS_HEARTBEAT, REDUCED, SESSION_HEARTBEAT, TASK_RENEWED, WINDOW_HEARTBEAT } from '../../core/events.js'

export const BOARD_STAMP_FILE = 'board-stamp.js'
export const SECTION_FILE_PREFIX = 'board-section-'
export const FULL_BUILD_MS = 60_000
export const CARD_BUILD_EVENT_LIMIT = 500
const SECTION_HASH_DIGITS = 16
const SECTION_FILE = /^board-section-(.+)\.js$/
export const DIALOG_FILE_PREFIX = 'board-dialog-'
const DIALOG_FILE = /^board-dialog-(.+)\.js$/

export type DialogPart = readonly [string, string]

export interface ScriptKind {
  fileOf: (dir: string, name: string) => string
  pattern: RegExp
  script: (name: string, mark: string, html: string) => string
}

export interface BuildPlan {
  kind: 'none' | 'cards' | 'full'
  cursor: number
  touched: ReadonlySet<number>
  stale?: boolean
}

export interface SectionFiles {
  write: (file: string, text: string) => void
  remove?: (file: string) => void
  list?: (dir: string) => string[]
}

export function sectionFileOf(dir: string, name: string): string {
  return path.join(dir, `${SECTION_FILE_PREFIX}${name}.js`)
}

export function sectionHash(html: string): string {
  return createHash('sha256').update(html).digest('hex').slice(0, SECTION_HASH_DIGITS)
}

export function sectionScript(name: string, hash: string, html: string): string {
  return `window.BOARD_SECTION(${JSON.stringify(name)}, ${JSON.stringify(hash)}, ${JSON.stringify(html)})\n`
}

export function dialogFileOf(dir: string, name: string): string {
  return path.join(dir, `${DIALOG_FILE_PREFIX}${name}.js`)
}

export function dialogScript(name: string, html: string): string {
  return `(window.BOARD_DIALOGS = window.BOARD_DIALOGS || {})[${JSON.stringify(name)}] = ${JSON.stringify(html)}\n`
}

export const SECTION_SCRIPTS: ScriptKind = { fileOf: sectionFileOf, pattern: SECTION_FILE, script: sectionScript }
export const DIALOG_SCRIPTS: ScriptKind = { fileOf: dialogFileOf, pattern: DIALOG_FILE, script: (name, _mark, html) => dialogScript(name, html) }

export const SERVICE_EVENTS: ReadonlySet<string> = new Set([SESSION_HEARTBEAT, CARD_PULSE, WINDOW_HEARTBEAT, PROCESS_HEARTBEAT, BUS_PULSE, NETWATCH_SKIPPED, REDUCED, NODE_DETECTED, NODE_EQUIVALENCE, TASK_RENEWED])
export const SERVICE_SCAN_LIMIT = 20 * CARD_BUILD_EVENT_LIMIT
export const BOARD_VIEWER_FILE = 'board-viewer'
export const VIEWER_SEEN_MS = 2 * FULL_BUILD_MS

type Arrived = { kind: 'none' } | { kind: 'many' } | { kind: 'shown', touched: ReadonlySet<number>, unscoped: boolean }

export type Viewing = (nowMs: number) => boolean

export const ALWAYS_VIEWED: Viewing = () => true

export function viewedOnDisk(dir: string, stampFile: string, stat: (file: string) => { atimeMs: number, mtimeMs: number } | undefined = file => statSync(file, { throwIfNoEntry: false })): Viewing {
  return (nowMs) => {
    const marker = stat(path.join(dir, BOARD_VIEWER_FILE))
    const stamp = stat(stampFile)
    return (marker !== undefined && nowMs - marker.mtimeMs < VIEWER_SEEN_MS) || (stamp !== undefined && stamp.atimeMs > stamp.mtimeMs && nowMs - stamp.atimeMs < VIEWER_SEEN_MS)
  }
}

export class LastValue {
  constructor(private last: string | null) {}

  moved(next: string): boolean {
    const moved = next !== this.last
    this.last = next
    return moved
  }
}

export class BuildCursor {
  private seen: number | null = null
  private fullAt = Number.NEGATIVE_INFINITY
  private dirty = false

  constructor(private readonly db: DatabaseSync, private readonly viewing: Viewing = ALWAYS_VIEWED) {}

  plan(nowMs: number): BuildPlan {
    const cursor = lastEventId(this.db)
    const arrived = this.seen === null || cursor === this.seen ? { kind: 'none' as const } : this.arrivedSince(this.seen)
    const minuteDue = nowMs - this.fullAt >= FULL_BUILD_MS
    const changed = this.dirty || arrived.kind !== 'none'
    if (!this.viewing(nowMs))
      return { kind: this.seen === null || (changed && minuteDue) ? 'full' : 'none', cursor, touched: new Set(), stale: changed }
    if (this.seen === null || minuteDue || this.dirty || arrived.kind === 'many' || (arrived.kind === 'shown' && arrived.unscoped))
      return { kind: 'full', cursor, touched: new Set() }
    return arrived.kind === 'shown' ? { kind: 'cards', cursor, touched: arrived.touched } : { kind: 'none', cursor, touched: new Set() }
  }

  built(plan: BuildPlan, nowMs: number): void {
    this.seen = plan.cursor
    this.dirty = plan.kind === 'none' && plan.stale === true
    if (plan.kind === 'full')
      this.fullAt = nowMs
  }

  private arrivedSince(seen: number): Arrived {
    const scanned = events(this.db, { since: seen, legacy: EITHER_JOURNAL, limit: SERVICE_SCAN_LIMIT + 1 })
    const shown = scanned.filter(event => !SERVICE_EVENTS.has(event.type))
    if (scanned.length > SERVICE_SCAN_LIMIT || shown.length > CARD_BUILD_EVENT_LIMIT)
      return { kind: 'many' }
    if (shown.length === 0)
      return { kind: 'none' }
    return { kind: 'shown', touched: new Set(shown.flatMap(event => event.card_id === null ? [] : [event.card_id])), unscoped: shown.some(event => event.card_id === null && event.pr !== null) }
  }
}

export class CardCache<D> {
  private details = new Map<number, D>()
  private dialogs = new Map<number, string>()
  private cards = ''
  private stalls: string[] | null = null

  detailOf(plan: BuildPlan): (card: number) => D | undefined {
    return card => plan.kind === 'cards' && !plan.touched.has(card) ? this.details.get(card) : undefined
  }

  dialogOf(plan: BuildPlan, cards: readonly number[]): (card: number) => string | undefined {
    const same = cards.join(',') === this.cards
    return card => same && plan.kind === 'cards' && !plan.touched.has(card) ? this.dialogs.get(card) : undefined
  }

  stallsOf(plan: BuildPlan): (compute: () => string[]) => string[] {
    return (compute) => {
      if (this.stalls === null || plan.kind !== 'cards' || plan.touched.size > 0)
        this.stalls = compute()
      return this.stalls
    }
  }

  keep(details: ReadonlyMap<number, D>, dialogs: ReadonlyMap<number, string>): void {
    this.details = new Map(details)
    this.dialogs = new Map(dialogs)
    this.cards = [...details.keys()].join(',')
  }
}

export class SectionWriter {
  private readonly held = new Map<string, string>()
  private swept = false

  constructor(private readonly dir: string, private readonly files: SectionFiles, private readonly kind: ScriptKind = SECTION_SCRIPTS) {}

  write(sections: ReadonlyMap<string, string>): Record<string, string> {
    const hashes = new Map([...sections].map(([name, html]) => [name, sectionHash(html)]))
    for (const [name, html] of [...sections].filter(([name]) => this.held.get(name) !== hashes.get(name)))
      this.files.write(this.kind.fileOf(this.dir, name), this.kind.script(name, hashes.get(name)!, html))
    for (const name of this.leftOver(sections))
      this.files.remove?.(this.kind.fileOf(this.dir, name))
    this.held.clear()
    hashes.forEach((hash, name) => this.held.set(name, hash))
    this.swept = true
    return Object.fromEntries(hashes)
  }

  private leftOver(sections: ReadonlyMap<string, string>): string[] {
    const known = this.swept ? [...this.held.keys()] : (this.files.list?.(this.dir) ?? []).flatMap(file => this.kind.pattern.exec(file)?.slice(1, 2) ?? [])
    return known.filter(name => !sections.has(name))
  }
}
