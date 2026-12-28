import type { DatabaseSync } from 'node:sqlite'
import type { CardReads } from '../card/card-reads.js'
import type { BusCardTransitions, BusEventDraft, BusEventRow, BusEventsOf, BusEventsWhere, BusInTransaction, BusLease, BusOpenOwnerWait, BusQueueName, BusSlice, BusSliceReader, BusStoredTask, BusWaitAsk, BusWaitLift, BusWaitLiftKind } from '../ports/bus-contract.js'
import { ANSWER_STEP, CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DROPPED, CARD_RELEASED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, GATE_RUN, MERGE_DONE, PR_OBSERVED, PR_OPENED, REVIEW_RECORDED, SESSION_HEARTBEAT } from '../events/events.js'
import * as prs from '../pr/pr-readings.js'

const ANY = 'any'
const ENDS_OF_A_START = [CARD_SESSION_ENDED, CARD_STOPPED, CARD_ANSWERED, MERGE_DONE, CARD_CLOSED, CARD_DROPPED] as const

export interface RoundEvents {
  admitted: BusSlice[]
  answered: BusSlice[]
  reviewed: BusSlice[]
  steps: BusSlice[]
  starts: BusSlice[]
  beats: BusSlice[]
  ends: BusSlice[]
}

export interface CardSessionEvents {
  start: BusSlice | null
  beats: BusSlice[]
}

export interface StartsAndEnds {
  starts: BusSlice[]
  ends: BusSlice[]
}

export interface RoundReadPort {
  read: (db: DatabaseSync) => BusSliceReader
}

export interface RoundReads {
  measuredFrom: (event: number) => RoundEvents
  sessionOfCard: (card: number) => CardSessionEvents
  gateRunsOfCard: (card: number) => BusSlice[]
  lastStartsAndEnds: () => StartsAndEnds
  pushesOfCardFrom: (card: number, event: number) => BusSlice[]
  releasesOfCardFrom: (card: number, event: number) => BusSlice[]
}

export interface RoundWritePort {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
}

export interface RoundJournal extends RoundReads {
  append: (event: BusEventDraft) => boolean
}

type HeldAtOpen = Pick<BusWaitAsk, 'lift' | 'pr'>
type DeadEndCardReads = Pick<CardReads, 'closedWaitIds' | 'openOwnerWaits'>
export type DeadEndWaitAsk = BusWaitAsk & { lift: BusWaitLift }

export interface RoundPort extends RoundReadPort, RoundWritePort {
  inTransaction: BusInTransaction
  byId: (db: DatabaseSync, id: number) => BusEventRow | null
  events: BusEventsOf
  ofCard: (db: DatabaseSync, card: number, query?: Omit<BusEventsWhere, 'card'>) => BusEventRow[]
  currentHeadOf: (db: DatabaseSync, pr: number) => string | null
  liftHeldAtOpen: (db: DatabaseSync, ask: HeldAtOpen) => BusWaitLiftKind | null
  openOwnerWait: BusOpenOwnerWait
  tasksOfCard: (db: DatabaseSync, card: number) => BusStoredTask[]
  cards: (db: DatabaseSync) => DeadEndCardReads
  ownerWaitsReduced: <T>(db: DatabaseSync, read: () => T) => { rows: T, behind: unknown }
  leased: string
}

export interface CardsUnderOpenWaits {
  cards: number[]
  behind: boolean
}

export interface RoundRepository extends RoundJournal {
  inTransaction: <T>(work: () => T) => T
  byId: (id: number) => BusEventRow | null
  events: (query?: BusEventsWhere) => BusEventRow[]
  ofCard: (card: number, query?: Omit<BusEventsWhere, 'card'>) => BusEventRow[]
  currentHeadOf: (pr: number) => string | null
  openPrOfCard: (card: number) => number | null
  liftHeldAtOpen: (ask: HeldAtOpen) => BusWaitLiftKind | null
  openOwnerWait: (ts: string, actor: string, ask: DeadEndWaitAsk) => string
  tasksOfCard: (card: number) => BusStoredTask[]
  isLeased: (task: Pick<BusStoredTask, 'state'>) => boolean
  closedWaitIds: () => readonly string[]
  cardsUnderOpenWaits: () => CardsUnderOpenWaits
}

export interface StalledRoundPort extends RoundReadPort, RoundWritePort {
  heartbeats: { events: BusEventsOf }
  inTransaction: BusInTransaction
  events: BusEventsOf
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<BusQueueName>, reason: string, context?: BusEventDraft[]) => void
  tasksOfQueue: (db: DatabaseSync, queue: string) => BusStoredTask[]
  leased: string
}

export interface StalledRoundCards extends BusCardTransitions {
  bus: StalledRoundPort
}

export interface StalledRounds extends RoundJournal {
  inTransaction: <T>(work: () => T) => T
  events: (query: BusEventsWhere) => BusEventRow[]
  beats: (query: BusEventsWhere) => BusEventRow[]
  leasedTasksOf: (queues: readonly string[]) => BusStoredTask[]
  releaseTask: (ts: string, lease: BusLease<BusQueueName>, reason: string, context: BusEventDraft[]) => void
}

export type OpenRounds = (busPath: string) => RoundReads & { close: () => void }

function measuredFrom(read: BusSliceReader): RoundEvents {
  const cards = read.where({ card: ANY })
  return {
    admitted: cards.slice(CARD_ADMITTED, ['text'], 'last-per-card'),
    answered: read.slice(CARD_ANSWERED, ['minutes']),
    reviewed: read.slice(REVIEW_RECORDED, ['review_ms']),
    steps: read.slice(ANSWER_STEP, ['seconds']),
    starts: cards.slice(CARD_STARTED, ['session', 'pid']),
    beats: cards.where({ present: ['session'] }).slice(SESSION_HEARTBEAT, ['session']),
    ends: cards.slice(CARD_SESSION_ENDED, ['session']),
  }
}

function sessionOfCard(read: BusSliceReader): CardSessionEvents {
  return {
    start: read.slice(CARD_STARTED, ['session', 'worktree'], 'last')[0] ?? null,
    beats: read.where({ present: ['session'] }).slice(SESSION_HEARTBEAT, ['session']),
  }
}

function lastStartsAndEnds(read: BusSliceReader): StartsAndEnds {
  return {
    starts: read.slice(CARD_STARTED, ['session', 'worktree', 'base', 'pid'], 'last-per-card'),
    ends: ENDS_OF_A_START.flatMap(type => read.slice(type, [], 'last-per-card')),
  }
}

export function roundReadsOf(db: DatabaseSync, port: RoundReadPort): RoundReads {
  return {
    measuredFrom: event => measuredFrom(port.read(db).where({ from: event })),
    sessionOfCard: card => sessionOfCard(port.read(db).where({ card })),
    gateRunsOfCard: card => port.read(db).where({ card }).slice(GATE_RUN, ['seconds']),
    lastStartsAndEnds: () => lastStartsAndEnds(port.read(db).where({ card: ANY })),
    pushesOfCardFrom: (card, event) => {
      const after = port.read(db).where({ card, from: event })
      return [...after.slice(PR_OPENED, []), ...after.slice(PR_OBSERVED, [])].sort((left, right) => left.id - right.id)
    },
    releasesOfCardFrom: (card, event) => port.read(db).where({ card, from: event }).slice(CARD_RELEASED, []),
  }
}

export function roundReadsAt(bus: RoundReadPort & { openReadOnly: (file: string) => DatabaseSync }): OpenRounds {
  return (busPath) => {
    const db = bus.openReadOnly(busPath)
    return { ...roundReadsOf(db, bus), close: () => db.close() }
  }
}

export function roundJournalOf(db: DatabaseSync, port: RoundReadPort & RoundWritePort): RoundJournal {
  return { ...roundReadsOf(db, port), append: event => port.appendEvent(db, event) }
}

export function roundRepositoryOf(db: DatabaseSync, port: RoundPort): RoundRepository {
  return {
    ...roundJournalOf(db, port),
    inTransaction: work => port.inTransaction(db, work),
    byId: id => port.byId(db, id),
    events: query => port.events(db, query),
    ofCard: (card, query) => port.ofCard(db, card, query),
    currentHeadOf: pr => port.currentHeadOf(db, pr),
    openPrOfCard: card => prs.open(db).find(row => row.card_id === card)?.pr ?? null,
    liftHeldAtOpen: ask => port.liftHeldAtOpen(db, ask),
    openOwnerWait: (ts, actor, ask) => port.openOwnerWait(db, ts, actor, { ...ask, lift: ask.lift }),
    tasksOfCard: card => port.tasksOfCard(db, card),
    isLeased: task => task.state === port.leased,
    closedWaitIds: () => port.cards(db).closedWaitIds(),
    cardsUnderOpenWaits: () => {
      const { rows, behind } = port.ownerWaitsReduced(db, () => port.cards(db).openOwnerWaits())
      return { cards: rows.flatMap(wait => wait.card === null ? [] : [wait.card]), behind: behind !== null }
    },
  }
}

export function stalledRoundsOf(db: DatabaseSync, cards: StalledRoundCards): StalledRounds {
  const port = cards.bus
  return {
    ...roundJournalOf(db, port),
    inTransaction: work => port.inTransaction(db, work),
    events: query => port.events(db, query),
    beats: query => port.heartbeats.events(db, query),
    leasedTasksOf: queues => queues.flatMap(queue => port.tasksOfQueue(db, queue)).filter(task => task.state === port.leased).sort((a, b) => a.id - b.id),
    releaseTask: (ts, lease, reason, context) => port.releaseTask(db, cards, ts, lease, reason, context),
  }
}
