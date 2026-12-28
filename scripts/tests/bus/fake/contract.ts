import type { DatabaseSync } from 'node:sqlite'
import type { BoardFormat, BoardRequest } from '../../../cli/board-page.js'
import type { cardSessionsIn } from '../../../core/card/card-bodies.js'
import type { EventType } from '../../../core/events/events.js'
import type { BusContract } from '../../../core/ports/bus-contract.js'
import type { ThresholdSet } from '../../../nodes/update/update-executor.js'
import type { StoreDatabase } from './queue.js'
import type { FileReadsOnFakeStore, StaleReading } from './readings.js'
import type { EventRow, EventsQuery, RejectionClass } from './store.js'
import { busOnFakeStore } from './queue.js'
import { copyEventIn, GHOST_LINE, OPEN_OWNER_WAIT, staleReadingIn, tasksOf } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL, matches } from './store.js'

const ANY_VALUE = 'any'

type SliceTake = 'all' | 'last' | 'last-per-card' | 'newest'

interface SliceWhere {
  card?: number | typeof ANY_VALUE
  pr?: number | typeof ANY_VALUE
  from?: number
  actor?: string
  present?: readonly string[]
  legacy?: boolean
  limit?: number
}

interface FakeSlice {
  id: number
  ts: string | null
  actor: string | null
  card: number | null
  pr: number | null
  head: string | null
  fields: Record<string, unknown>
}

export class FakeSlices {
  constructor(private readonly store: BusFakeStore, private readonly filter: SliceWhere = {}) {}

  where(filter: SliceWhere): FakeSlices {
    return new FakeSlices(this.store, { ...this.filter, ...filter })
  }

  slice(type: string, fields: readonly string[], take: SliceTake = 'all'): FakeSlice[] {
    return this.taken(type, take).map(({ id, ts, actor, card_id: card, pr, head, data }) => ({ id, ts, actor, card, pr, head, fields: Object.fromEntries(Object.entries(data ?? {}).filter(([field]) => fields.includes(field))) }))
  }

  stale(projection: string): StaleReading | null {
    return staleReadingIn(this.store, [projection])
  }

  current(projections: readonly string[]): { stale: StaleReading } | { stale: null, at: number } {
    const stale = staleReadingIn(this.store, projections)
    return stale === null ? { stale, at: copyEventIn(this.store, projections) } : { stale }
  }

  private taken(type: string, take: SliceTake): EventRow[] {
    const { card, pr, from, actor, present, legacy, limit } = this.filter
    const match: EventsQuery = {
      types: [type],
      card: card === ANY_VALUE ? undefined : card,
      withCard: card === ANY_VALUE,
      pr: pr === ANY_VALUE ? undefined : pr,
      withPr: pr === ANY_VALUE,
      since: from === undefined ? undefined : from - 1,
      actorPrefix: actor,
      legacy: legacy === true ? EITHER_JOURNAL : false,
    }
    if (take === 'last-per-card') {
      const lastOfEach = new Map(this.store.events(match).map(row => [row.card_id, row]))
      return [...lastOfEach.values()].filter(row => matches(row, { ...match, present })).sort((a, b) => (a.card_id ?? -1) - (b.card_id ?? -1) || a.id - b.id)
    }
    if (take === 'all')
      return this.store.events({ ...match, present })
    return this.store.events({ ...match, present, newestFirst: true, limit: take === 'last' ? 1 : limit })
  }
}

export function slicesOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => FakeSlices {
  return db => new FakeSlices(new BusFakeStore(db, rejection))
}

export function contractOnFakeStore(rejection: RejectionClass, product: Pick<BusContract, 'openReadOnly' | 'cardVersion'>): BusContract {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    ...product,
    appendEvent: (db, event) => storeOf(db).append(event),
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    byId: (db, id) => storeOf(db).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
    ofCard: (db, card, query) => storeOf(db).events({ ...query, card }),
    perCard: (db, query) => {
      const grouped = new Map<number, EventRow[]>()
      for (const row of storeOf(db).events({ ...query, withCard: true }))
        grouped.set(row.card_id!, [...grouped.get(row.card_id!) ?? [], row])
      return new Map([...grouped].sort(([a], [b]) => a - b))
    },
    tasksOfCard: (db, card, filter) => tasksOf(storeOf(db), { ...filter, card }),
    lastEventId: db => storeOf(db).lastEventId(),
    watermarkOf: (db, table) => storeOf(db).watermarkOf(table),
    markReduced: (db, table, through) => storeOf(db).mark([table], through),
    reduceProjection: (db, projection) => storeOf(db).reduceProjection(projection),
    openWait: OPEN_OWNER_WAIT,
  }
}

export function busContractOnFakeStore<Contract extends BusContract>(Database: StoreDatabase, rejection: RejectionClass, contract: Contract): Omit<Contract, keyof FileReadsOnFakeStore> & FileReadsOnFakeStore {
  const { openBus } = busOnFakeStore(Database, rejection)
  const eventsIn = (db: DatabaseSync, query?: EventsQuery): EventRow[] => new BusFakeStore(db, rejection).events(query)
  return {
    ...contract,
    open: openBus,
    events: eventsIn,
    latest: (db, query) => eventsIn(db, { ...query, newestFirst: true, limit: 1 })[0] ?? null,
    ghostLinesText: (busPath) => {
      const db = openBus(busPath)
      try {
        return eventsIn(db, { types: [GHOST_LINE] }).map(line => `${JSON.stringify(line.data)}\n`).join('')
      }
      finally {
        db.close()
      }
    },
  }
}

export function busCardSessionsOnFakeStore(contract: BusContract & Pick<FileReadsOnFakeStore, 'open'>, sessionsIn: typeof cardSessionsIn): (busPath: string) => (cardId: number) => string[] {
  return busPath => (cardId) => {
    const db = contract.open(busPath)
    try {
      return [...new Set(sessionsIn(contract, db, cardId))]
    }
    finally {
      db.close()
    }
  }
}

export function boardFormatOf(args: readonly string[]): BoardFormat {
  if (args.includes('--json'))
    return 'json'
  return args.includes('--html') ? 'html' : 'text'
}

export function boardRequestOf(args: readonly string[]): BoardRequest {
  const plan = args.indexOf('--plan')
  return { plan: plan === -1 ? undefined : args[plan + 1] ?? null, all: args.includes('--all'), format: boardFormatOf(args), live: args.includes('--live') }
}

export function cardRequestOf<Contract extends string>(args: readonly string[], contracts: readonly Contract[], usage: string): { kind: 'md' | 'chain', card: number } | { kind: 'contract', card: number, contract: Contract } | string {
  const card = Number(/^#?([1-9]\d*)$/.exec(args[0] ?? '')?.[1])
  const [, flag, name] = args
  if (Number.isNaN(card) || args.length > 3)
    return usage
  if (name === undefined && (flag === '--md' || flag === '--chain'))
    return { kind: flag === '--md' ? 'md' : 'chain', card }
  if (name === undefined || flag !== '--contract')
    return usage
  const contract = contracts.find(each => each === name)
  return contract === undefined ? `no contract ${name}; ${usage}` : { kind: 'contract', card, contract }
}

export interface TreeOriginsOnFake<Origin extends string> {
  note: (worktree: string, taskStartOutput: string) => void
  take: (worktree: string) => Origin | null
}

export function cutTreeOriginsOnFake<Origin extends string>(originIn: (output: string) => Origin | null): TreeOriginsOnFake<Origin> {
  const noted = new Map<string, Origin>()
  return {
    note: (worktree, output) => {
      const origin = originIn(output)
      if (origin !== null)
        noted.set(worktree, origin)
    },
    take: (worktree) => {
      const origin = noted.get(worktree) ?? null
      noted.delete(worktree)
      return origin
    },
  }
}

const RATCHET_THRESHOLD_SET: EventType = 'ratchet.threshold.set'

export function ratchetThresholdSetsOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => (cardId: number) => ThresholdSet[] {
  return db => card => new BusFakeStore(db, rejection).events({ types: [RATCHET_THRESHOLD_SET], card }).flatMap(({ data }) => {
    const { decision, row, to } = data ?? {}
    return typeof decision === 'string' && typeof row === 'string' && typeof to === 'number' ? [{ decision, row, to }] : []
  })
}
