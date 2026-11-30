import type { DatabaseSync } from 'node:sqlite'
import type { StoredEvent } from './stored-event.js'
import { reject } from './stored-event.js'

export type { Fold, StoredEvent } from './stored-event.js'
export { reject, Rejection } from './stored-event.js'

export interface ObjectShape {
  arrays: boolean
}

export const OBJECTS_ONLY: ObjectShape = { arrays: false }
export const ARRAYS_TOO: ObjectShape = { arrays: true }

function parsedObject(payload: string, shape: ObjectShape): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(payload) as unknown
    if (parsed !== null && typeof parsed === 'object' && (shape.arrays || !Array.isArray(parsed)))
      return parsed as Record<string, unknown>
  }
  catch {}
  return null
}

export function objectOrEmpty(text: string, shape: ObjectShape = OBJECTS_ONLY): Record<string, unknown> {
  return parsedObject(text, shape) ?? {}
}

export function payloadOf(event: StoredEvent): Record<string, unknown> {
  return parsedObject(event.payload, OBJECTS_ONLY) ?? reject('payload is not a JSON object')
}

export const STORED_COLUMNS = 'id, ts, type, card_id, pr, head, dedupe_key, payload'

export function storedByKey(db: DatabaseSync, dedupeKey: string): StoredEvent {
  return db.prepare(`SELECT ${STORED_COLUMNS} FROM events WHERE dedupe_key = ?`).get(dedupeKey) as unknown as StoredEvent
}
