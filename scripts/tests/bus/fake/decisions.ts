import type { DatabaseSync } from 'node:sqlite'
import type { EventType } from '../../../core/events/events.js'
import type { StoredEvent } from '../../../core/events/stored-event.js'
import type { DecisionPort } from '../../../core/repositories/decision-repository.js'
import type { ShardPort } from '../../../core/repositories/rule-repository.js'
import type { sayToOwnerChannel } from '../../../owner/channel.js'
import type { roundLimitHeadRefusal } from '../../../policy/decisions/add.js'
import type * as decisionWriter from '../../../policy/decisions/writer.js'
import type { runShard, ShardDeps, ShardRequest } from '../../../policy/shard.js'
import type { observedHeadsOnTheBus } from '../rules-on.js'
import type { StoreDatabase } from './queue.js'
import type { SeededWaitAsk } from './readings.js'
import type { BusEvent, EventRow, EventsQuery, RejectionClass } from './store.js'
import { busOnFakeStore } from './queue.js'
import { cardStatesIn, DECISION_RECORDED, NETWATCH_ACTOR, newOwnerWaitOn, OWNER_ACTOR, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, ownerWaitOpenedOn, roundReadsOnFakeStore, WINDOW_ACTOR, wordedOnFake } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL, OWNER_WAITS_TABLE, REJECTED } from './store.js'

export interface DecisionRequestBus {
  windowActor: string
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  storedByKey: (db: DatabaseSync, dedupeKey: string) => StoredEvent | undefined
  unanswered: (db: DatabaseSync, type: string, answer: { prefix: string, suffix: string }) => EventRow[]
  events: (db: DatabaseSync, query?: EventsQuery) => EventRow[]
  cardsOf: (db: DatabaseSync) => { cardsWithAState: () => Map<number, string> }
}

export function decisionRequestsOnFakeStore(rejection: RejectionClass): DecisionRequestBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    windowActor: WINDOW_ACTOR,
    appendEvent: (db, event) => storeOf(db).append(event),
    inTransaction: (db, work) => storeOf(db).within(work),
    storedByKey: (db, dedupeKey) => storeOf(db).byKey(dedupeKey) ?? undefined,
    unanswered: (db, type, { prefix, suffix }) => {
      const store = storeOf(db)
      return store.events({ types: [type] }).filter(asked => store.byKey(`${prefix}${asked.id}${suffix}`) === null)
    },
    events: (db, query) => storeOf(db).events(query),
    cardsOf: db => ({ cardsWithAState: () => cardStatesIn(db) }),
  }
}

const DECISIONS_PROJECTED: EventType = 'decisions.projected'
const DECISION_EXPIRED: EventType = 'decision.expired'
const DECISIONS_IMPORTED: EventType = 'decisions.imported'
const ENDED_CARD_STATES: readonly (string | null)[] = ['merged', 'closed', 'dropped']

export function decisionEventReadsOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): DecisionPort {
  const { reduce } = busOnFakeStore(Database, rejection)
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    actorOf: (db, eventId) => storeOf(db).events({ ids: [eventId], legacy: EITHER_JOURNAL })[0]?.actor ?? null,
    projectedBefore: (db, eventId) => storeOf(db).events({ types: [DECISIONS_PROJECTED], legacy: EITHER_JOURNAL, before: eventId }).length > 0,
    expiredDecisionIds: (db, before) => storeOf(db).events({ types: [DECISION_EXPIRED], legacy: EITHER_JOURNAL, before }).map(event => event.data?.decision_id),
    importedDecisionIds: db => storeOf(db).events({ types: [DECISIONS_IMPORTED], legacy: EITHER_JOURNAL }).flatMap(({ data }) => Array.isArray(data?.decisions) ? (data.decisions as { decision_id: unknown }[]).map(entry => entry.decision_id) : []),
    recordedByTheOwner: (db, query = {}) => storeOf(db).events({ ...query, types: [DECISION_RECORDED] }).filter(event => event.actor === OWNER_ACTOR),
    plansInState: (db, state) => (db.prepare('SELECT plan_id FROM plans WHERE state = ? ORDER BY plan_id').all(state) as { plan_id: string }[]).map(row => row.plan_id),
    tsOf: (db, eventIds) => new Map(storeOf(db).events({ ids: eventIds, legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts])),
    cardEnded: state => ENDED_CARD_STATES.includes(state),
    waitIdsAmong: (db, ids) => (db.prepare(`SELECT id FROM ${OWNER_WAITS_TABLE} ORDER BY id`).all() as { id: string }[]).map(row => row.id).filter(id => ids.includes(id)),
    appendEvent: (db, event) => storeOf(db).append(event),
    netwatch: NETWATCH_ACTOR,
    cardStates: db => new Map((db.prepare('SELECT card_id, state FROM cards ORDER BY card_id').all() as { card_id: number, state: string | null }[]).map(row => [row.card_id, row.state] as const)),
    reducePending: (db, projections) => void reduce(db, 'pending', projections),
  }
}

const SHARD_ISSUED: EventType = 'shard.issued'
const SHARD_USED: EventType = 'shard.used'
const ENDS_OF_A_SHARD: readonly EventType[] = ['shard.revoked', 'shard.expired']

export function openBusWaitOnFakeStore(rejection: RejectionClass): (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: SeededWaitAsk) => string {
  return (db, closedWaits, ts, actor, ask) => ownerWaitOpenedOn(new BusFakeStore(db, rejection), closedWaits, ts, actor, ask)
}

export type OwnerWaitOpenerOnFakeStore = (db: DatabaseSync, ts: string, actor: string, ask: SeededWaitAsk, closedWaits?: readonly string[] | null) => string

export function openOwnerWaitOnFakeStore(rejection: RejectionClass): OwnerWaitOpenerOnFakeStore {
  return (db, ts, actor, asked, closedWaits = null) => {
    const ask = wordedOnFake(asked)
    const store = new BusFakeStore(db, rejection)
    const isClosed = (id: string): boolean => (closedWaits ?? []).includes(id) || store.events({ types: [OWNER_WAIT_CLOSED], legacy: EITHER_JOURNAL }).some(closed => closed.data?.id === id) || store.byKey(`${REJECTED}:${OWNER_WAIT_OPENED}:${id}`) !== null
    const sameReason = ask.card === undefined || closedWaits === null ? [] : store.events({ types: [OWNER_WAIT_OPENED], card: ask.card }).filter(({ data }) => data?.need === ask.need && (data.command ?? null) === (ask.command ?? null) && data.text === ask.text)
    return sameReason.map(({ data }) => String(data?.id)).find(id => !isClosed(id)) ?? newOwnerWaitOn(store, ts, actor, ask)
  }
}

export function shardReadsOnFakeStore(rejection: RejectionClass): ShardPort {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const idsOf = (store: BusFakeStore, types: readonly string[]): Set<unknown> => new Set(store.events({ types, legacy: EITHER_JOURNAL }).map(event => event.data?.id))
  const issuedIn = (store: BusFakeStore): EventRow[] => store.events({ types: [SHARD_ISSUED], legacy: EITHER_JOURNAL })
  return {
    unendedWindowShardRows: (db) => {
      const ended = idsOf(storeOf(db), ENDS_OF_A_SHARD)
      return issuedIn(storeOf(db)).filter(({ data }) => (data?.window === true || data?.window === 1) && !ended.has(data.id)).reverse().map(({ data }) => ({ id: data?.id, by: data?.by, scope: data?.scope, until: data?.until }))
    },
    unspentShardRows: (db, cardId, pr) => {
      const used = idsOf(storeOf(db), [SHARD_USED])
      return issuedIn(storeOf(db)).filter(row => (row.card_id === cardId || (pr !== null && row.pr === pr)) && !used.has(row.data?.id)).map(({ data }) => ({ id: data?.id, under: data?.under ?? null }))
    },
    shardUsedByRun: (db, run) => storeOf(db).events({ types: [SHARD_USED], legacy: EITHER_JOURNAL }).some(({ data }) => data?.run === run),
  }
}

const SHARD_VALUE_FLAGS = { '--by': 'by', '--card': 'card', '--pr': 'pr', '--under': 'under', '--hours': 'hours', '--scope': 'scope' } as const

export function runShardCliOnFakeStore(run: typeof runShard): (argv: readonly string[], deps: ShardDeps) => number {
  return (argv, deps) => {
    const request: ShardRequest = { by: undefined, card: undefined, pr: undefined, under: undefined, hours: undefined, scope: undefined, window: false, stop: false, positional: [], valueMissing: false }
    const valueAt = new Map(Object.entries(SHARD_VALUE_FLAGS).flatMap(([flag, field]) => argv.includes(flag) ? [[argv.indexOf(flag), field] as const] : []))
    argv.forEach((word, at) => {
      const field = valueAt.get(at)
      if (field !== undefined) {
        request[field] = argv[at + 1]
        request.valueMissing ||= argv[at + 1] === undefined || argv[at + 1]!.startsWith('-')
      }
      else if (word === '--window' || word === '--stop') {
        request[word === '--window' ? 'window' : 'stop'] ||= !valueAt.has(at - 1)
      }
      else if (!valueAt.has(at - 1)) {
        request.positional = [...request.positional, word]
      }
    })
    return run(request, deps)
  }
}

export type FakeRequestRun = (argv: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void) => number

export interface FakeDecisionDoor {
  writer: Pick<typeof decisionWriter, 'parseArgs' | 'sourceRefusal' | 'endlessRefusal'>
  headRefusal: typeof roundLimitHeadRefusal
  headsOf: typeof observedHeadsOnTheBus
  say: typeof sayToOwnerChannel
}

export interface DecisionDoorOnFakeStore {
  requestDecision: (args: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void, run: FakeRequestRun) => number
  requestFromOwnerShell: (args: string[], channel: string, db: DatabaseSync, now: Date, out: (line: string) => void, err: (line: string) => void, run: FakeRequestRun) => number
}

const DECISIONS_PREFIX = '[decisions] '
const OWNER_WORD_SOURCE = '[owner]'
const FLAG_ONLY_THE_BUS_PASSES = '--file'
const OWNER_SHELL_FORM = `${DECISIONS_PREFIX}usage: pnpm decisions:add [--supersedes D-M]... [--card #N]... [--creates <path>]... [--release <plan id>] [--until <YYYY-MM-DDTHH:MMZ>] [--standing] "[owner] <decision>"`

export function decisionDoorOnFakeStore(rejection: RejectionClass, { writer, headRefusal, headsOf, say }: FakeDecisionDoor): DecisionDoorOnFakeStore {
  const rounds = roundReadsOnFakeStore(rejection)
  const refusedHead = (words: readonly string[], db: DatabaseSync): string | null => words.filter(word => !word.startsWith('--')).map(word => headRefusal(word.trim(), pr => headsOf(db, rounds, pr))).find(line => line !== null) ?? null
  const isCreated = (args: readonly string[], at: number): boolean => args[at] === '--creates' && args[at + 1] !== undefined && !args[at + 1]!.startsWith('--')
  const withoutCreates = (args: readonly string[]): string[] => args.filter((_word, at) => !isCreated(args, at) && !isCreated(args, at - 1))
  const ownerWords = (args: readonly string[]): ReturnType<typeof writer.parseArgs> => {
    const rest = withoutCreates(args)
    return rest.includes(FLAG_ONLY_THE_BUS_PASSES) ? null : writer.parseArgs(rest)
  }
  const requestDecision: DecisionDoorOnFakeStore['requestDecision'] = (args, db, now, session, out, run) => {
    const rest = withoutCreates(args)
    const created = args.filter((_word, at) => isCreated(args, at - 1))
    const refusal = refusedHead(rest, db)
    if (refusal !== null) {
      out(refusal)
      return 1
    }
    const cards = rest.flatMap((word, at) => word === '--card' ? /^#?([1-9]\d*)$/.exec(rest[at + 1] ?? '')?.[1] ?? [] : [])
    if (created.length > 0 && cards.length === 0) {
      out(`${DECISIONS_PREFIX}--creates names a file a card's decision requires and needs --card; nothing requested`)
      return 2
    }
    const widened = created.length === 0 || cards.every(card => run(['amend', '--card', card, '--touches', created.map(file => `+${file}`).join(','), '--auto-confirm'], db, now, session, out) === 0)
    if (!widened)
      return 1
    const said: string[] = []
    const code = run(['decisions:add', ...rest], db, now, session, line => said.push(line))
    said.forEach(line => out(line))
    if (code === 0)
      out(`${DECISIONS_PREFIX}not written yet: ${/window\.request \d+/.exec(said[0] ?? '')?.[0] ?? 'the request'} waits for bus:run, which records it in the bus, rebuilds owner-decisions.md from the bus and answers window.request.done or window.request.refused; while bus:run is down nothing is written`)
    return code
  }
  return {
    requestDecision,
    requestFromOwnerShell: (args, channel, db, now, out, err, run) => {
      const words = ownerWords(args)
      if (words === null) {
        err(OWNER_SHELL_FORM)
        return 2
      }
      const refusal = writer.sourceRefusal(words.text) ?? writer.endlessRefusal(args, words) ?? refusedHead([words.text], db)
      if (refusal !== null) {
        err(refusal)
        return 1
      }
      say(channel, words.text.slice(OWNER_WORD_SOURCE.length), now)
      return requestDecision(['--from', 'answer', ...args], db, now, 'owner-shell', out, run)
    },
  }
}
