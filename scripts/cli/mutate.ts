import type { MutationJudgedPort } from '../../src/commands/mutate/journal.js'
import type { BusEventDraft } from '../core/ports/bus-contract.js'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { GHOST_LINE } from '../core/events/events.js'
import { cardIdOf } from '../ports/identifier-shapes.js'

const MUTATE_WRITER = 'mutate-judge'

export interface OpenedJournal {
  append: (event: BusEventDraft) => boolean
  close: () => void
}

export function busMutationJudged(open: (busPath: string) => OpenedJournal, busPath: string): MutationJudgedPort {
  return (line) => {
    const intake = open(busPath)
    try {
      intake.append({ ts: line.ts, type: GHOST_LINE, actor: `worker:${MUTATE_WRITER}:${process.pid}`, cardId: cardIdOf(line.card), pr: null, head: null, dedupeKey: `${GHOST_LINE}:${randomUUID()}`, payload: line, legacy: false })
    }
    finally {
      intake.close()
    }
    return busPath
  }
}
