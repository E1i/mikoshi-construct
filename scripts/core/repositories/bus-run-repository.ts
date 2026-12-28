import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions, BusEventDraft, BusHeavyRun, BusLease, BusLeaseHolders, BusQueueName, BusReduceCount, BusSupervisorDb } from '../ports/bus-contract.js'
import { REDUCED, WORKER_DOWN } from '../events/events.js'

const DOWN_ACTOR = 'policy'
const REDUCER_ACTOR = 'reducer'
const NOTHING_TO_APPEND: BusEventDraft[] = []

export type SlotLease = BusLease<BusQueueName>

export interface HeavyRunTask {
  queue: BusHeavyRun
  cardId: number
  generation: string
}

export interface SlotLimits {
  slots: number
  silentMs: number
}

export interface HeavyRunSlots {
  renewMs: number
  takeSlot: (ts: string, task: HeavyRunTask, actor: string, limits: SlotLimits) => SlotLease | null
  renewSlot: (ts: string, lease: SlotLease) => void
  giveSlotBack: (ts: string, lease: SlotLease) => void
  isStaleLease: (error: unknown) => boolean
}

export type TakenGateRun = { kind: 'imported' } | { kind: 'again' } | { kind: 'refused', error: unknown }

export interface GateRunRecords {
  takeGateRuns: (runs: readonly BusEventDraft[]) => TakenGateRun[]
}

export interface CardStanding {
  card: number
  state: string
  prs: number[]
  openPr: boolean
  openWait: boolean
}

export interface BoardThreadDown {
  worker: string
  cause: string
  failures: number
  nextAttemptAt: Date
}

export interface BusRunRepository extends HeavyRunSlots, GateRunRecords {
  cardStandings: () => CardStanding[]
  closeWaitsOfEndedCards: (ts: string) => string[]
  recordBoardThreadDown: (ts: string, down: BoardThreadDown) => void
}

export interface ReducerRecords {
  lastEventId: () => number
  reducedThrough: () => number
  reduce: () => BusReduceCount
  recordReduced: (ts: string, through: number, count: BusReduceCount) => void
}

export interface EventsWaker {
  wakingEventsNotifier: (notify: (through: number) => void) => (through: number) => void
  writeEventsStamp: (busPath: string, through: number) => void
}

export interface HeavyRunSlotsPort extends Pick<BusLeaseHolders, 'expireLeases' | 'leaseWhileFree' | 'renewLease' | 'completeTask' | 'isStaleLease' | 'renewMs'> {
  cardTransitions: () => BusCardTransitions
}

export type GateRunPort = Pick<BusSupervisorDb<unknown>, 'appendEvent' | 'inTransaction'>

export interface RunCardReads {
  openOwnerWaits: () => readonly { card: number | null }[]
  cardsWithAState: () => ReadonlyMap<number, string>
}

export interface CardStandingsPort {
  cardReads: (db: DatabaseSync) => RunCardReads
  pullRequests: (db: DatabaseSync) => readonly { pr: number, card_id: number | null, state: string | null }[]
}

export interface BusRunPort extends HeavyRunSlotsPort, GateRunPort, CardStandingsPort {
  closeWaitsOfEndedCards: (db: DatabaseSync, ts: string) => string[]
}

export type ReducerPort<P> = Pick<BusSupervisorDb<P>, 'appendEvent' | 'lastEventId' | 'reduce' | 'reducedThrough'>

export type EventsWakerPort = Pick<BusSupervisorDb<unknown>, 'wakingEventsNotifier' | 'writeEventsStamp'>

export function heavyRunSlotsOf(db: DatabaseSync, port: HeavyRunSlotsPort): HeavyRunSlots {
  return {
    renewMs: port.renewMs,
    takeSlot: (ts, task, actor, { slots, silentMs }) => {
      port.expireLeases(db, port.cardTransitions(), ts, silentMs)
      return port.leaseWhileFree(db, ts, task, actor, slots)
    },
    renewSlot: (ts, lease) => port.renewLease(db, ts, lease),
    giveSlotBack: (ts, lease) => port.completeTask(db, port.cardTransitions(), ts, lease, NOTHING_TO_APPEND),
    isStaleLease: error => port.isStaleLease(error),
  }
}

export function gateRunRecordsOf(db: DatabaseSync, port: GateRunPort): GateRunRecords {
  const taken = (run: BusEventDraft): TakenGateRun => {
    try {
      return { kind: port.appendEvent(db, run) ? 'imported' : 'again' }
    }
    catch (error) {
      return { kind: 'refused', error }
    }
  }
  return { takeGateRuns: runs => port.inTransaction(db, () => runs.map(taken)) }
}

export function cardStandingsOf(db: DatabaseSync, port: CardStandingsPort): CardStanding[] {
  const cards = port.cardReads(db)
  const [waiting, pulls] = [new Set(cards.openOwnerWaits().flatMap(wait => wait.card ?? [])), port.pullRequests(db)]
  return [...cards.cardsWithAState()].map(([card, state]) => {
    const own = pulls.filter(pull => pull.card_id === card)
    return { card, state, prs: own.map(pull => pull.pr), openPr: own.some(pull => pull.state === 'open'), openWait: waiting.has(card) }
  })
}

export function busRunRepositoryOf(db: DatabaseSync, port: BusRunPort): BusRunRepository {
  return {
    ...heavyRunSlotsOf(db, port),
    ...gateRunRecordsOf(db, port),
    cardStandings: () => cardStandingsOf(db, port),
    closeWaitsOfEndedCards: ts => port.inTransaction(db, () => port.closeWaitsOfEndedCards(db, ts)),
    recordBoardThreadDown: (ts, down) => {
      port.appendEvent(db, { ts, type: WORKER_DOWN, actor: DOWN_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_DOWN}:${down.worker}:${ts}`, payload: { worker: down.worker, failures: down.failures, cause: down.cause, next_attempt_at: down.nextAttemptAt.toISOString() }, legacy: false })
    },
  }
}

export function reducerRecordsOf<P>(db: DatabaseSync, port: ReducerPort<P>, projections: P): ReducerRecords {
  return {
    lastEventId: () => port.lastEventId(db),
    reducedThrough: () => port.reducedThrough(db),
    reduce: () => port.reduce(db, 'pending', projections),
    recordReduced: (ts, through, count) => {
      port.appendEvent(db, { ts, type: REDUCED, actor: REDUCER_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${REDUCED}:${ts}`, payload: { through_event_id: through, ...count }, legacy: false })
    },
  }
}

export function eventsWakerOf(db: DatabaseSync, port: EventsWakerPort): EventsWaker {
  return {
    wakingEventsNotifier: notify => port.wakingEventsNotifier(db, notify),
    writeEventsStamp: (busPath, through) => port.writeEventsStamp(busPath, through),
  }
}
