import type { MutationJudgedPort } from '../../src/commands/mutate/journal.js'
import type { OpenIntake } from '../core/repositories/intake-repository.js'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { GHOST_LINE } from '../core/events.js'
import { cardIdOf } from '../ports/identifier-shapes.js'

const MUTATE_WRITER = 'mutate-judge'

export function busMutationJudged(open: OpenIntake, busPath: string): MutationJudgedPort {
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
