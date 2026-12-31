import type { OpenStore, WatchCursor } from '../core/repositories/watch-cursor-rows.js'
import { rmSync } from 'node:fs'
import process from 'node:process'
import { lockIsTaken, WatchCursorRows } from '../core/repositories/watch-cursor-rows.js'
import { pidAlive } from '../quality/pid-alive.js'
import { refuseLinks, unlinkedText, writeAnew } from './unlinked-files.js'

export const ONCE_STORE = 'miko-watch.db'
export const ANOTHER_CONSUMER = 'another consumer already waits'
const OWNER_SUFFIX = '.owner'
const STORE_SUFFIXES = ['', '-journal', '-wal', '-shm'] as const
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
    return parseLockOwner(unlinkedText(ownerFile(file)) ?? '')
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

export interface LegacyCursor {
  file: string
  text: string | undefined
}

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

function firstCursor(legacy: LegacyCursor, ends: () => WatchCursor): Opened {
  if (legacy.text === undefined)
    return { kind: 'initialized', cursor: ends() }
  const cursor = parseLegacyCursor(legacy.text)
  if (cursor === undefined)
    throw new WatchCursorRefusal(`miko:watch: the old cursor ${legacy.file} is not {"offset": <n ≥ 0>, "busId": <n ≥ 0>}: ${JSON.stringify(legacy.text.slice(0, 200))}`)
  return { kind: 'migrated', cursor }
}

export class OnceStore {
  private constructor(private readonly rows: WatchCursorRows, readonly file: string, readonly opened: Opened, readonly owner: LockOwner) {}

  static open(openStore: OpenStore, file: string, legacy: LegacyCursor, ends: () => WatchCursor, now: () => number, owner: LockOwner = { pid: process.pid, parent: process.ppid }): OnceStore {
    const deadline = now() + TAKEOVER_WAIT_MS
    for (let waitMs = 0; ; waitMs = TAKEOVER_STEP_MS) {
      try {
        return OnceStore.lock(openStore, file, legacy, ends, owner, waitMs)
      }
      catch (error) {
        if (!(error instanceof ConsumerWaits && deadOwner(recordedOwner(file)) && now() < deadline))
          throw error
      }
    }
  }

  private static lock(openStore: OpenStore, file: string, legacy: LegacyCursor, ends: () => WatchCursor, owner: LockOwner, waitMs: number): OnceStore {
    let rows: WatchCursorRows | undefined
    try {
      refuseLinks(STORE_SUFFIXES.map(suffix => `${file}${suffix}`))
      rows = WatchCursorRows.open(openStore, file)
      rows.takeLock(waitMs)
      writeAnew(ownerFile(file), `${JSON.stringify(owner)}\n`)
      rows.createTable()
      const stored = rows.stored()
      const opened: Opened = stored === undefined ? firstCursor(legacy, ends) : { kind: 'stored', cursor: stored }
      if (stored === undefined)
        rows.insert(opened.cursor)
      rows.commit()
      return new OnceStore(rows, file, opened, owner)
    }
    catch (error) {
      rows?.close()
      if (error instanceof WatchCursorRefusal)
        throw error
      if (lockIsTaken(error))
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
      const cursor = this.rows.stored()
      if (cursor === undefined)
        throw new Error('the cursor row is gone')
      return cursor
    }
    catch (error) {
      throw new WatchCursorRefusal(`miko:watch: the cursor in ${this.file} cannot be read: ${(error as Error).message}`)
    }
  }

  write(cursor: WatchCursor): void {
    this.rows.write(cursor)
  }

  commit(): void {
    this.rows.commit()
  }

  close(): void {
    if (recordedOwner(this.file)?.pid === this.owner.pid)
      rmSync(ownerFile(this.file), { force: true })
    this.rows.close()
  }
}
