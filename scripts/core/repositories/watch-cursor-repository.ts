import type { DatabaseSync } from 'node:sqlite'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { pidAlive } from '../../quality/pid-alive.js'

export const ONCE_STORE = 'miko-watch.db'
export const ANOTHER_CONSUMER = 'another consumer already waits'
const SQLITE_BUSY = 5
const WINNER_COMMIT_WAIT_MS = 5000
const OWNER_SUFFIX = '.owner'
const TAKEOVER_WAIT_MS = 5000
const TAKEOVER_STEP_MS = 100

export class WatchCursorRefusal extends Error {}

class ConsumerWaits extends WatchCursorRefusal {}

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
  return !pidAlive(owner.parent) || (owner.pid === process.pid && process.ppid !== owner.parent)
}

function deadOwner(owner: LockOwner | undefined): boolean {
  return owner !== undefined && !(pidAlive(owner.pid) && pidAlive(owner.parent))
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

function parseLegacyCursor(text: string): WatchCursor | undefined {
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
    throw new WatchCursorRefusal(`miko:watch: the old cursor ${legacy.file} is not {"offset": <n ≥ 0>, "busId": <n ≥ 0>}: ${JSON.stringify(legacy.text.slice(0, 200))}`)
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
      if (error instanceof WatchCursorRefusal)
        throw error
      if (busy(error))
        throw new ConsumerWaits(`miko:watch: ${ANOTHER_CONSUMER} on ${file}`)
      throw new WatchCursorRefusal(`miko:watch: ${file} cannot be opened as the --once cursor: ${(error as Error).message}`)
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
      throw new WatchCursorRefusal(`miko:watch: the cursor in ${this.file} cannot be read: ${(error as Error).message}`)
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
