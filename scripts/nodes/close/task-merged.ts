import type { BusCloseContract, BusEventRow } from '../../core/ports/bus-contract.js'
import { existsSync } from 'node:fs'
import { JOURNAL_HISTORY_ENDS } from '../../../src/card/closed.js'
import { PR_CLOSED } from '../../core/events/events.js'

export interface BusMerge {
  task: string
  pr: number
  by: string | null
  commit: string | null
  merged: string | null
  event: number
}

export type MergesBus = Pick<BusCloseContract, 'openReadOnly' | 'eventsOf'>

const MERGED_FLAGS: readonly unknown[] = [true, 1]

function field(row: BusEventRow, name: string): string | null {
  return (row.data?.[name] ?? null) as string | null
}

export function busMerges(bus: MergesBus, busPath: string): BusMerge[] {
  if (!existsSync(busPath))
    return []
  const db = bus.openReadOnly(busPath)
  try {
    return bus.eventsOf(db, { types: [PR_CLOSED], withCard: true, withPr: true, from: JOURNAL_HISTORY_ENDS })
      .filter(row => MERGED_FLAGS.includes(row.data?.merged))
      .map(row => ({ task: String(row.card_id), pr: row.pr!, by: field(row, 'merged_by'), commit: field(row, 'commit'), merged: field(row, 'merged_at'), event: row.id }))
  }
  finally {
    db.close()
  }
}
