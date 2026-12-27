import type { DatabaseSync } from 'node:sqlite'

const SQLITE_BUSY = 5
const WINNER_COMMIT_WAIT_MS = 5000

export interface WatchCursor {
  offset: number
  busId: number
}

export type OpenStore = (file: string) => DatabaseSync

export function lockIsTaken(error: unknown): boolean {
  return (error as { errcode?: unknown }).errcode === SQLITE_BUSY
}

function storedCursor(db: DatabaseSync): WatchCursor | undefined {
  const row = db.prepare('SELECT journal_offset, bus_id FROM cursor WHERE id = 1').get() as { journal_offset: number, bus_id: number } | undefined
  return row === undefined ? undefined : { offset: Number(row.journal_offset), busId: Number(row.bus_id) }
}

export class WatchCursorRows {
  private constructor(private readonly db: DatabaseSync) {}

  static open(openStore: OpenStore, file: string): WatchCursorRows {
    return new WatchCursorRows(openStore(file))
  }

  takeLock(waitMs: number): void {
    this.db.exec(`PRAGMA busy_timeout = ${waitMs}`)
    this.db.exec('PRAGMA locking_mode = EXCLUSIVE')
    this.db.exec('BEGIN IMMEDIATE')
  }

  createTable(): void {
    this.db.exec(`PRAGMA busy_timeout = ${WINNER_COMMIT_WAIT_MS}`)
    this.db.exec('CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), journal_offset INTEGER NOT NULL CHECK (journal_offset >= 0), bus_id INTEGER NOT NULL CHECK (bus_id >= 0))')
  }

  stored(): WatchCursor | undefined {
    return storedCursor(this.db)
  }

  insert(cursor: WatchCursor): void {
    this.db.prepare('INSERT INTO cursor (id, journal_offset, bus_id) VALUES (1, ?, ?)').run(cursor.offset, cursor.busId)
  }

  write(cursor: WatchCursor): void {
    this.db.exec('BEGIN')
    this.db.prepare('UPDATE cursor SET journal_offset = ?, bus_id = ? WHERE id = 1').run(cursor.offset, cursor.busId)
  }

  commit(): void {
    this.db.exec('COMMIT')
  }

  close(): void {
    this.db.close()
  }
}
