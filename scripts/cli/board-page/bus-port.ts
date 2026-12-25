import type { DatabaseSync } from 'node:sqlite'
import type { BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardPort } from '../../../src/commands/board/index.js'
import type { EventType } from '../../core/events.js'
import type { CardChainPort } from '../../core/repositories/pull-request-observation-repository.js'
import type { RoundReadPort } from '../../core/repositories/round-repository.js'
import type { HeldCardReads } from '../../core/repositories/window-watch-repository.js'
import type { InForceDecision } from '../../policy/decisions/index.js'
import type { LaunchStalls } from '../board-warnings.js'
import type { CursorReads } from './sections.js'

export type BoardDecisions = { stale: null, rows: InForceDecision[], at: number } | { stale: string }

export interface BoardSlice {
  id: number
  ts: string | null
  card: number | null
  fields: Readonly<Record<string, unknown>>
}

export interface BoardSliceWhere {
  card?: number
  from?: number
}

export interface BoardBeats {
  record: (ts: string) => boolean
  close: () => void
}

export interface BoardPageBus {
  board: BoardPort
  launch: LaunchStalls
  heldCardReads: HeldCardReads
  chain: CardChainPort
  withArchivedCards: (facts: BusFacts, db: DatabaseSync) => BusFacts
  rounds: RoundReadPort
  slices: (db: DatabaseSync, where: BoardSliceWhere, type: EventType, fields: readonly string[], take: 'all' | 'last') => BoardSlice[]
  decisions: (db: DatabaseSync) => BoardDecisions
  cursorReads: (db: DatabaseSync) => CursorReads
  openReadOnly: (busPath: string) => DatabaseSync
  openBeats: (busPath: string) => BoardBeats
  staleTicks: number
  periodMs: number
  version: number
}
