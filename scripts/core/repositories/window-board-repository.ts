import type { DatabaseSync } from 'node:sqlite'
import type { CardBodyReads } from '../card/card-body-reads.js'
import type { CardBusEvent, CardBusEventsQuery } from '../card/card-reads.js'
import type { EventType } from '../events/events.js'
import type { PlanCardReads } from '../plan/plan-readings.js'
import type { BusEventData, BusEventsOf, BusJournal, BusStoredTask } from '../ports/bus-contract.js'
import type { PrRow } from '../pr/pr-readings.js'
import type { ChainRow } from '../session/chain.js'
import type { RoleReading, RoleStampReads } from '../session/roles.js'
import { cardBodyReadsOf } from '../card/card-body-reads.js'
import { stateEventsOfCardsIn } from '../card/card-reads.js'
import { NODE_DETECTED, NODE_EQUIVALENCE } from '../events/events.js'
import { all as allPrs } from '../pr/pr-readings.js'
import { chainOfCard, chainOfDir } from '../session/chain.js'
import { replayDifferences } from '../session/report.js'
import { roleReadings } from '../session/roles.js'

export type BoardProjections = Parameters<typeof replayDifferences>[1]

export interface WindowBoardRepository {
  bodies: CardBodyReads
  pullRequests: () => PrRow[]
  chainOfCard: (cardId: number) => ChainRow | null
  chainOfDir: (dir: string) => ChainRow | null
  roles: () => RoleReading[]
  replayMatches: (projections: BoardProjections) => boolean
}

export type { PlanCardReads } from '../plan/plan-readings.js'

export type BoardJournal = (query: CardBusEventsQuery) => CardBusEvent[]

export interface OverheadReads<Journal> {
  events: Journal
  cardsInStates: (states: readonly string[]) => number[]
}

export interface OverheadPort<Journal> {
  busReads: (db: DatabaseSync) => { events: Journal }
}

export type OpenBoardJournal = (busPath: string) => { events: BoardJournal, close: () => void }

export interface BoardJournalFile {
  openReadOnly: (busPath: string) => DatabaseSync
  events: (db: DatabaseSync, query: CardBusEventsQuery) => CardBusEvent[]
}

export interface CompletionRow {
  id: number
  card_id: number | null
  pr: number | null
  head: string | null
}

export interface CountedTask extends Pick<BusStoredTask, 'id' | 'pr' | 'head' | 'task_key'> {
  card_id: number | null
}

export interface EquivalenceTick {
  id: number
  fields: Readonly<Record<string, unknown>>
}

export interface WindowCountRepository {
  completionsNewestFirst: (type: EventType) => CompletionRow[]
  detectionBefore: (queue: string, key: string, before: number) => { id: number, data: BusEventData | null } | null
  tasksOf: (queue: string) => readonly CountedTask[]
  equivalenceTicksOf: (queue: string, from: number) => EquivalenceTick[]
}

interface EquivalenceSlices {
  slice: (type: typeof NODE_EQUIVALENCE, fields: Array<'only_node' | 'only_derive'>) => EquivalenceTick[]
}

export interface WindowCountPort {
  events: BusEventsOf
  EITHER_JOURNAL: BusJournal
  slicesOf: (db: DatabaseSync) => { where: (scope: { actor: string, from: number, legacy: boolean }) => EquivalenceSlices }
  tasksOfQueue: (db: DatabaseSync, queue: string) => readonly CountedTask[]
}

export interface WindowCountBus extends WindowCountPort {
  openBus: (busPath: string) => DatabaseSync
}

export type OpenWindowCounts = (busPath: string) => WindowCountRepository & { close: () => void }

export function windowBoardRepositoryOf(db: DatabaseSync, { events }: Pick<RoleStampReads, 'events'>): WindowBoardRepository {
  return {
    bodies: cardBodyReadsOf(db),
    pullRequests: () => allPrs(db),
    chainOfCard: cardId => chainOfCard(db, cardId) ?? null,
    chainOfDir: dir => chainOfDir(db, dir) ?? null,
    roles: () => roleReadings({ db, events }),
    replayMatches: projections => replayDifferences(db, projections).differences.length === 0,
  }
}

export function planCardReadsOf(db: DatabaseSync, port: { cardReads: (db: DatabaseSync) => PlanCardReads['cards'] }): PlanCardReads {
  return { bodies: cardBodyReadsOf(db), cards: port.cardReads(db) }
}

export function overheadReadsOf<Journal>(db: DatabaseSync, port: OverheadPort<Journal>): OverheadReads<Journal> {
  return {
    events: port.busReads(db).events,
    cardsInStates: states => [...stateEventsOfCardsIn(db, states).keys()].sort((a, b) => a - b),
  }
}

export function boardJournalAt(bus: BoardJournalFile): OpenBoardJournal {
  return (busPath) => {
    const db = bus.openReadOnly(busPath)
    return { events: query => bus.events(db, query), close: () => db.close() }
  }
}

export function windowCountsOf(db: DatabaseSync, port: WindowCountPort): WindowCountRepository {
  return {
    completionsNewestFirst: type => port.events(db, { types: [type], legacy: port.EITHER_JOURNAL, newestFirst: true }),
    detectionBefore: (queue, key, before) => port.events(db, { keys: [`${NODE_DETECTED}:${queue}:${key}`], types: [NODE_DETECTED], before, legacy: port.EITHER_JOURNAL })[0] ?? null,
    tasksOf: queue => port.tasksOfQueue(db, queue),
    equivalenceTicksOf: (queue, from) => port.slicesOf(db).where({ actor: `worker:${queue}:`, from, legacy: true }).slice(NODE_EQUIVALENCE, ['only_node', 'only_derive']),
  }
}

export function windowCountsAt(bus: WindowCountBus): OpenWindowCounts {
  return (busPath) => {
    const db = bus.openBus(busPath)
    return { ...windowCountsOf(db, bus), close: () => db.close() }
  }
}
