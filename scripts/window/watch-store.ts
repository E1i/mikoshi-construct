import type { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { ARRAYS_TOO, objectOrEmpty } from '../core/stored-event.js'
import { alive } from '../supervisor/bg.js'
import { WatchRefusal } from './watch-refusal.js'

export const ONCE_STORE = 'miko-watch.db'
export const ANOTHER_CONSUMER = 'another consumer already waits'
const SQLITE_BUSY = 5
const WINNER_COMMIT_WAIT_MS = 5000
const OWNER_SUFFIX = '.owner'
const TAKEOVER_WAIT_MS = 5000
const TAKEOVER_STEP_MS = 100

class ConsumerWaits extends WatchRefusal {}

export interface LockOwner {
  pid: number
  parent: number
}

export function ownerFile(file: string): string {
  return `${file}${OWNER_SUFFIX}`
}

function parseLockOwner(text: string): LockOwner | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null)
      return undefined
    const { pid, parent } = parsed as { pid?: unknown, parent?: unknown }
    return Number.isSafeInteger(pid) && Number.isSafeInteger(parent) && (pid as number) > 0 && (parent as number) > 0
      ? { pid: pid as number, parent: parent as number }
      : undefined
  }
  catch {
    return undefined
  }
}

function recordedOwner(file: string): LockOwner | undefined {
  try {
    return parseLockOwner(readFileSync(ownerFile(file), 'utf8'))
  }
  catch {
    return undefined
  }
}

export function parentGone(owner: LockOwner): boolean {
  return !alive(owner.parent) || (owner.pid === process.pid && process.ppid !== owner.parent)
}

function deadOwner(owner: LockOwner | undefined): boolean {
  return owner !== undefined && !(alive(owner.pid) && alive(owner.parent))
}

export function watchHeld(file: string): boolean {
  const owner = recordedOwner(file)
  return owner !== undefined && !deadOwner(owner)
}

export interface WatchCursor {
  offset: number
  busId: number
}

export interface LegacyCursor {
  file: string
  text: string | undefined
}

export type OpenStore = (file: string) => DatabaseSync

export interface Opened { kind: 'stored' | 'migrated' | 'initialized', cursor: WatchCursor }

export function parseLegacyCursor(text: string): WatchCursor | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null)
      return undefined
    const { offset, busId } = parsed as { offset?: unknown, busId?: unknown }
    return Number.isSafeInteger(offset) && Number.isSafeInteger(busId) && (offset as number) >= 0 && (busId as number) >= 0
      ? { offset: offset as number, busId: busId as number }
      : undefined
  }
  catch {
    return undefined
  }
}

function busy(error: unknown): boolean {
  return (error as { errcode?: unknown }).errcode === SQLITE_BUSY
}

function storedCursor(db: DatabaseSync): WatchCursor | undefined {
  const row = db.prepare('SELECT journal_offset, bus_id FROM cursor WHERE id = 1').get() as { journal_offset: number, bus_id: number } | undefined
  return row === undefined ? undefined : { offset: Number(row.journal_offset), busId: Number(row.bus_id) }
}

function firstCursor(legacy: LegacyCursor, ends: () => WatchCursor): Opened {
  if (legacy.text === undefined)
    return { kind: 'initialized', cursor: ends() }
  const cursor = parseLegacyCursor(legacy.text)
  if (cursor === undefined)
    throw new WatchRefusal(`miko:watch: the old cursor ${legacy.file} is not {"offset": <n ≥ 0>, "busId": <n ≥ 0>}: ${JSON.stringify(legacy.text.slice(0, 200))}`)
  return { kind: 'migrated', cursor }
}

export class OnceStore {
  private constructor(private readonly db: DatabaseSync, readonly file: string, readonly opened: Opened, readonly owner: LockOwner) {}

  static open(openStore: OpenStore, file: string, legacy: LegacyCursor, ends: () => WatchCursor, owner: LockOwner = { pid: process.pid, parent: process.ppid }): OnceStore {
    const deadline = Date.now() + TAKEOVER_WAIT_MS
    for (let waitMs = 0; ; waitMs = TAKEOVER_STEP_MS) {
      try {
        return OnceStore.lock(openStore, file, legacy, ends, owner, waitMs)
      }
      catch (error) {
        if (!(error instanceof ConsumerWaits && deadOwner(recordedOwner(file)) && Date.now() < deadline))
          throw error
      }
    }
  }

  private static lock(openStore: OpenStore, file: string, legacy: LegacyCursor, ends: () => WatchCursor, owner: LockOwner, waitMs: number): OnceStore {
    let db: DatabaseSync | undefined
    try {
      db = openStore(file)
      db.exec(`PRAGMA busy_timeout = ${waitMs}`)
      db.exec('PRAGMA locking_mode = EXCLUSIVE')
      db.exec('BEGIN IMMEDIATE')
      writeFileSync(ownerFile(file), `${JSON.stringify(owner)}\n`)
      db.exec(`PRAGMA busy_timeout = ${WINNER_COMMIT_WAIT_MS}`)
      db.exec('CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), journal_offset INTEGER NOT NULL CHECK (journal_offset >= 0), bus_id INTEGER NOT NULL CHECK (bus_id >= 0))')
      const stored = storedCursor(db)
      const opened: Opened = stored === undefined ? firstCursor(legacy, ends) : { kind: 'stored', cursor: stored }
      if (stored === undefined)
        db.prepare('INSERT INTO cursor (id, journal_offset, bus_id) VALUES (1, ?, ?)').run(opened.cursor.offset, opened.cursor.busId)
      db.exec('COMMIT')
      return new OnceStore(db, file, opened, owner)
    }
    catch (error) {
      db?.close()
      if (error instanceof WatchRefusal)
        throw error
      if (busy(error))
        throw new ConsumerWaits(`miko:watch: ${ANOTHER_CONSUMER} on ${file}`)
      throw new WatchRefusal(`miko:watch: ${file} cannot be opened as the --once cursor: ${(error as Error).message}`)
    }
  }

  openedLine(): string {
    const { kind, cursor } = this.opened
    const at = `journal offset ${cursor.offset}, bus id ${cursor.busId}`
    if (kind === 'initialized')
      return `no cursor: initialized at ${at}; earlier events are not delivered`
    return kind === 'migrated' ? `miko:watch: the cursor moved into ${this.file} at ${at}` : `miko:watch: the cursor in ${this.file} is at ${at}`
  }

  cursor(): WatchCursor {
    try {
      const cursor = storedCursor(this.db)
      if (cursor === undefined)
        throw new Error('the cursor row is gone')
      return cursor
    }
    catch (error) {
      throw new WatchRefusal(`miko:watch: the cursor in ${this.file} cannot be read: ${(error as Error).message}`)
    }
  }

  write(cursor: WatchCursor): void {
    this.db.exec('BEGIN')
    this.db.prepare('UPDATE cursor SET journal_offset = ?, bus_id = ? WHERE id = 1').run(cursor.offset, cursor.busId)
  }

  commit(): void {
    this.db.exec('COMMIT')
  }

  close(): void {
    if (recordedOwner(this.file)?.pid === this.owner.pid)
      rmSync(ownerFile(this.file), { force: true })
    this.db.close()
  }
}

export interface WokenSignal { kind: string, subject: string, facts: string }

export interface WokenStall { cardId: number, lastEventId: number }

export function legacyCursor(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

export function signalIdentity(signal: Pick<WokenSignal, 'kind' | 'subject'>): string {
  return `${signal.kind} · ${signal.subject}`
}

export function withWokenSignals(woken: ReadonlyMap<string, string>, signals: readonly WokenSignal[]): Map<string, string> {
  return new Map([...woken, ...signals.map(signal => [signalIdentity(signal), signal.facts] as const)])
}

export function parseWokenStalls(text: string): Map<number, number> | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return undefined
    const entries = Object.entries(parsed as Record<string, unknown>)
    if (!entries.every(([card, id]) => /^[1-9]\d*$/.test(card) && Number.isSafeInteger(id) && (id as number) > 0))
      return undefined
    return new Map(entries.map(([card, id]) => [Number(card), id as number]))
  }
  catch {
    return undefined
  }
}

export function readWokenStalls(file: string): Map<number, number> {
  if (!existsSync(file))
    return new Map()
  const text = readFileSync(file, 'utf8')
  const woken = parseWokenStalls(text)
  if (woken === undefined)
    throw new WatchRefusal(`miko:watch: ${file} is not {"<card>": <last event id it woke on>}: ${JSON.stringify(text.slice(0, 200))}`)
  return woken
}

export function withWoken(woken: ReadonlyMap<number, number>, stalls: readonly WokenStall[]): Map<number, number> {
  const next = new Map(woken)
  for (const stall of stalls)
    next.set(stall.cardId, Math.max(next.get(stall.cardId) ?? 0, stall.lastEventId))
  return next
}

function writeWhole(file: string, value: unknown): void {
  const draft = `${file}.draft`
  writeFileSync(draft, `${JSON.stringify(value)}\n`)
  renameSync(draft, file)
}

export function rememberStalls(file: string, stalls: readonly WokenStall[]): void {
  writeWhole(file, Object.fromEntries([...withWoken(readWokenStalls(file), stalls)].sort((a, b) => a[0] - b[0])))
}

export function readWokenSignals(file: string): Map<string, string> {
  const woken = existsSync(file) ? Object.entries(objectOrEmpty(readFileSync(file, 'utf8'), ARRAYS_TOO)) : []
  return new Map(woken.filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

export function rememberSignals(file: string, signals: readonly WokenSignal[]): void {
  writeWhole(file, Object.fromEntries(withWokenSignals(readWokenSignals(file), signals)))
}
