import type { DatabaseSync } from 'node:sqlite'
import type { boardBusBindingOf } from '../../../../src/commands/board/bus-binding.js'
import type { goalOf } from '../../../../src/commands/board/goal.js'
import type { BoardDecisions, boardFactViewsOf, BoardMutations, BoardPageBus, LaunchStalls } from '../../../cli/board-page/bus-port.js'
import type * as cardHold from '../../../core/card/card-hold.js'
import type { CardBusEvent, cardReadsOf } from '../../../core/card/card-reads.js'
import type { EventType } from '../../../core/events/events.js'
import type { Fold, StoredEvent } from '../../../core/events/stored-event.js'
import type { BusContract } from '../../../core/ports/bus-contract.js'
import type { openBoardRepository } from '../../../core/repositories/board-repository.js'
import type { BeatWrites } from '../../../core/repositories/session-beat-repository.js'
import type { OpenStore } from '../../../core/repositories/watch-cursor-rows.js'
import type { windowBoardRepositoryOf, WindowCountRepository } from '../../../core/repositories/window-board-repository.js'
import type { WindowPresenceFile } from '../../../core/repositories/window-presence-repository.js'
import type { HeldCardReads, WindowTurnBus, WindowWatchRepository, windowWatchRepositoryOf } from '../../../core/repositories/window-watch-repository.js'
import type { BoardReads as WindowBoardReads } from '../../../window/board.js'
import type { MergedReading, QuestionReading } from '../../../window/handoff-write.js'
import type { TurnWatchBus } from '../../../window/turn-watch.js'
import type { holdsReadBy } from '../../../window/watch-holds.js'
import type { ownerAnswersOfWaits } from '../../../window/watch-owner-answer.js'
import type * as watchStore from '../../../window/watch-store.js'
import type * as watchModule from '../../../window/watch.js'
import type { BoardBeat, BoardTimer, WatchDeps } from '../../../window/watch.js'
import type * as windowPrs from '../../../window/window-prs.js'
import type { OpenOwnerStop, requestActor, WindowRequestBus } from '../../../window/window-requests.js'
import type { windowOf } from '../../../window/window.js'
import type { BeatsBus, lastProcessBeatsOn } from '../bound-supervisor.js'
import type * as boundWindow from '../bound-window.js'
import type { activeWindowShards } from '../rules-on.js'
import type { openWindowQuestion } from '../window-requests-on.js'
import type { Queue } from './names.js'
import type { BusOnFakeStore, StoreDatabase } from './queue.js'
import type { ClosedPrOnTheBus, FileReadsOnFakeStore, StaleReading, StoredCardTask } from './readings.js'
import type { BusEvent, EventRow, EventsQuery, RejectionClass } from './store.js'
import { cardJournalOnFakeStore } from './cards.js'
import { FakeSlices, slicesOnFakeStore } from './contract.js'
import { decisionRequestsOnFakeStore, openOwnerWaitOnFakeStore, shardReadsOnFakeStore } from './decisions.js'
import { BOARD_TIMER_PROCESS, CARD_STOPPED, FAILURES_TO_STOP, FAKE_BOARD_PERIOD_MS, MERGE_DONE, PR_CLOSED, PR_OBSERVED, PROCESS_HEARTBEAT, QUESTION_OWNER, QUEUE_NAMES, RETIRED_FIELD, SESSION_HEARTBEAT, TASK_ENQUEUED, TASK_REQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, WITNESS_RECORDED } from './names.js'
import { busOnFakeStore, TaskQueueFake } from './queue.js'
import { beatsIn, busWriteOn, CARD_RELEASED, cardBodyIn, cardIdsIn, cardJournalIn, copyEventIn, currentLaneIn, FAKE_OWNER_QUESTION_ANSWERED, fakeEventsWhere, identityOfRow, lastPerKeyIn, latestTurnIn, mergeRecordOnFakeStore, ownerWaitClosedOn, POLICY_DENIED, prClosedAfter, processBeatsIn, READ_PROJECTIONS, reopeningIn, reviewInputOf, roundReadsOnFakeStore, staleLineIn, staleReadingIn, taskFoldsOnFakeStore, tasksOf, WINDOW_ACTOR } from './readings.js'
import { BusFakeStore, busWorktreeHomeOf, cardTreeOf, EITHER_JOURNAL, IN_ORDER_MARK, OWNER_WAITS_TABLE, storedOf } from './store.js'
import { readOnlyPortOnFakeStore } from './supervisor.js'

function heldCardReadsIn(store: BusFakeStore): ReturnType<HeldCardReads> {
  return { ...cardJournalIn(store), events: query => store.events(query) as CardBusEvent[], tasksOfCard: (card, filter) => tasksOf(store, { ...filter, card }), tasksOfQueue: queue => tasksOf(store, { queue }) }
}

type BoardReadings = Parameters<typeof boardBusBindingOf<string, string>>[0]
type BoardReads = ReturnType<BoardReadings['busCardReads']>
type PanelQuery = Parameters<BoardReads['busPanelRow']>[0]
type PanelRow = ReturnType<BoardReads['busPanelRow']>

const PR_LIFECYCLE_ENDS: readonly string[] = [MERGE_DONE, CARD_RELEASED] satisfies readonly EventType[]
const FAKE_BOARD_STALE_TICKS = 3

function standingAlarmIn(journal: readonly EventRow[], { alarm, cleared }: PanelQuery): EventRow | undefined {
  const answers = (raised: EventRow, later: EventRow): boolean => {
    if (later.card_id === null || later.card_id !== raised.card_id || later.id <= raised.id)
      return false
    const seenBefore = journal.some(event => event.card_id === raised.card_id && event.id < raised.id && event.head === later.head)
    return PR_LIFECYCLE_ENDS.includes(later.type) || (later.type === PR_CLOSED && later.data?.merged === true) || (later.type === PR_OBSERVED && later.head !== null && !seenBefore)
  }
  return journal.filter(raised => raised.type === alarm
    && !journal.some(event => event.type === cleared && event.data !== null && event.data.alarm === raised.dedupe_key)
    && !journal.some(later => answers(raised, later))).at(-1)
}

function panelRowIn(store: BusFakeStore, query: PanelQuery): PanelRow {
  const journal = store.events({ legacy: EITHER_JOURNAL })
  const newest = journal.at(-1)
  const alarm = standingAlarmIn(journal, query)
  const mark = store.db.prepare('SELECT through_event_id AS through FROM projection_watermarks WHERE projection = ?').get(query.mark) as { through: number } | undefined
  return {
    last: newest === undefined ? null : JSON.stringify({ id: newest.id, ts: newest.ts }),
    half_hour: JSON.stringify(journal.filter(event => event.ts !== null && event.ts >= query.since).map(({ ts, type }) => ({ ts, type }))),
    through: mark?.through ?? null,
    ticks: JSON.stringify(journal.filter(event => event.type === query.pulse).reverse().slice(0, 2).map(({ id, ts, payload }) => ({ id, ts, payload }))),
    recent: JSON.stringify(journal.filter(event => !query.quiet.includes(event.type)).reverse().slice(0, query.recent).map(({ id, ts, type, card_id: card, payload }) => ({ id, ts, type, card, payload }))),
    workers: JSON.stringify(beatsIn(store.db, query.heartbeat).filter(({ data }) => (data[RETIRED_FIELD] ?? null) === null).map(({ process, ts }) => ({ process, ts }))),
    alarm: alarm === undefined ? null : JSON.stringify({ ts: alarm.ts, card: alarm.card_id, payload: alarm.payload }),
  }
}

function boardReadsIn(store: BusFakeStore): BoardReads {
  return {
    ...cardJournalIn(store),
    events: query => store.events(query),
    latest: query => store.events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastPer: (key, query = {}) => lastPerKeyIn(store, key, query),
    lastObjectFieldPerCard: (type, field) => new Map(store.events({ types: [type], withCard: true }).flatMap(({ card_id, data }) => {
      const value = data?.[field]
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? [[card_id!, JSON.stringify(value)] as const] : []
    })),
    lastSlotsPerQueue: (heartbeat) => {
      const oldestFirst = beatsIn(store.db, heartbeat).filter(({ data }) => typeof data.queue === 'string').sort((a, b) => a.ts < b.ts ? -1 : 1)
      return [...new Map(oldestFirst.map(({ data }) => [data.queue as string, { queue: data.queue as string, slots: data.slots }])).values()]
    },
    newestEventsOfEachCard: (perCard) => {
      const grouped = new Map<number, EventRow[]>()
      for (const event of store.events({ withCard: true, legacy: EITHER_JOURNAL }))
        grouped.set(event.card_id!, [...grouped.get(event.card_id!) ?? [], event])
      return [...grouped].sort(([a], [b]) => a - b).flatMap(([card, rows]) => rows.slice(-perCard).map(({ id, ts, type, pr }) => ({ id, ts, type, card, pr })))
    },
    busPanelRow: query => panelRowIn(store, query),
    tasksInStates: states => (store.db.prepare('SELECT * FROM tasks ORDER BY id').all() as unknown as ReturnType<BoardReads['tasksInStates']>).filter(task => states.includes(task.state)),
    stampsAmong: ids => new Map(store.events({ ids, legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts])),
    latestSessionHeartbeat: card => store.events({ types: [SESSION_HEARTBEAT], card, legacy: EITHER_JOURNAL }).at(-1) ?? null,
  }
}

function behindLineIn(store: BusFakeStore, projection: string): string | null {
  const stale = staleReadingIn(store, [projection])
  if (stale === null)
    return null
  const tsOf = (id: number): number => Date.parse(store.events({ ids: [id], legacy: EITHER_JOURNAL })[0]?.ts ?? '')
  const lag = tsOf(stale.latest) - tsOf(stale.through)
  const seconds = Number.isNaN(lag) ? '' : ` and ${Math.max(0, Math.round(lag / 1000))} s`
  return `${projection} shows the last reduced list, behind by ${stale.latest - stale.through} events${seconds}: reduced through event ${stale.through}, behind ${stale.type} ${stale.latest}`
}

type CurrentDecisions = Extract<BoardDecisions, { stale: null }>

export interface FakeBoardParts {
  binding: (readings: BoardReadings) => BoardPageBus['board']
  factViewsOf: typeof boardFactViewsOf
  openBoard: typeof openBoardRepository
  launch: (db: DatabaseSync) => LaunchStalls
  mutations: (db: DatabaseSync) => BoardMutations
  contract: BusContract
  openReadOnly: (file: string) => DatabaseSync
  serviceEvents: ReadonlySet<string>
  currentDecisions: (db: DatabaseSync, reading: (db: DatabaseSync, read: () => CurrentDecisions['rows']) => BoardDecisions) => BoardDecisions
  version: number
}

export function boardPageBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, parts: FakeBoardParts): BoardPageBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { recordBoardBeat } = busOnFakeStore(Database, rejection)
  const slicesOf = slicesOnFakeStore(rejection)
  const storeHoldingEvents = (db: DatabaseSync): BusFakeStore => {
    db.prepare('SELECT id FROM events LIMIT 0').all()
    return storeOf(db)
  }
  const board = parts.binding({
    busCardReads: db => boardReadsIn(storeHoldingEvents(db as DatabaseSync)),
    EITHER_JOURNAL,
    IN_ORDER_MARK,
    eventsWhere: fakeEventsWhere,
    latestOfEachType: (db, types) => types.flatMap(type => storeOf(db as DatabaseSync).events({ types: [type] }).slice(-1)).sort((a, b) => b.id - a.id).map(event => ({ at: event.ts })),
    CARDS: 'cards',
    OWNER_WAITS: OWNER_WAITS_TABLE,
    readLastReduced: (db, projections, read) => ({ rows: read(), behind: projections.map(projection => behindLineIn(storeOf(db as DatabaseSync), projection)).find(line => line !== null) ?? null }),
    behindLine: line => line,
    currentLane: (db, card) => currentLaneIn(storeOf(db as DatabaseSync), card),
  })
  const bus: BoardPageBus = {
    board,
    heldCardReads: db => heldCardReadsIn(storeOf(db)),
    chain: { ...parts.contract, ofPr: (db, pr, query) => storeOf(db).events({ ...query, pr }) },
    rounds: { read: slicesOf } as unknown as BoardPageBus['rounds'],
    slices: (db, where, type, fields, take) => slicesOf(db).where(where).slice(type, fields, take),
    views: db => ({
      ...parts.factViewsOf(board, db),
      version: parts.version,
      withArchivedCards: facts => facts,
      decisions: () => parts.currentDecisions(db, (current, read) => {
        const stale = staleLineIn(storeOf(current), ['decisions'])
        return stale === null ? { stale, rows: read(), at: storeOf(current).events({ types: READ_PROJECTIONS.decisions!.inOrder }).at(-1)?.id ?? 0 } : { stale }
      }),
      launch: parts.launch(db),
      mutations: parts.mutations(db),
    }),
    cursorReads: db => ({
      lastEventId: () => storeOf(db).lastEventId(),
      eventsSince: (since, limit) => storeOf(db).events({ since, limit, legacy: EITHER_JOURNAL }),
      serviceEvents: parts.serviceEvents,
    }),
    openReadOnly: parts.openReadOnly,
    open: busPath => parts.openBoard(bus, busPath),
    openBeats: (busPath) => {
      const beats = new Database(busPath)
      return { record: (ts, building) => recordBoardBeat(beats, ts, building), close: () => beats.close() }
    },
    staleTicks: FAKE_BOARD_STALE_TICKS,
    periodMs: FAKE_BOARD_PERIOD_MS,
    version: parts.version,
  }
  return bus
}

const FAKE_QUEUES_HELD_BY_A_SESSION: readonly Queue[] = ['review']
const WAITING_FOR_THE_LOCK = 'PRAGMA busy_timeout = 30000;'

export interface FakeWindowBoardProduct {
  cardsOf: (db: DatabaseSync) => ReturnType<typeof cardReadsOf>
  repositoryOf: typeof windowBoardRepositoryOf
  goalOf: typeof goalOf
  windowShardsOf: typeof activeWindowShards
  stillSilent: (db: DatabaseSync) => ReturnType<WindowBoardReads['stillSilent']>
}

export function windowBoardReadsOnFakeStore(rejection: RejectionClass, { cardsOf, repositoryOf, goalOf, windowShardsOf, stillSilent }: FakeWindowBoardProduct): (db: DatabaseSync) => WindowBoardReads {
  return (db) => {
    const store = new BusFakeStore(db, rejection)
    const reads = boardReadsIn(store)
    const cards = cardsOf(db) as WindowBoardReads['cards']
    return {
      ...reads,
      ...repositoryOf(db, reads),
      cards,
      slices: new FakeSlices(store) as unknown as WindowBoardReads['slices'],
      goalAt: now => goalOf(db, now, { busReads: () => reads, cardReads: () => cards }),
      windowShardsAt: now => windowShardsOf(db, shardReadsOnFakeStore(rejection), now),
      lastPer: (key, query) => lastPerKeyIn(store, key, query),
      countOf: query => store.events(query).length,
      latestTs: query => store.events(query).map(event => event.ts).filter(ts => ts !== null).sort().at(-1) ?? null,
      lastTsPerActor: () => new Map(store.events({ withCard: false }).filter(event => event.actor !== null).sort((a, b) => a.ts! < b.ts! ? -1 : 1).map(event => [event.actor!, event.ts!])),
      stillSilent: () => stillSilent(db),
      inGrantOrder: (pulls, orders) => QUEUE_NAMES.map(queue => ({ queue, waiting: new TaskQueueFake(store, {}).grantOrder(pulls, queue, orders[queue]) })),
    }
  }
}

export interface WindowSessionBusOnFakeStore extends Omit<WindowTurnBus<string>, 'events' | 'readCurrent'>, Pick<TurnWatchBus, 'busWorktreeHome'>, Pick<BusOnFakeStore, 'openBus' | 'appendEvent' | 'reduce'> {
  readCurrent: <Rows>(db: DatabaseSync, projections: readonly string[], read: () => Rows) => { stale: StaleReading } | { stale: null, rows: Rows, at: number }
  windowActor: string
  EITHER_JOURNAL: typeof EITHER_JOURNAL
  HEARTBEAT_QUEUES: readonly Queue[]
  openStore: OpenStore
  events: (db: DatabaseSync, query?: EventsQuery) => EventRow[]
  slicesOf: (db: DatabaseSync) => FakeSlices
  tasksOfQueue: (db: DatabaseSync, queue: string) => StoredCardTask[]
}

export function windowSessionBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): WindowSessionBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, reduce } = busOnFakeStore(Database, rejection)
  return {
    openBus,
    appendEvent,
    reduce,
    windowActor: WINDOW_ACTOR,
    EITHER_JOURNAL,
    HEARTBEAT_QUEUES: FAKE_QUEUES_HELD_BY_A_SESSION,
    OWNER_WAITS: OWNER_WAITS_TABLE,
    CARDS: 'cards',
    openStore: (file) => {
      const db = new Database(file)
      db.exec(WAITING_FOR_THE_LOCK)
      return db
    },
    busCardReads: cardJournalOnFakeStore(rejection),
    readCurrent: (db, projections, read) => {
      const stale = staleReadingIn(storeOf(db), projections)
      return stale === null ? { stale, rows: read(), at: copyEventIn(storeOf(db), projections) } : { stale }
    },
    events: (db, query) => storeOf(db).events(query),
    slicesOf: slicesOnFakeStore(rejection),
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    busWorktreeHome: busWorktreeHomeOf,
  }
}

export interface FakeHandoffReadingParts {
  exists: (busPath: string) => boolean
  bus: WindowSessionBusOnFakeStore
  requests: WindowRequestBus
  countsOf: (db: DatabaseSync) => WindowCountRepository
  countOf: typeof windowOf
  ask: typeof openWindowQuestion
  errorLine: (error: unknown) => string
}

export interface HandoffReadingsOnFakeStore {
  busMerged: (busPath: string, since: string) => MergedReading
  busOpenQuestion: (busPath: string, session: string, now: Date, question: string) => QuestionReading
}

export function handoffReadingsOnFakeStore({ exists, bus, requests, countsOf, countOf, ask, errorLine }: FakeHandoffReadingParts): HandoffReadingsOnFakeStore {
  const readOn = <Reading>(busPath: string, broken: string, read: (db: DatabaseSync) => Reading): Reading | { kind: 'unread', why: string } => {
    if (!exists(busPath))
      return { kind: 'unread', why: `no bus at ${busPath}` }
    try {
      return busWriteOn(bus.openBus)(busPath)(read)
    }
    catch (error) {
      return { kind: 'unread', why: `bus at ${busPath} ${broken} (${errorLine(error)})` }
    }
  }
  return {
    busMerged: (busPath, since) => readOn<MergedReading>(busPath, 'unreadable', (db) => {
      const merged = bus.events(db, { types: [MERGE_DONE], from: since, withCard: true, legacy: EITHER_JOURNAL }).map(event => event.card_id!)
      const counts = countsOf(db)
      const [merges, updates] = (['merge', 'update'] as const).map(queue => countOf(counts, queue).run.length)
      return { kind: 'read', cards: [...new Set(merged)].sort((a, b) => a - b), merges: merges!, updates: updates! }
    }),
    busOpenQuestion: (busPath, session, now, question) => readOn<QuestionReading>(busPath, 'unwritable', db => ({ kind: 'read', id: ask(requests, db, now.toISOString(), session, question) })),
  }
}

function openOwnerStopIn(db: DatabaseSync, cardId: number | null): OpenOwnerStop | undefined {
  return db.prepare(`
    SELECT stop.id, stop.payload FROM events AS stop
    WHERE stop.legacy = 0 AND stop.card_id = ? AND stop.type = '${CARD_STOPPED}'
      AND json_extract(stop.payload, '$.reason') = '${QUESTION_OWNER}' AND ${FAKE_OWNER_QUESTION_ANSWERED}(stop.id) = 0
    ORDER BY stop.id DESC LIMIT 1
  `).get(cardId) as OpenOwnerStop | undefined
}

function prClosedOn(store: BusFakeStore, ts: string, closed: ClosedPrOnTheBus): BusEvent {
  return prClosedAfter(reopeningIn(store, closed.pr), ts, closed)
}

export interface FakeWindowRequestParts<Contract extends BusContract> {
  contract: Contract & FileReadsOnFakeStore
  cardBusOf: (db: DatabaseSync) => ReturnType<WindowRequestBus['holdsOf']> & ReturnType<WindowRequestBus['cardsOf']>
  launch: WindowRequestBus['launch']
  archivedCardOf?: WindowRequestBus['archivedCardOf']
  baseWitnesses?: WindowRequestBus['baseWitnesses']
  closedPaths?: WindowRequestBus['closedPaths']
}

export function windowRequestBusOnFakeStore<Contract extends BusContract>(rejection: RejectionClass, { contract, cardBusOf, launch, archivedCardOf = () => null, baseWitnesses = () => null, closedPaths = () => [] }: FakeWindowRequestParts<Contract>): WindowRequestBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const queueOf = (db: DatabaseSync): TaskQueueFake => new TaskQueueFake(storeOf(db), {})
  const { storedByKey, unanswered, inTransaction } = decisionRequestsOnFakeStore(rejection)
  return {
    ...contract,
    ...roundReadsOnFakeStore(rejection),
    mergeRecordOf: mergeRecordOnFakeStore(rejection),
    unendedWindowShardRows: shardReadsOnFakeStore(rejection).unendedWindowShardRows,
    unspentShardRows: shardReadsOnFakeStore(rejection).unspentShardRows,
    holdsOf: cardBusOf,
    cardsOf: cardBusOf,
    launch,
    slicesOf: slicesOnFakeStore(rejection) as unknown as WindowRequestBus['slicesOf'],
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    storedByKey,
    unanswered,
    inTransaction,
    cardIdsInEvents: db => cardIdsIn(storeOf(db)),
    archivedCardOf,
    baseWitnesses,
    closedPaths,
    tasksOfCard: (db, card) => tasksOf(storeOf(db), { card }) as (StoredCardTask & NonNullable<ReturnType<WindowRequestBus['taskOf']>>)[],
    taskOf: (db, key) => (tasksOf(storeOf(db), {}).find(task => task.task_key === key) ?? null) as ReturnType<WindowRequestBus['taskOf']>,
    cardBodyShaOfCard: (db, cardId) => cardBodyIn(storeOf(db), cardId),
    openOwnerStopOf: openOwnerStopIn,
    reviewInputOf,
    cardTree: cardTreeOf,
    latestAnswerOf: (db, card) => tasksOf(storeOf(db), { queue: 'answer', card }).sort((a, b) => a.id - b.id).map(({ task_key, queue, card_id, pr, head, state }) => ({ task_key, queue, card_id, pr, head, state })).at(-1) ?? null,
    latestTurnIdOf: (db, cardId) => latestTurnIn(storeOf(db), cardId),
    queues: QUEUE_NAMES,
    failuresToStop: FAILURES_TO_STOP,
    windowActor: WINDOW_ACTOR,
    appendedAndReduced: (db, event) => queueOf(db).appendedAndReduced(event),
    queueTask: (db, ts, task) => queueOf(db).queueTask(ts, task),
    queueTaskWithin: (db, ts, task) => queueOf(db).queueTaskWithin(ts, task),
    withdrawLaunchWithin: (db, ts, task, reason) => queueOf(db).withdrawTaskWithin(ts, identityOfRow({ ...task, queue: 'launch' }), reason),
    ownerWaits: {
      openOwnerWait: openOwnerWaitOnFakeStore(rejection),
      closeOwnerWait: (db, ts, actor, id, answer, request) => ownerWaitClosedOn(storeOf(db), ts, actor, id, answer, request),
    },
    closedPrEvent: (db, ts, closed) => prClosedOn(storeOf(db), ts, closed),
  }
}

export interface SessionBusOnFakeStore extends Pick<BusOnFakeStore, 'appendEvent' | 'reduce'>, Pick<BeatWrites, 'recordBeat'> {
  storedByKey: (db: DatabaseSync, dedupeKey: string) => StoredEvent
  TASK_FOLDS: Record<string, Fold>
}

export function sessionBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, payloads: Readonly<Record<string, readonly string[]>>): SessionBusOnFakeStore {
  const { appendEvent, reduce } = busOnFakeStore(Database, rejection)
  const folds = taskFoldsOnFakeStore(rejection)
  return {
    appendEvent,
    recordBeat: (db, beat) => new BusFakeStore(db, rejection).recordBeat(beat),
    reduce: (db, scope, projections) => {
      const undeclared = projections.folds.flatMap(folds => Object.keys(folds)).find(type => !Object.hasOwn(payloads, type))
      if (undeclared !== undefined)
        throw new Error(`${undeclared} declares no payload in EVENT_PAYLOADS of scripts/core/events/events.ts, so nothing may write or fold it`)
      return reduce(db, scope, projections)
    },
    storedByKey: (db, dedupeKey) => storedOf(new BusFakeStore(db, rejection).byKey(dedupeKey)!),
    TASK_FOLDS: Object.fromEntries([TASK_ENQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, TASK_REQUEUED].map(type => [type, folds[type]!])),
  }
}

const BUS_PULSE: EventType = 'netwatch.tick'
const WINDOW_REQUEST: EventType = 'window.request'
const WINDOW_WOKEN: EventType = 'window.woken'
const FAKE_BY_PR = 'pr'
const FAKE_BY_CARD = 'card_id'

export interface WatchBusOnFakeStore extends WindowSessionBusOnFakeStore, Pick<WindowPresenceFile, 'portAt' | 'eventsSince'>, BeatsBus, BoardTimer {
  busCardReads: HeldCardReads
  BY_PR: typeof FAKE_BY_PR
  lastEventId: (db: DatabaseSync) => number
  latest: (db: DatabaseSync, query: EventsQuery) => EventRow | null
  lastPer: (db: DatabaseSync, key: typeof FAKE_BY_PR | typeof FAKE_BY_CARD | `$.${string}`, query?: EventsQuery) => EventRow[]
  lastBoardBeat: (db: DatabaseSync) => BoardBeat | undefined
  processBeats: (db: DatabaseSync, prefix?: string) => { process: string, ts: string }[]
}

export function watchBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, exists: (file: string) => boolean): WatchBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    ...windowSessionBusOnFakeStore(Database, rejection),
    busCardReads: db => heldCardReadsIn(storeOf(db)),
    BY_PR: FAKE_BY_PR,
    BY_CARD: FAKE_BY_CARD,
    BOARD_STALE_TICKS: FAKE_BOARD_STALE_TICKS,
    BOARD_TIMER_PERIOD_MS: FAKE_BOARD_PERIOD_MS,
    lastEventId: db => storeOf(db).lastEventId(),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastPer: (db, key, query = {}) => lastPerKeyIn(storeOf(db), key, query),
    processBeats: processBeatsIn,
    lastBoardBeat: db => beatsIn(db, PROCESS_HEARTBEAT).filter(beat => beat.process === BOARD_TIMER_PROCESS).map(({ ts, data }) => ({ ts, building: data.building === true }))[0],
    portAt: readOnlyPortOnFakeStore(exists, file => new Database(file)),
    eventsSince: (db, ts) => {
      const since = storeOf(db).events({ from: ts, legacy: EITHER_JOURNAL })
      return { events: since.length, cards: new Set(since.flatMap(event => event.card_id ?? [])).size }
    },
  }
}

export interface FakeWatchParts {
  watch: typeof watchModule
  store: typeof watchStore
  holds: Pick<typeof cardHold, 'cardHoldOn' | 'holdLayersOn'>
  holdsReadBy: typeof holdsReadBy
  repositoryOf: typeof windowWatchRepositoryOf
  prs: Pick<typeof windowPrs, 'startedByTheWindow' | 'windowOpenPrs'>
  heartbeat: Pick<typeof boundWindow, 'windowBeat' | 'windowOf'>
  lastProcessBeatsOn: typeof lastProcessBeatsOn
  ownerAnswersOfWaits: typeof ownerAnswersOfWaits
  requestActor: typeof requestActor
  quiet: () => boolean
  env: NodeJS.ProcessEnv
}

type WatchedEvent = ReturnType<WatchDeps['busEventsAfter']>[number]

const untimedEvent = (row: EventRow): WatchedEvent => ({ id: row.id, type: row.type, cardId: row.card_id, pr: row.pr, head: row.head, payload: row.payload })
const watchedEvent = (row: EventRow): WatchedEvent => ({ ...untimedEvent(row), ts: row.ts })

export function watchDepsOnFakeStore(bus: WatchBusOnFakeStore, parts: FakeWatchParts): (handoff: string, busPath: string, client: Parameters<typeof requestActor>[1]) => WatchDeps {
  const { watch, store, holds, holdsReadBy: holdsOf, prs } = parts
  const watchOf = (db: DatabaseSync): WindowWatchRepository => parts.repositoryOf(db, bus)
  const stalledCards = (db: DatabaseSync, now: number): ReturnType<WatchDeps['stalls']> => {
    const reads = watchOf(db)
    const rows = reads.lastActivityOfCardsIn(watch.IN_FLIGHT_CARDS)
    const heldWithItsPullRequestClosed = (card: number): boolean => {
      const states = reads.pullRequestStatesOf(card)
      return holds.cardHoldOn(holdsOf(reads), card) !== null && states.includes(watch.CLOSED_PR) && !states.includes(watch.OPEN_PR)
    }
    const pulse = bus.latest(db, { types: [BUS_PULSE], legacy: EITHER_JOURNAL })
    return watch.stalledOf(rows.map(row => ({ cardId: row.card_id!, lastEventId: row.id, lastType: row.type, lastTs: row.ts })), pulse?.ts, now).filter(card => !heldWithItsPullRequestClosed(card.cardId))
  }
  return (handoff, busPath, client) => {
    const read = <T>(reading: (db: DatabaseSync) => T): T => busWriteOn(bus.openBus)(busPath)(reading)
    const actor = parts.requestActor(bus, client, parts.env)
    const stallsFile = `${handoff}/${watch.WOKEN_STALLS}`
    const signalsFile = `${handoff}/${watch.WOKEN_SIGNALS}`
    const ofTypes = (types: readonly string[], range: EventsQuery): WatchedEvent[] => read(db => bus.events(db, { ...range, types, legacy: EITHER_JOURNAL }).map(watchedEvent))
    const lastPerPr = (type: EventType, id: number): WatchedEvent[] => read(db => bus.lastPer(db, bus.BY_PR, { types: [type], before: id + 1, legacy: EITHER_JOURNAL }).map(untimedEvent))
    const openPrs = (): ReturnType<typeof prs.windowOpenPrs> => read(db => prs.windowOpenPrs(watchOf(db)))
    let beats: { at: number, worker: string | undefined, board: BoardBeat | undefined } | undefined
    return {
      bus: busPath,
      heldQueues: bus.HEARTBEAT_QUEUES,
      openStore: bus.openStore,
      lastBusId: () => read(bus.lastEventId),
      busEventsAfter: id => parts.ownerAnswersOfWaits(ofTypes([...watch.WAKING_BUS_EVENTS, ...watch.RELEASE_LOOP_TYPES], { since: id }), (types, since) => ofTypes(types, { since }), watch.OWNER_ANSWER_TYPES),
      observedUpTo: id => lastPerPr(PR_OBSERVED, id),
      witnessedUpTo: id => lastPerPr(WITNESS_RECORDED, id),
      deniedUpTo: id => ofTypes([POLICY_DENIED], { before: id + 1 }),
      releasedUpTo: id => ofTypes(watch.RELEASE_LOOP_TYPES, { before: id + 1 }),
      windowPrs: () => new Set(openPrs().map(open => open.pr)),
      ownRequest: request => read(db => bus.events(db, { ids: [request], types: [WINDOW_REQUEST], legacy: EITHER_JOURNAL }).some(row => row.actor === actor)),
      observedHeads: (pr, before) => {
        const lastAt = new Map(ofTypes([PR_OBSERVED], { pr, before }).flatMap(event => event.head === null ? [] : [[event.head, event.id] as const]))
        return [...lastAt].sort((a, b) => a[1] - b[1]).map(([head]) => head)
      },
      stalls: () => read(db => stalledCards(db, Date.now())),
      stuck: () => watch.stuckOf(openPrs()),
      wokenStalls: () => store.readWokenStalls(stallsFile),
      rememberStalls: stalls => store.rememberStalls(stallsFile, stalls),
      signals: (now) => {
        if (beats === undefined || Math.abs(now - beats.at) >= watch.DOWNS_READ_MS)
          beats = { at: now, ...read(db => ({ worker: watch.lastWorkerBeat(parts.lastProcessBeatsOn(bus, db)), board: bus.lastBoardBeat(db) })) }
        return [...watch.downsOf(beats.worker, now), ...watch.boardStaleOf(bus, beats.board, beats.at)]
      },
      wokenSignals: () => store.readWokenSignals(signalsFile),
      rememberSignals: signals => store.rememberSignals(signalsFile, signals),
      quiet: parts.quiet,
      windowHolds: card => read(db => prs.startedByTheWindow(watchOf(db).startOf(card)) || holds.holdLayersOn(holdsOf(watchOf(db)), card).takeover !== null),
      woken: (wake) => {
        const ts = new Date().toISOString()
        read(db => bus.appendEvent(db, { ts, type: WINDOW_WOKEN, actor, cardId: wake.card ?? null, pr: null, head: null, dedupeKey: watch.wakeKey(actor, wake, ts), payload: { through: wake.through, lines: wake.lines, quiet: wake.quiet }, legacy: false }))
      },
      emit: watch.emitLine,
      beforeCommit: async () => {},
      beat: parts.heartbeat.windowBeat(bus, busPath, parts.heartbeat.windowOf(client, parts.env), parts.env, Date.now),
    }
  }
}
