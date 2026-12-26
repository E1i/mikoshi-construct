import type { DatabaseSync } from 'node:sqlite'
import type { BusContract } from '../../../core/bus-contract.js'
import type { CardBusEvent, CardBusOps, CardBusPr, CardBusTaskFilter, CardEventReads } from '../../../core/card-reads.js'
import type { IntakePort, IntakeRepository, intakeRepositoryOf } from '../../../core/repositories/intake-repository.js'
import type { RecutPort } from '../../../core/repositories/pull-request-repository.js'
import type { ReviewSliceBus } from '../../../core/repositories/review-repository.js'
import type { SessionBeatBus } from '../../../core/repositories/session-beat-repository.js'
import type { TaskStartPort } from '../../../core/repositories/task-start-repository.js'
import type * as busIntake from '../../../intake/bus-intake.js'
import type { TaskStartFlags } from '../../../ladder/brief-finish.js'
import type { LaunchReads } from '../../../nodes/launch/launch-executor.js'
import type { Queue } from './names.js'
import type { StoreDatabase } from './queue.js'
import type { FileReadsOnFakeStore, StoredCardTask } from './readings.js'
import type { EventsQuery, RejectionClass } from './store.js'
import { slicesOnFakeStore } from './contract.js'
import { decisionRequestsOnFakeStore, openBusWaitOnFakeStore, openOwnerWaitOnFakeStore } from './decisions.js'
import { generationOf } from './keys.js'
import { LANE_ASSIGNED, LEASED, PROCESS_HEARTBEAT, SESSION_HEARTBEAT } from './names.js'
import { busOnFakeStore, TaskQueueFake } from './queue.js'
import { cardBodyAdmissionIn, cardBodyIn, cardIdsIn, cardJournalIn, closedKeyOf, currentLaneIn, FAKE_OWNER_QUESTION_ANSWERED, lastPerCardIn, lastPerKeyIn, reopeningIn, staleLineIn, taskFoldsOnFakeStore, tasksOf } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL, HEARTBEATS, OWNER_WAITS_TABLE, storedOf } from './store.js'

export function cardJournalOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => CardEventReads {
  return db => cardJournalIn(new BusFakeStore(db, rejection))
}

export interface FakeCardOpsParts extends Pick<CardBusOps, 'mergedCards' | 'pathsOutsideTheBody' | 'decidedOnTheCardAfter'> {
  blocksFunction: string
  prOf: (pr: number) => CardBusPr | null
}

export function cardOpsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, { blocksFunction, ...product }: FakeCardOpsParts): CardBusOps {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  return {
    ...product,
    events: query => store.events(query) as ReturnType<CardBusOps['events']>,
    lastPer: (_card, query) => lastPerCardIn(store, query) as ReturnType<CardBusOps['lastPer']>,
    allTasks: () => tasksOf(store, {}),
    tasksOfCard: (card, filter) => tasksOf(store, { ...filter, card }),
    tasksOfQueue: queue => tasksOf(store, { queue }),
    append: event => store.append(event),
    appendTask: event => tasks.appendedAndReduced(event),
    generationOfKey: (key, { queue, cardId, pr, head }) => generationOf({ task_key: key, queue: queue as Queue, card_id: cardId, pr: pr ?? null, head: head ?? null }).generation,
    waitClosedBefore: (id, eventId) => db.prepare(`SELECT 1 FROM ${OWNER_WAITS_TABLE} WHERE id = ? AND state = 'closed' AND event_id < ?`).get(id, eventId) !== undefined,
    blocksOfCardLine: (line) => {
      const { blocks } = db.prepare(`SELECT ${blocksFunction}(?) AS blocks`).get(line) as { blocks: string | null }
      return blocks === null ? null : JSON.parse(blocks) as unknown[]
    },
    staleLineOf: projections => staleLineIn(store, projections),
  }
}

class FakeCursorFold<S> {
  private readonly held = new WeakMap<DatabaseSync, { through: number, state: S }>()
  constructor(private readonly parts: { start: () => S, advance: (db: DatabaseSync, state: S, after: number, through: number) => void }) {}
  cursorOf(db: DatabaseSync): number { return this.held.get(db)?.through ?? 0 }
  of(db: DatabaseSync): S {
    const through = Number((db.prepare('SELECT max(id) AS n FROM events').get() as { n: number | null }).n ?? 0)
    const was = this.held.get(db)
    const kept = was !== undefined && was.through <= through ? was : { through: 0, state: this.parts.start() }
    if (kept.through < through)
      this.parts.advance(db, kept.state, kept.through, through)
    this.held.set(db, { through, state: kept.state })
    return kept.state
  }
}

function asExtractedJson(value: unknown): unknown {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : value ?? null
}

export function launchReadsOnFakeStore(rejection: RejectionClass, contract: BusContract, writtenBeforeHistoryEnds: (payload: Record<string, unknown>) => boolean): LaunchReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const ofCard = (db: DatabaseSync, card: number, filter?: CardBusTaskFilter): StoredCardTask[] => tasksOf(storeOf(db), { ...filter, card })
  const ofQueue = (db: DatabaseSync, queue: string): StoredCardTask[] => tasksOf(storeOf(db), { queue })
  return {
    ...contract,
    BY_CARD: 'card_id',
    EITHER_JOURNAL,
    CursorFold: FakeCursorFold,
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastPer: (db, _card, query) => lastPerCardIn(storeOf(db), query),
    slicesOf: slicesOnFakeStore(rejection) as unknown as LaunchReads['slicesOf'],
    cardReads: db => ({ ...cardJournalIn(storeOf(db)), events: query => storeOf(db).events(query) as CardBusEvent[], tasksOfCard: (card, filter) => ofCard(db, card, filter), tasksOfQueue: queue => ofQueue(db, queue) }),
    tasksOfCard: ofCard,
    tasksOfQueue: ofQueue,
    allTasks: db => tasksOf(storeOf(db), {}),
    currentLane: (db, card) => currentLaneIn(storeOf(db), card),
    latestAssignment: (db, card) => {
      const assigned = storeOf(db).events({ types: [LANE_ASSIGNED], card }).at(-1)
      return assigned === undefined ? undefined : { id: assigned.id, lane: assigned.data?.lane ?? null, reason: assigned.data?.reason ?? null, after: asExtractedJson(assigned.data?.after) } as ReturnType<LaunchReads['latestAssignment']>
    },
    archivedInState: () => [],
    legacyHistory: db => storeOf(db).events({ legacy: true }).flatMap(({ data }) => data !== null && writtenBeforeHistoryEnds(data) ? [data] : []),
  }
}

export function heartbeatBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): SessionBeatBus {
  const { openBus, appendEvent } = busOnFakeStore(Database, rejection)
  const { inTransaction } = decisionRequestsOnFakeStore(rejection)
  return {
    BY_CARD: 'card_id',
    lastPer: (db, key, query = {}) => lastPerKeyIn(new BusFakeStore(db, rejection), key, query as EventsQuery) as ReturnType<SessionBeatBus['lastPer']>,
    processBeats: db => db.prepare(`SELECT process, ts, json_extract(payload, '$.completed_pass') AS completed_pass FROM ${HEARTBEATS} WHERE type = ? ORDER BY process`).all(PROCESS_HEARTBEAT) as { process: string, ts: string, completed_pass: string | null }[],
    openBus,
    appendEvent,
    inTransaction,
    recordBeat: (db, beat) => new BusFakeStore(db, rejection).recordBeat(beat),
    storedByKey: (db, dedupeKey) => storedOf(new BusFakeStore(db, rejection).byKey(dedupeKey)!),
    busCardReads: cardJournalOnFakeStore(rejection),
    events: (db, query) => new BusFakeStore(db, rejection).events(query) as ReturnType<SessionBeatBus['events']>,
    LEASE_FOLDS: { [SESSION_HEARTBEAT]: taskFoldsOnFakeStore(rejection)[SESSION_HEARTBEAT]! },
  }
}

export interface FakeIntakeParts {
  intake: Pick<typeof busIntake, 'busCardAdmissions' | 'busCardEvents' | 'busCardHistory' | 'busHeldCards'>
  contract: BusContract & { intakeRepositoryOf: typeof intakeRepositoryOf }
  cardsOf: IntakePort['cardsOf']
}

type OnTheConnection<Call> = Call extends (intake: never, ...args: infer Args) => infer Answer ? (db: DatabaseSync, ...args: Args) => Answer : never

export interface IntakeOnFakeStore {
  bus: IntakePort
  repositoryOf: (db: DatabaseSync) => IntakeRepository
  busCardAdmissions: OnTheConnection<typeof busIntake.busCardAdmissions>
  busCardEvents: OnTheConnection<typeof busIntake.busCardEvents>
  busCardHistory: OnTheConnection<typeof busIntake.busCardHistory>
  cardStatesOfTheBus: OnTheConnection<typeof busIntake.busHeldCards>
}

export function intakeOnFakeStore(rejection: RejectionClass, { intake, contract, cardsOf }: FakeIntakeParts): IntakeOnFakeStore {
  const bus: IntakePort = {
    ...contract,
    inTransaction: decisionRequestsOnFakeStore(rejection).inTransaction,
    slicesOf: slicesOnFakeStore(rejection) as unknown as IntakePort['slicesOf'],
    cardsOf,
    cardIdsInEvents: db => cardIdsIn(new BusFakeStore(db, rejection)),
    ownerWaits: { openOwnerWait: openOwnerWaitOnFakeStore(rejection), ownerAnswerLift: { on: ['owner-answer'] } },
  }
  const repositoryOf = (db: DatabaseSync): IntakeRepository => contract.intakeRepositoryOf(db, bus)
  return {
    bus,
    repositoryOf,
    busCardAdmissions: db => intake.busCardAdmissions(repositoryOf(db)),
    busCardEvents: (db, ...admitting) => intake.busCardEvents(repositoryOf(db), ...admitting),
    busCardHistory: db => intake.busCardHistory(repositoryOf(db)),
    cardStatesOfTheBus: db => intake.busHeldCards(repositoryOf(db)),
  }
}

export interface IntakePortsOnFakeStore<Decisions, Waits> {
  cardEvents: ReturnType<typeof busIntake.busCardEvents>
  cardStates: () => ReturnType<typeof busIntake.busHeldCards>
  cardHistory: () => ReturnType<typeof busIntake.busCardHistory>
  cardAdmissions: ReturnType<typeof busIntake.busCardAdmissions>
  decisions: Decisions
  cardWaits: Waits
}

export type BusIntakePortsOnFakeStore<Decisions, Waits> = (...asked: Parameters<IntakeOnFakeStore['busCardEvents']>) => IntakePortsOnFakeStore<Decisions, Waits>

export function intakePortsOnFakeStore<Decisions, Waits>(intake: IntakeOnFakeStore, product: { decisionsOf: (db: DatabaseSync) => Decisions, waitsOf: (db: DatabaseSync) => Waits }): BusIntakePortsOnFakeStore<Decisions, Waits> {
  return (db, ...admitting) => ({
    cardEvents: intake.busCardEvents(db, ...admitting),
    cardStates: () => intake.cardStatesOfTheBus(db),
    cardHistory: () => intake.busCardHistory(db),
    cardAdmissions: intake.busCardAdmissions(db),
    decisions: product.decisionsOf(db),
    cardWaits: product.waitsOf(db),
  })
}

const FAKE_RELEASE_FLAG = '--release'

export interface FakeIntakeRun<Ports> {
  ports: (...asked: Parameters<IntakeOnFakeStore['busCardEvents']>) => Ports
  isOpen: (db: DatabaseSync, release: string) => boolean
  run: (ports: Ports, rawArgs: string[]) => Promise<void>
  refused: (line: string) => void
}

export function runBusIntakeOnFakeStore<Ports>({ ports, isOpen, run, refused }: FakeIntakeRun<Ports>): (db: DatabaseSync, argv: readonly string[], session?: string, declarationsRoot?: string) => Promise<void> {
  return async (db, argv, session, declarationsRoot) => {
    const at = argv.indexOf(FAKE_RELEASE_FLAG)
    const release = at === -1 ? undefined : argv[at + 1] ?? ''
    if (release !== undefined && !isOpen(db, release)) {
      refused(`Refused: ${FAKE_RELEASE_FLAG} ${release} names no open release in the bus. Nothing was admitted.`)
      return
    }
    await run(ports(db, session, release, declarationsRoot), ['intake', ...argv.filter((_word, index) => at === -1 || (index !== at && index !== at + 1))])
  }
}

export interface FakeComposition {
  cardFunctions: (db: DatabaseSync) => void
  questionAnswered: (db: DatabaseSync, stop: number) => boolean
}

export function composeBusOnFakeStore({ cardFunctions, questionAnswered }: FakeComposition): (db: DatabaseSync) => DatabaseSync {
  return (db) => {
    cardFunctions(db)
    db.function(FAKE_OWNER_QUESTION_ANSWERED, stop => stop === null ? 0 : Number(questionAnswered(db, Number(stop))))
    return db
  }
}

type RecutBusOnFakeStore = RecutPort & BusContract & Pick<IntakePort, 'inTransaction' | 'slicesOf'> & ReviewSliceBus & { cardBodyShaOfCard: (db: DatabaseSync, card: number) => string | null }

export function recutBusOnFakeStore(rejection: RejectionClass, contract: BusContract, cardsOf: RecutPort['cardsOf']): RecutBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    ...contract,
    EITHER_JOURNAL,
    cardsOf,
    closedKey: closedKeyOf,
    events: (db: DatabaseSync, query?: EventsQuery) => storeOf(db).events(query),
    inTransaction: (db, work) => storeOf(db).within(work),
    latestPrInTheBus: db => Math.max(0, ...storeOf(db).events({ withPr: true, legacy: EITHER_JOURNAL }).map(event => event.pr!)),
    leasedOn: (db, queue, pr) => tasksOf(storeOf(db), { queue, state: LEASED }).some(task => task.pr === pr),
    openOwnerWait: openBusWaitOnFakeStore(rejection),
    reopeningOf: db => pr => reopeningIn(storeOf(db), pr),
    slicesOf: slicesOnFakeStore(rejection) as unknown as RecutBusOnFakeStore['slicesOf'],
    cardBodyShaOfCard: (db, card) => cardBodyIn(storeOf(db), card),
  }
}

export const TASK_START_FLAGS: TaskStartFlags = { card: '--card', adopt: '--adopt', withoutIntake: '--without-intake' }

export interface FakeTaskStartParts<Contract extends BusContract> {
  contract: Contract & FileReadsOnFakeStore
  writtenBeforeHistoryEnds: (payload: Record<string, unknown>) => boolean
  archivedInState?: LaunchReads['archivedInState']
}

export type TaskStartContractOnFakeStore<Contract extends BusContract> = Contract & FileReadsOnFakeStore & TaskStartPort

export function taskStartContractOnFakeStore<Contract extends BusContract>(rejection: RejectionClass, { contract, writtenBeforeHistoryEnds, archivedInState = () => [] }: FakeTaskStartParts<Contract>): TaskStartContractOnFakeStore<Contract> {
  return {
    ...contract,
    inTransaction: decisionRequestsOnFakeStore(rejection).inTransaction,
    archivedInState,
    legacyHistory: launchReadsOnFakeStore(rejection, contract, writtenBeforeHistoryEnds).legacyHistory,
    cardBodyAdmissionOf: (db: DatabaseSync, card: number) => cardBodyAdmissionIn(new BusFakeStore(db, rejection), card),
    leased: LEASED,
  }
}
