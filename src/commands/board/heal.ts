import type { BusCardReads } from '../../../scripts/core/bus-readings.js'
import type { Lore } from '../../ui/lore/index.js'
import type { BusDb } from '../cost/bus.js'
import { withReadOnlyBus } from '../../../scripts/core/bus-readings.js'
import { BUS_HEAL_HELD, BUS_HEALED } from '../../../scripts/core/events.js'
import { openReadOnlyBus } from '../cost/bus.js'

export const HEALED_SHOWN_HOURS = 24
const HOUR_MS = 60 * 60_000
const HEAL_ROLE = 'heal'

export interface BoardHeal {
  kind: 'healed' | 'held'
  at: string
  backup: string | null
  done: string
}

function healOf(row: { type: string, ts: string, payload: string }): BoardHeal {
  const payload = JSON.parse(row.payload) as Record<string, unknown>
  const backup = typeof payload.backup === 'string' ? payload.backup : null
  if (row.type === BUS_HEAL_HELD)
    return { kind: 'held', at: row.ts, backup, done: typeof payload.failure === 'string' ? payload.failure : '' }
  const broken = Array.isArray(payload.broken) ? payload.broken.length : 0
  const steps = Array.isArray(payload.steps) ? payload.steps.filter(each => typeof each === 'string') : []
  return { kind: 'healed', at: row.ts, backup, done: `${broken} broken · ${steps.join(' → ')}` }
}

export function lastHeal(db: BusDb, now: Date, busReads: (db: BusDb) => BusCardReads): BoardHeal | null {
  const bus = busReads(db)
  const row = bus.latest({ types: [BUS_HEALED, BUS_HEAL_HELD], valid: true, legacy: bus.eitherJournal })
  if (row === null)
    return null
  const heal = healOf(row)
  return heal.kind === 'held' || now.getTime() - Date.parse(heal.at) <= HEALED_SHOWN_HOURS * HOUR_MS ? heal : null
}

export function healAt(file: string, now: Date, busReads: (db: BusDb) => BusCardReads): BoardHeal | null {
  try {
    return withReadOnlyBus(openReadOnlyBus, file, db => lastHeal(db, now, busReads))
  }
  catch {
    return null
  }
}

export function healLines(lore: Lore, heal: BoardHeal | null): string[] {
  return heal === null ? [] : [lore.boardServiceLine(HEAL_ROLE, heal.kind, heal.backup ?? undefined, `${heal.at} · ${heal.done}`)]
}
