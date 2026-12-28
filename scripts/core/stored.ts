import type { DatabaseSync } from 'node:sqlite'
import type { StoredEvent } from './events/stored-event.js'

export type { Fold, ObjectShape, StoredEvent } from './events/stored-event.js'
export { ARRAYS_TOO, objectOrEmpty, OBJECTS_ONLY, payloadOf, reject, Rejection } from './events/stored-event.js'

export const STORED_COLUMNS = 'id, ts, type, card_id, pr, head, dedupe_key, payload'

export function storedByKey(db: DatabaseSync, dedupeKey: string): StoredEvent {
  return db.prepare(`SELECT ${STORED_COLUMNS} FROM events WHERE dedupe_key = ?`).get(dedupeKey) as unknown as StoredEvent
}
