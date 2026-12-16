import type { BusEvent } from '../../core/db.js'
import type { EventRow, EventsQuery } from '../../core/events-query.js'
import type { Projections, ReduceCount, ReduceScope } from '../../core/reducer.js'
import type { Fold, StoredEvent } from '../../core/stored.js'
import type { FakeFold } from './bus-fake.js'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendEvent, openBus } from '../../core/db.js'
import { all, byId, EITHER_JOURNAL, events, latest, ofCard, ofPr, perCard } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_PULSE, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, DECISIONS_IMPORTED, GATE_RUN, MERGE_DONE, OWNER_WAIT_OPENED, PR_OBSERVED, QUESTION_OWNER, REJECTED, TASK_ENQUEUED } from '../../core/events.js'
import { answerDecisionOfKey, decisionOfKey, decisionSegment } from '../../core/identifiers.js'
import { keyOf } from '../../core/queue.js'
import { projectionDump, reduce, reducedThrough } from '../../core/reducer.js'
import { reject, Rejection } from '../../core/stored.js'
import { watermarkOf } from '../../core/watermark.js'
import { busWorktreeHome } from '../../ports/worktree-home.js'
import { busProjections } from '../../supervisor/composition.js'
import { BusFake, BusFakeStore, busOnFakeStore, busWorktreeHomeOf } from './bus-fake.js'

const HEAD = '0123456789abcdef0123456789abcdef01234567'
const WORKER = 'worker:launch:s1'
const NOW = '2026-11-22T10:00:00.000Z'

interface Subject {
  append: (event: BusEvent) => boolean
  events: (query?: EventsQuery) => EventRow[]
  all: (types?: readonly string[], query?: Omit<EventsQuery, 'types'>) => EventRow[]
  ofCard: (card: number, query?: Omit<EventsQuery, 'card'>) => EventRow[]
  ofPr: (pr: number, query?: Omit<EventsQuery, 'pr'>) => EventRow[]
  byId: (id: number) => EventRow | null
  latest: (query: EventsQuery) => EventRow | null
  perCard: (query?: Omit<EventsQuery, 'card'>) => Map<number, EventRow[]>
  reduce: (scope: ReduceScope, folds: Record<string, FakeFold>) => ReduceCount
  close: () => void
}

function realBus(): Subject {
  const db = openBus(':memory:')
  const foldsOf = (folds: Record<string, FakeFold>): Record<string, Fold> =>
    Object.fromEntries(Object.entries(folds).map(([type, fold]) => [type, (_db: unknown, event: StoredEvent) => fold({ ...event })]))
  return {
    append: event => appendEvent(db, event),
    events: query => events(db, query),
    all: (types, query) => all(db, types, query),
    ofCard: (card, query) => ofCard(db, card, query),
    ofPr: (pr, query) => ofPr(db, pr, query),
    byId: id => byId(db, id),
    latest: query => latest(db, query),
    perCard: query => perCard(db, query),
    reduce: (scope, folds) => reduce(db, scope, { folds: [foldsOf(folds)], incremental: [] }),
    close: () => db.close(),
  }
}

function fakeBus(): Subject {
  const fake = new BusFake({ isRejection: error => error instanceof Rejection })
  return {
    append: event => fake.append(event),
    events: query => fake.events(query),
    all: (types, query) => fake.all(types, query),
    ofCard: (card, query) => fake.ofCard(card, query),
    ofPr: (pr, query) => fake.ofPr(pr, query),
    byId: id => fake.byId(id),
    latest: query => fake.latest(query),
    perCard: query => fake.perCard(query),
    reduce: (scope, folds) => fake.reduce(scope, { folds: [folds] }),
    close: () => {},
  }
}

function event(fields: Partial<BusEvent> & Pick<BusEvent, 'dedupeKey'>): BusEvent {
  return { ts: NOW, type: CARD_STARTED, actor: WORKER, cardId: null, pr: null, head: null, payload: {}, legacy: false, ...fields }
}

function seedMixedLog(bus: Subject): void {
  bus.append(event({ dedupeKey: 'a', cardId: 7, payload: { task_key: 'launch:7' } }))
  bus.append(event({ dedupeKey: 'b', type: CARD_PULSE, cardId: 7, pr: 40, head: HEAD, actor: 'netwatch' }))
  bus.append(event({ dedupeKey: 'c', type: GATE_RUN, cardId: 3, pr: 41, ts: '2026-11-22T11:00:00.000Z', payload: { task_key: 5 } }))
  bus.append(event({ dedupeKey: 'd', cardId: 3, ts: '2026-11-21T09:30:00.000Z', payload: 'not json' }))
  bus.append(event({ dedupeKey: 'e', type: CARD_PULSE, legacy: true, actor: null, ts: null, cardId: 7 }))
  bus.append(event({ dedupeKey: 'f', type: GATE_RUN, actor: 'worker:review:s2', payload: [1, 2] }))
  bus.append(event({ dedupeKey: 'g', cardId: 12, pr: 40, actor: 'owner', payload: { task_key: 'launch:7', note: 'again' } }))
}

const QUERIES: Readonly<Record<string, EventsQuery>> = {
  'everything': {},
  'by types': { types: [CARD_PULSE, GATE_RUN] },
  'no types': { types: [] },
  'by card': { card: 7 },
  'by pr': { pr: 40 },
  'with no pr': { pr: null },
  'by task': { task: 'launch:7' },
  'by a numeric task key': { task: '5' },
  'since': { since: 2 },
  'before': { before: 4 },
  'by ids': { ids: [1, 5, 6, 99] },
  'no ids': { ids: [] },
  'by keys': { keys: ['b', 'e', 'z'] },
  'no keys': { keys: [] },
  'by ts': { ts: '2026-11-22T11:00:00.000Z' },
  'by actor prefix': { actorPrefix: 'worker:' },
  'by an empty actor prefix': { actorPrefix: '' },
  'legacy only': { legacy: true },
  'either journal': { legacy: EITHER_JOURNAL },
  'newest first': { newestFirst: true },
  'limit': { limit: 2 },
  'negative limit': { limit: -1 },
  'fractional limit': { limit: 1.7 },
  'combined': { types: [CARD_STARTED], since: 1, newestFirst: true, limit: 1, legacy: EITHER_JOURNAL },
}

function attempt(work: () => unknown): unknown {
  try {
    return work()
  }
  catch {
    return 'throws'
  }
}

type Scenario = (bus: Subject) => unknown

const SCENARIOS: Readonly<Record<string, Scenario>> = {
  'an append is kept once per dedupe key and numbered in order': (bus) => {
    const appended = [
      bus.append(event({ dedupeKey: 'one' })),
      bus.append(event({ dedupeKey: 'one', type: GATE_RUN })),
      bus.append(event({ dedupeKey: 'two', payload: 'raw text' })),
    ]
    return { appended, rows: bus.events({ legacy: EITHER_JOURNAL }) }
  },
  'an invalid event is refused and leaves the log as it was': (bus) => {
    const tries = [
      event({ dedupeKey: 'no-type', type: '' }),
      event({ dedupeKey: '' }),
      event({ dedupeKey: 'bad-actor', actor: 'someone' }),
      event({ dedupeKey: 'worker-without-kind', actor: 'worker::s1' }),
      event({ dedupeKey: 'worker-with-a-space', actor: 'worker:launch:a b' }),
      event({ dedupeKey: 'worker-in-capitals', actor: 'worker:Launch:s1' }),
      event({ dedupeKey: 'no-payload', payload: undefined }),
      event({ dedupeKey: 'no-actor', actor: null }),
      event({ dedupeKey: 'no-ts', ts: null }),
      event({ dedupeKey: 'zero-pr', pr: 0 }),
      event({ dedupeKey: 'fractional-pr', pr: 1.5 }),
      event({ dedupeKey: 'short-head', head: 'abc123' }),
      event({ dedupeKey: 'long-head', head: `${HEAD}0` }),
      event({ dedupeKey: 'prefixed-head', head: `x${HEAD}` }),
      event({ dedupeKey: 'legacy', legacy: true, actor: null, ts: null }),
      event({ dedupeKey: 'after', pr: 3, head: HEAD }),
    ].map(each => attempt(() => bus.append(each)))
    return { tries, rows: bus.events({ legacy: EITHER_JOURNAL }) }
  },
  'every query filter selects the same rows': (bus) => {
    seedMixedLog(bus)
    return Object.fromEntries(Object.entries(QUERIES).map(([name, query]) => [name, bus.events(query)]))
  },
  'the query helpers answer the same': (bus) => {
    seedMixedLog(bus)
    return {
      all: bus.all([GATE_RUN]),
      allUntyped: bus.all(undefined, { card: 3 }),
      ofCard: bus.ofCard(7, { legacy: EITHER_JOURNAL }),
      ofPr: bus.ofPr(40, { newestFirst: true }),
      legacyById: bus.byId(5),
      missingById: bus.byId(99),
      latest: bus.latest({ card: 7 }),
      noLatest: bus.latest({ card: 404 }),
      perCard: [...bus.perCard()],
      perCardEither: [...bus.perCard({ legacy: EITHER_JOURNAL })],
    }
  },
  'a pending reduce folds each new event once, in order': (bus) => {
    const seen: StoredEvent[] = []
    const folds = { [CARD_STARTED]: (stored: StoredEvent) => seen.push(stored), [GATE_RUN]: (stored: StoredEvent) => seen.push(stored) }
    seedMixedLog(bus)
    const first = bus.reduce('pending', folds)
    bus.append(event({ dedupeKey: 'later', type: GATE_RUN, cardId: 9 }))
    bus.append(event({ dedupeKey: 'later-legacy', legacy: true, actor: null, ts: null }))
    const second = bus.reduce('pending', folds)
    const third = bus.reduce('pending', folds)
    return { first, second, third, seen, rows: bus.events({ legacy: EITHER_JOURNAL }) }
  },
  'a rebuild folds the whole log again': (bus) => {
    const seen: number[] = []
    const folds = { [CARD_STARTED]: (stored: StoredEvent) => seen.push(stored.id) }
    seedMixedLog(bus)
    const pending = bus.reduce('pending', folds)
    const rebuild = bus.reduce('rebuild', folds)
    return { pending, rebuild, seen }
  },
  'a rejected event is counted and recorded once': (bus) => {
    const seen: number[] = []
    const folds = {
      [CARD_STARTED]: (stored: StoredEvent) => {
        if (stored.card_id === 3)
          reject(`card ${stored.card_id} is refused`)
        seen.push(stored.id)
      },
      [REJECTED]: (stored: StoredEvent) => seen.push(-stored.id),
    }
    seedMixedLog(bus)
    const first = bus.reduce('pending', folds)
    const second = bus.reduce('pending', folds)
    const rebuild = bus.reduce('rebuild', folds)
    return { first, second, rebuild, seen, rejected: bus.all([REJECTED]) }
  },
  'a fold that fails without a rejection stops the reduce': (bus) => {
    seedMixedLog(bus)
    const brokenFold = (): void => {
      throw new Error('broken fold')
    }
    const failed = attempt(() => bus.reduce('pending', { [GATE_RUN]: brokenFold }))
    const seen: number[] = []
    const after = bus.reduce('pending', { [GATE_RUN]: (stored: StoredEvent) => seen.push(stored.id) })
    return { failed, after, seen, rows: bus.events() }
  },
}

interface StoreSubject {
  db: DatabaseSync
  append: (event: BusEvent) => boolean
  reduce: (scope: ReduceScope, projections?: Projections) => ReduceCount
  dump: () => string
}

function realStore(): StoreSubject {
  const db = openBus(':memory:')
  return { db, append: event => appendEvent(db, event), reduce: (scope, projections = busProjections()) => reduce(db, scope, projections), dump: () => projectionDump(db) }
}

function fakeStore(): StoreSubject {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  return { db: store.db, append: event => store.append(event), reduce: (scope, projections = busProjections()) => store.reduce(scope, projections), dump: () => store.dump() }
}

const DECIDED_CARD = 7
const LAUNCH_TASK = { queue: 'launch', cardId: DECIDED_CARD, generation: 'g1' } as const

function decision(id: number, scope: number[], fields: Record<string, unknown> = {}): BusEvent {
  return event({ dedupeKey: `${DECISION_RECORDED}:${id}`, type: DECISION_RECORDED, actor: 'owner', payload: { decision_id: id, text: `decision ${id}.`, scope, source: 'owner', ...fields } })
}

const ADMISSION_AND_TASK: readonly BusEvent[] = [
  event({ dedupeKey: 'admitted', type: CARD_ADMITTED, actor: 'netwatch', cardId: DECIDED_CARD }),
  event({ dedupeKey: 'enqueued', type: TASK_ENQUEUED, actor: 'policy', cardId: DECIDED_CARD, payload: { task_key: keyOf(LAUNCH_TASK), queue: LAUNCH_TASK.queue, generation: LAUNCH_TASK.generation } }),
  event({ dedupeKey: 'observed', type: PR_OBSERVED, actor: 'netwatch', cardId: 8, pr: 41, head: HEAD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } }),
]

const STORE_STEPS: Readonly<Record<string, readonly BusEvent[]>> = {
  'an admission, a queued task and an observed pull request': ADMISSION_AND_TASK,
  'decisions, one superseding another, and a forged one': [decision(1, []), decision(2, [DECIDED_CARD], { supersedes: [1] }), { ...decision(3, []), actor: 'policy' }],
  'a stop on the owner, its wait and the decision that answers them': [
    event({ dedupeKey: 'stopped', type: CARD_STOPPED, cardId: 9, payload: { reason: QUESTION_OWNER, detail: 'may it?' } }),
    event({ dedupeKey: `${OWNER_WAIT_OPENED}:Q1`, type: OWNER_WAIT_OPENED, actor: 'policy', cardId: 9, payload: { id: 'Q1', need: 'decision', text: 'may it?', command: 'construct answer #9', card: 9 } }),
    decision(4, [9]),
  ],
  'an import that leaves recorded decisions out': [event({ dedupeKey: 'imported', type: DECISIONS_IMPORTED, actor: 'netwatch', payload: { decisions: [{ decision_id: 5, text: 'only in the file.', scope: [] }] } })],
  'a merge that spends a decision of its card': [decision(6, [DECIDED_CARD]), event({ dedupeKey: 'merged', type: MERGE_DONE, actor: 'worker:merge:s1', cardId: DECIDED_CARD, pr: 40, head: HEAD })],
}

function schemaOf(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`).all()
}

function storedEvents(db: DatabaseSync): unknown[] {
  return events(db, { legacy: EITHER_JOURNAL })
}

describe('the projection store of the fake holds the tables of the real bus, folded by the real folds', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function onBoth(work: (real: StoreSubject, fake: StoreSubject) => void): void {
    const [real, fake] = [realStore(), fakeStore()]
    try {
      work(real, fake)
    }
    finally {
      real.db.close()
      fake.db.close()
    }
  }

  it('every table, trigger and index is the one the real bus opens with', () => {
    onBoth((real, fake) => {
      expect(schemaOf(real.db).length).toBeGreaterThan(0)
      expect(schemaOf(fake.db)).toEqual(schemaOf(real.db))
    })
  })

  it('after every step the store counts, projects and journals as the real bus does', () => {
    onBoth((real, fake) => {
      for (const [name, step] of Object.entries(STORE_STEPS)) {
        expect(step.map(fake.append), name).toEqual(step.map(real.append))
        expect(fake.reduce('pending'), name).toEqual(real.reduce('pending'))
        expect(fake.dump(), name).toBe(real.dump())
        expect(fake.reduce('pending'), name).toEqual(real.reduce('pending'))
        expect(storedEvents(fake.db), name).toEqual(storedEvents(real.db))
        expect(reducedThrough(fake.db), name).toBe(reducedThrough(real.db))
      }
      const projected = JSON.parse(fake.dump()) as Record<string, unknown[]>
      for (const table of ['cards', 'prs', 'tasks', 'decisions', 'owner_waits'])
        expect(projected[table], table).not.toEqual([])
      expect(fake.reduce('rebuild')).toEqual(real.reduce('rebuild'))
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('every watermark the real reduce leaves stands at the same event', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        ADMISSION_AND_TASK.forEach(subject.append)
        subject.reduce('pending')
      }
      const marks = (real.db.prepare('SELECT projection FROM projection_watermarks ORDER BY projection').all() as { projection: string }[]).map(row => row.projection)
      expect(marks).not.toEqual([])
      expect(marks.map(mark => [mark, watermarkOf(fake.db, mark)])).toEqual(marks.map(mark => [mark, watermarkOf(real.db, mark)]))
    })
  })

  it('a row written past the journal leaves the store at the next reduce, as it leaves the real bus', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        ADMISSION_AND_TASK.forEach(subject.append)
        subject.reduce('pending')
        subject.db.prepare('UPDATE cards SET state = NULL').run()
        subject.append(decision(1, []))
        subject.reduce('pending')
      }
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('a real reduce after a reduce of the store on one database keeps every decision', () => {
    onBoth((real, fake) => {
      const reduceFakeForReal = (): ReduceCount => reduce(fake.db, 'pending', busProjections())
      for (const [id, reduceFake] of [[1, reduceFakeForReal], [2, () => fake.reduce('pending')], [3, reduceFakeForReal]] as const) {
        real.append(decision(id, []))
        fake.append(decision(id, []))
        real.reduce('pending')
        reduceFake()
        expect(fake.dump(), `after decision ${id}`).toBe(real.dump())
      }
      expect(fake.db.prepare('SELECT decision_id FROM decisions ORDER BY decision_id').all().map(row => row.decision_id)).toEqual([1, 2, 3])
    })
  })

  it('a repeated dedupe key is refused and the first event stays', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake])
        expect([subject.append(decision(1, [])), subject.append(decision(1, [DECIDED_CARD])), subject.append(decision(2, []))]).toEqual([true, false, true])
      expect(storedEvents(fake.db)).toEqual(storedEvents(real.db))
    })
  })

  it('what a fold wrote before it rejected its event does not stay', () => {
    const writesThenRejects: Projections = {
      folds: [{
        [CARD_STARTED]: (db, stored) => {
          db.prepare('INSERT INTO cards (card_id, state, event_id) VALUES (?, ?, ?)').run(stored.card_id, 'running', stored.id)
          if (stored.card_id === DECIDED_CARD)
            reject('refused after the write')
        },
      }],
      incremental: [],
    }
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        subject.append(event({ dedupeKey: 'rejected', cardId: DECIDED_CARD }))
        subject.append(event({ dedupeKey: 'kept', cardId: 8 }))
        expect(subject.reduce('pending', writesThenRejects)).toEqual({ applied: 1, rejected: 1 })
        expect(subject.db.prepare('SELECT card_id FROM cards').all().map(row => row.card_id)).toEqual([8])
      }
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('a reduce with no new event folds nothing, so a row written past the journal is still there', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        ADMISSION_AND_TASK.forEach(subject.append)
        subject.reduce('pending')
        subject.db.prepare('UPDATE cards SET state = NULL').run()
        expect(subject.reduce('pending')).toEqual({ applied: 0, rejected: 0 })
        expect(subject.db.prepare('SELECT DISTINCT state FROM cards').all().map(row => row.state)).toEqual([null])
      }
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('a legacy event is stored as legacy and folds into no projection', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        subject.append({ ...decision(1, []), legacy: true })
        subject.append(event({ dedupeKey: 'unsigned', type: CARD_ADMITTED, cardId: DECIDED_CARD, legacy: true, actor: null, ts: null }))
        subject.append(decision(2, []))
        expect(subject.reduce('pending')).toEqual({ applied: 1, rejected: 0 })
        expect(subject.db.prepare('SELECT dedupe_key FROM events WHERE legacy = 1 ORDER BY id').all().map(row => row.dedupe_key)).toEqual([`${DECISION_RECORDED}:1`, 'unsigned'])
      }
      expect(storedEvents(fake.db)).toEqual(storedEvents(real.db))
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('the bus functions over the store answer as the functions of the real bus', () => {
    const real = { openBus, appendEvent, reduce, projectionDump }
    const answersOf = (bus: typeof real): unknown => {
      const db = bus.openBus(':memory:')
      try {
        const appended = [decision(1, []), decision(1, []), decision(2, [DECIDED_CARD])].map(each => bus.appendEvent(db, each))
        return { appended, reduced: bus.reduce(db, 'pending', busProjections()), again: bus.reduce(db, 'pending', busProjections()), rebuilt: bus.reduce(db, 'rebuild', busProjections()), dump: bus.projectionDump(db), events: storedEvents(db) }
      }
      finally {
        db.close()
      }
    }
    expect(answersOf(busOnFakeStore(DatabaseSync, Rejection))).toEqual(answersOf(real))
  })

  it('a fold that fails without a rejection leaves the store unreduced', () => {
    const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
    store.append(decision(1, []))
    const brokenFold = (): void => {
      throw new Error('broken fold')
    }
    expect(() => store.reduce('pending', { folds: [{ [DECISION_RECORDED]: brokenFold }], incremental: [] })).toThrow('broken fold')
    expect(reducedThrough(store.db)).toBe(0)
    expect(store.reduce('pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    store.db.close()
  })
})

describe('the decision id in an answer task key', () => {
  it('an answer task carries its decision as the key segment, and the segment reads back', () => {
    expect(decisionSegment({ queue: 'answer', decision: 378 })).toBe(':decision-378')
    expect(decisionSegment({ queue: 'answer' })).toBe('')
    expect(decisionOfKey('answer:1719:pr-900:card-body-af19faa6:decision-378')).toBe(378)
    expect(decisionOfKey('answer:1719:pr-900:card-body-af19faa6')).toBeUndefined()
    expect(decisionOfKey(undefined)).toBeUndefined()
  })

  it('only an answer task carries a decision id, and only a positive integer one', () => {
    expect(() => decisionSegment({ queue: 'review', decision: 378 })).toThrow('only an answer task carries a decision id')
    expect(() => decisionSegment({ queue: 'answer', decision: 0 })).toThrow('only an answer task carries a decision id')
    expect(answerDecisionOfKey('review', 'review:1719:decision-378')).toBeUndefined()
    expect(answerDecisionOfKey('answer', 'answer:1719:decision-378')).toBe(378)
  })
})

describe('the in-memory bus fake answers the bus contract like the real bus', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(Object.entries(SCENARIOS))('%s', (_name, scenario) => {
    const real = realBus()
    const fake = fakeBus()
    try {
      const expected = scenario(real)
      expect(expected).not.toEqual({})
      expect(scenario(fake)).toEqual(expected)
    }
    finally {
      real.close()
      fake.close()
    }
  })

  it('the fake names the bus worktree home the real bus names for every bus path', () => {
    const busPaths = ['/b/bus.db', '/Users/someone/.construct/bus.db', 'relative/bus.db', '/bus.db', 'bus.db']
    expect(busPaths.map(busWorktreeHomeOf)).toEqual(busPaths.map(busWorktreeHome))
  })

  it('the fake imports no bus file but the types of its contract', () => {
    const source = readFileSync(new URL('./bus-fake.ts', import.meta.url), 'utf8')
    const imports = source.split('\n').filter(line => line.startsWith('import '))
    expect(imports.length).toBeGreaterThan(0)
    expect(imports.every(line => line.startsWith('import type '))).toBe(true)
  })
})
