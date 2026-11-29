import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from './stored.js'
import { WATERMARKS } from './bus-readings.js'
import { appliedOrRejected } from './rejection.js'
import { STORED_COLUMNS } from './stored.js'

export { WATERMARKS }

export interface IncrementalProjection {
  table: string
  folds: Record<string, Fold>
}

export function watermarkOf(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT through_event_id FROM ${WATERMARKS} WHERE projection = ?`).get(table) as { through_event_id: number } | undefined
  return Number(row?.through_event_id ?? 0)
}

export function markReduced(db: DatabaseSync, table: string, through: number): void {
  db.prepare(`
    INSERT INTO ${WATERMARKS} (projection, through_event_id) VALUES (?, ?)
    ON CONFLICT (projection) DO UPDATE SET through_event_id = excluded.through_event_id
  `).run(table, through)
}

export function lastEventId(db: DatabaseSync): number {
  return Number((db.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get() as { id: number }).id)
}

export interface CursorProjection<S> {
  start: () => S
  advance: (db: DatabaseSync, state: S, after: number, through: number) => void
}

interface FoldedThrough<S> {
  through: number
  state: S
}

export class CursorFold<S> {
  private readonly held = new WeakMap<DatabaseSync, FoldedThrough<S>>()

  constructor(private readonly projection: CursorProjection<S>) {}

  cursorOf(db: DatabaseSync): number {
    return this.held.get(db)?.through ?? 0
  }

  of(db: DatabaseSync): S {
    const through = lastEventId(db)
    const was = this.held.get(db)
    const kept = was !== undefined && was.through <= through ? was : { through: 0, state: this.projection.start() }
    if (kept.through < through)
      this.projection.advance(db, kept.state, kept.through, through)
    this.held.set(db, { through, state: kept.state })
    return kept.state
  }
}

export function reduceProjection(db: DatabaseSync, projection: IncrementalProjection): void {
  const from = watermarkOf(db, projection.table)
  const through = lastEventId(db)
  const types = Object.keys(projection.folds)
  const events = db.prepare(`SELECT ${STORED_COLUMNS} FROM events WHERE id > ? AND id <= ? AND legacy = 0 AND type IN (${types.map(() => '?').join(', ')}) ORDER BY id`)
    .all(from, through, ...types) as unknown as StoredEvent[]
  for (const event of events)
    appliedOrRejected(db, event, projection.folds[event.type]!)
  markReduced(db, projection.table, through)
}
