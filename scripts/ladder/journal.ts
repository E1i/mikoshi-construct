import type { CardStartRow, StartRecord } from '../core/session/tasks.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import type { RoleStamp } from '../ports/client/contract.js'
import type { Expect } from './expect.js'
import type { LadderOutcome, LadderRunParts, LadderRuns } from './ledger.js'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'
import { CARD_STARTED, declaredPayload, GHOST_LINE } from '../core/events/events.js'
import { cardStartedLines } from '../core/session/tasks.js'
import { cardIdOf } from '../ports/identifier-shapes.js'
import { ladderRunsOf } from './ledger.js'

export type RangeDiffOutcome = 'identical' | 'equal' | 'regenerated'

export const NO_ROLE_STAMP = { role: null, role_version: null, instruction_sha: null } as const

export type JournalEntry = LadderTaskFields & (RoleStamp | typeof NO_ROLE_STAMP)

interface LadderTaskFields {
  task: string
  session: string | null
  baseSha: string
  sketch: string | null
  install: number | null
  exit: number | null
  ladder: string
  run: string | null
  iterations: number | null
  class: string | null
  contour: unknown | null
  resultLine: 'present' | 'missing'
  total_cost_usd: number | null
  num_turns: number | null
  duration_ms: number | null
  usage: unknown | null
  agreedSha256: string
  approvedSha256: string
  approvedSketch: string | null
  rangeDiff: RangeDiffOutcome | null
  argsSha256: string | null
  expected: Expect | null
  actual: LadderOutcome['actual']
}

export interface GhostJournal {
  readonly append: (event: BusEvent) => void
  readonly ghostLines: () => string
  readonly cardStarts: () => StartRecord[]
}

interface ClosableBus {
  close: () => void
}

export interface GhostBusParts<Db extends ClosableBus> {
  readonly open: (busPath: string) => Db
  readonly appendEvent: (db: Db, event: BusEvent) => unknown
  readonly openReadOnly: (busPath: string) => Db
  readonly events: (db: Db, query: { types: readonly string[] }) => readonly CardStartRow[]
}

function cardStartsAt<Db extends ClosableBus>(busPath: string, parts: GhostBusParts<Db>): StartRecord[] {
  if (!existsSync(busPath))
    return []
  const db = parts.openReadOnly(busPath)
  try {
    return cardStartedLines(parts.events(db, { types: [CARD_STARTED] }))
  }
  finally {
    db.close()
  }
}

export function ghostJournalAt<Db extends ClosableBus>(busPath: string, parts: GhostBusParts<Db>, ghostLinesText: (busPath: string) => string): GhostJournal {
  return {
    append: (event) => {
      const db = parts.open(busPath)
      try {
        parts.appendEvent(db, event)
      }
      finally {
        db.close()
      }
    },
    ghostLines: () => ghostLinesText(busPath),
    cardStarts: () => cardStartsAt(busPath, parts),
  }
}

export interface LadderBus {
  readonly busPath: string
  readonly journal: GhostJournal
  readonly runs: LadderRuns
}

export function ladderBusAt<Db extends ClosableBus>(busPath: string, parts: GhostBusParts<Db> & LadderRunParts<Db>, ghostLinesText: (busPath: string) => string): LadderBus {
  return { busPath, journal: ghostJournalAt(busPath, parts, ghostLinesText), runs: ladderRunsOf(parts) }
}

export function ghostLineEvent(writer: string, line: object): BusEvent {
  const fields = line as Record<string, unknown>
  return {
    ts: typeof fields.ts === 'string' ? fields.ts : new Date().toISOString(),
    type: GHOST_LINE,
    actor: `worker:${writer}:${process.pid}`,
    cardId: cardIdOf(fields.card),
    pr: null,
    head: null,
    dedupeKey: `${GHOST_LINE}:${randomUUID()}`,
    payload: declaredPayload(GHOST_LINE, line),
    legacy: false,
  }
}

export function recordGhostLine(journal: GhostJournal, writer: string, line: object): void {
  journal.append(ghostLineEvent(writer, line))
}

export function withGhostLines(file: string | null, journal: GhostJournal): string {
  const text = file ?? ''
  const separator = text === '' || text.endsWith('\n') ? '' : '\n'
  return `${text}${separator}${journal.ghostLines()}`
}

export function journalText(journalPath: string, journal: GhostJournal): string {
  return withGhostLines(existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : null, journal)
}

export function taskLine(entry: JournalEntry, ts: string = new Date().toISOString()) {
  return { event: 'task', ts, ...entry, review: null }
}
