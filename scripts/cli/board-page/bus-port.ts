import type { BusCardEvent, BusFacts, BusTask, OverheadReading } from '../../../src/commands/board/bus.js'
import type { Goal } from '../../../src/commands/board/goal.js'
import type { BoardPort } from '../../../src/commands/board/index.js'
import type { FactoryState } from '../../../src/commands/liveness.js'
import type { ScopedDecision } from '../../core/decisions/decision-tables.js'
import type { BusGlance } from '../../core/layout/bus-path.js'
import type { BoardRepository, BoardRepositoryBus } from '../../core/repositories/board-repository.js'
import type { MutationRepository } from '../../core/repositories/mutation-repository.js'
import type { PlannedStall } from '../../nodes/launch/launch-candidates.js'
import type { QuestionReleasedOverlap } from '../../nodes/launch/launch-holds.js'
import type { OwnerWaitingOverlap } from '../../nodes/launch/owner-waiting-pr.js'
import { latestCardEvents } from '../../../src/commands/board/bus-lanes.js'
import { boardFacts, openTasks } from '../../../src/commands/board/bus.js'
import { goalOf } from '../../../src/commands/board/goal.js'
import { glanceBus } from '../../../src/commands/board/index.js'
import { factoryLiveness } from '../../../src/commands/liveness.js'

export type BoardDecisions = { stale: null, rows: ScopedDecision[], at: number } | { stale: string }

export interface BoardBeats {
  record: (ts: string, building: boolean) => boolean
  close: () => void
}

export interface LaunchStalls {
  planned: (nowMs: number) => PlannedStall[]
  released: (nowMs: number) => QuestionReleasedOverlap[]
  ownerWaiting: (nowMs: number) => OwnerWaitingOverlap[]
}

export type BoardMutations = Pick<MutationRepository, 'openRecords' | 'uncheckedRecords' | 'closedCounts'>

export interface BoardFactViews {
  facts: (now: Date, overhead?: (now: Date) => OverheadReading) => BusFacts
  goal: (now: Date) => Goal | null
  cardEvents: (perCard: number) => Map<number, BusCardEvent[]>
  openTasks: () => BusTask[]
  ownerHolds: (stoppedOutside: ReadonlyMap<number, string>) => Map<number, string>
  liveness: (busPath: string, nowMs: number) => FactoryState
  glance: (busPath: string) => BusGlance
}

export interface BoardViews extends BoardFactViews {
  version: number
  withArchivedCards: (facts: BusFacts) => BusFacts
  decisions: () => BoardDecisions
  launch: LaunchStalls
  mutations: BoardMutations
}

export type BoardPageRepository = BoardRepository & BoardViews

export interface BoardPageFile {
  open: (busPath: string) => BoardPageRepository & { close: () => void }
  openBeats: (busPath: string) => BoardBeats
  staleTicks: number
}

export interface BoardPageBus extends BoardRepositoryBus<BoardViews>, BoardPageFile {
  board: BoardPort
  periodMs: number
  version: number
}

export function boardFactViewsOf(board: BoardPort, db: Parameters<BoardPort['cardReads']>[0]): BoardFactViews {
  return {
    facts: (now, overhead) => boardFacts(overhead === undefined ? board : { ...board, overhead: (_, at) => overhead(at) }, db, now),
    goal: now => goalOf(db, now, board),
    cardEvents: perCard => latestCardEvents(board, db, perCard),
    openTasks: () => openTasks(board, db),
    ownerHolds: stoppedOutside => board.ownerHolds(db, stoppedOutside),
    liveness: (busPath, nowMs) => factoryLiveness(busPath, nowMs, board.readOnly).state,
    glance: busPath => glanceBus(busPath, board.glance),
  }
}
