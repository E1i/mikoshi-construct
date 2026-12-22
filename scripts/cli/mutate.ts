import type { DatabaseSync } from 'node:sqlite'
import type { MutationJudgedPort } from '../../src/commands/mutate/journal.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { GHOST_LINE } from '../core/events.js'
import { cardIdOf } from '../ports/identifier-shapes.js'

const MUTATE_WRITER = 'mutate-judge'

export interface MutateBus {
  open: (busPath: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
}

export function busMutationJudged(bus: MutateBus, busPath: string): MutationJudgedPort {
  return (line) => {
    const db = bus.open(busPath)
    try {
      bus.appendEvent(db, { ts: line.ts, type: GHOST_LINE, actor: `worker:${MUTATE_WRITER}:${process.pid}`, cardId: cardIdOf(line.card), pr: null, head: null, dedupeKey: `${GHOST_LINE}:${randomUUID()}`, payload: line, legacy: false })
    }
    finally {
      db.close()
    }
    return busPath
  }
}
