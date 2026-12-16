import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft, BusEventRow } from '../../core/bus-contract.js'
import { createHash } from 'node:crypto'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events.js'

export const FOREIGN_DIVERGENCE = 'foreign-divergence'

const ALARM_KEY_PREFIX = `${BOARD_ALARM}:${FOREIGN_DIVERGENCE}:`

export interface DivergenceBus {
  EITHER_JOURNAL: 'either'
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  events: (db: DatabaseSync, query: { types: readonly string[], keyPrefix?: string, legacy: 'either' }) => BusEventRow[]
}

function digestOf(line: string): string {
  return createHash('sha256').update(line).digest('hex').slice(0, 16)
}

function clearings(bus: DivergenceBus, db: DatabaseSync): BusEventRow[] {
  return bus.events(db, { types: [BOARD_ALARM_CLEARED], legacy: bus.EITHER_JOURNAL })
}

function clearedCount(bus: DivergenceBus, db: DatabaseSync, digest: string): number {
  return clearings(bus, db).filter(cleared => cleared.data?.digest === digest).length
}

interface ActiveAlarm {
  id: number
  dedupe_key: string
  digest: string
}

function activeAlarms(bus: DivergenceBus, db: DatabaseSync): ActiveAlarm[] {
  const cleared = new Set(clearings(bus, db).map(clearing => clearing.data?.alarm))
  return bus.events(db, { types: [BOARD_ALARM], keyPrefix: ALARM_KEY_PREFIX, legacy: bus.EITHER_JOURNAL })
    .filter(alarm => !cleared.has(alarm.dedupe_key))
    .map(alarm => ({ id: alarm.id, dedupe_key: alarm.dedupe_key, digest: alarm.data?.digest as string }))
}

export function recordForeignDivergences(bus: DivergenceBus, db: DatabaseSync, actor: string, ts: string, foreign: string[]): void {
  const current = new Map(foreign.map(line => [digestOf(line), line]))
  const active = activeAlarms(bus, db)
  for (const alarm of active.filter(each => !current.has(each.digest)))
    bus.appendEvent(db, { ts, type: BOARD_ALARM_CLEARED, actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM_CLEARED}:${alarm.dedupe_key}`, payload: { reason: FOREIGN_DIVERGENCE, digest: alarm.digest, alarm: alarm.dedupe_key }, legacy: false })
  for (const [digest, line] of current) {
    const dedupeKey = `${ALARM_KEY_PREFIX}${digest}:${clearedCount(bus, db, digest)}`
    bus.appendEvent(db, { ts, type: BOARD_ALARM, actor, cardId: null, pr: null, head: null, dedupeKey, payload: { reason: FOREIGN_DIVERGENCE, digest, detail: line }, legacy: false })
  }
}
