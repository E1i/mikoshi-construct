import type { DatabaseSync } from 'node:sqlite'
import type { EventsOf } from './handover.js'
import type { QueuedTask } from './queue.js'
import type { StoredEvent } from './stored.js'
import { keyOf } from './queue.js'
import { STORED_COLUMNS } from './stored.js'
import { lastEventId } from './watermark.js'

export const NODE_CURSORS = 'node_cursors'

const WILDCARD = '*'

const TAKEN_SINCE = `SELECT 1 FROM tasks WHERE task_key = ? AND event_id > ?`

const CHANGED_SINCE = `
  SELECT 1 FROM events WHERE id > ? AND actor IS NOT ? AND (card_id = ? OR pr = ?) LIMIT 1
`

export function exactAndPrefixes(pattern: readonly string[]): { exact: string[], prefixes: string[] } {
  const exact: string[] = []
  const prefixes: string[] = []
  for (const type of pattern) {
    const wildcard = type.indexOf(WILDCARD)
    if (type === '' || (wildcard !== -1 && wildcard !== type.length - 1) || type === WILDCARD)
      throw new Error(`an event pattern is an event type, or a type prefix ending in a trailing ${WILDCARD}: ${JSON.stringify(type)}`)
    if (wildcard === -1)
      exact.push(type)
    else
      prefixes.push(type.slice(0, -1))
  }
  return { exact, prefixes }
}

export function matchingEvents(db: DatabaseSync, pattern: readonly string[], after: number, through: number): StoredEvent[] {
  const { exact, prefixes } = exactAndPrefixes(pattern)
  const terms = [
    ...(exact.length === 0 ? [] : [`type IN (${exact.map(() => '?').join(', ')})`]),
    ...prefixes.map(() => 'substr(type, 1, ?) = ?'),
  ]
  const query = `SELECT ${STORED_COLUMNS} FROM events WHERE id > ? AND id <= ? AND (${terms.join(' OR ')}) ORDER BY id`
  return db.prepare(query).all(after, through, ...exact, ...prefixes.flatMap(prefix => [prefix.length, prefix])) as unknown as StoredEvent[]
}

export function eventsIn(db: DatabaseSync): EventsOf {
  return pattern => matchingEvents(db, pattern, 0, Number.MAX_SAFE_INTEGER)
}

export function cursorAt(db: DatabaseSync, kind: string): number | null {
  const row = db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = ?`).get(kind) as { event_id: number } | undefined
  return row === undefined ? null : Number(row.event_id)
}

export function openCursor(db: DatabaseSync, kind: string): number {
  db.prepare(`INSERT INTO ${NODE_CURSORS} (kind, event_id) VALUES (?, ?) ON CONFLICT (kind) DO NOTHING`).run(kind, lastEventId(db))
  return cursorAt(db, kind)!
}

export function moveCursor(db: DatabaseSync, kind: string, eventId: number): void {
  db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = ? WHERE kind = ?`).run(eventId, kind)
}

export function stillStands(db: DatabaseSync, task: QueuedTask, actor: string, through: number): boolean {
  const taken = db.prepare(TAKEN_SINCE).get(keyOf(task), through) !== undefined
  return !taken && db.prepare(CHANGED_SINCE).get(through, actor, task.cardId, task.pr ?? null) === undefined
}
