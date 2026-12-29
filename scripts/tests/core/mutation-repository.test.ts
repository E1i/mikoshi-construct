import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { MutationRepository, Survivor } from '../../core/repositories/mutation-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED, REJECTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { MUTATION_FOLDS, mutationRowsOf } from '../../core/quality/mutation-rows.js'
import { mutationRepositoryOf, ONCE_PER_RUN } from '../../core/repositories/mutation-repository.js'
import { BusFakeStore } from '../bus/bus-fake.js'

const TS = '2026-12-24T10:00:00.000Z'
const ACTOR = 'worker:ci:mutations'
const HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const LAST_HEAD = 'c'.repeat(40)
const SURVIVOR: Survivor = { file: 'src/a.ts', line: 3, operator: 'code:===', source: '===', replacement: '!==', card: 7, pr: 70, release: 'factory-0.53.0', module: 'quality' }
const ELSEWHERE: Survivor = { ...SURVIVOR, line: 12, card: 8, pr: 80, release: null, module: null }
const ID = mutationIdOf(SURVIVOR)
const OPEN = { contract: 2, ...SURVIVOR, state: 'open', reason: null }
const REASON = 'no test loads its file'
const LATER_REASON = 'the time of the run ended before it was judged'
const UNCHECKED = { ...OPEN, state: 'unchecked', reason: REASON }
const OLDER_RUN = 41
const RUN = 42
const NEWER_RUN = 43

const stores: BusFakeStore[] = []

afterEach(() => {
  for (const store of stores.splice(0))
    store.db.close()
})

interface Bench {
  store: BusFakeStore
  mutations: MutationRepository
  folded: () => number
  rejections: () => string[]
}

function bench(): Bench {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  stores.push(store)
  return {
    store,
    mutations: mutationRepositoryOf(store.db, { appendEvent: (_db, event) => store.append(event), rows: mutationRowsOf }),
    folded: () => store.reduce('pending', { folds: [MUTATION_FOLDS], incremental: [] }).rejected,
    rejections: () => store.db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(REJECTED).map(row => String(row.payload)),
  }
}

describe('the mutation repository', () => {
  it('a survivor opens a record that is read by its id and listed as open', () => {
    const { mutations, folded } = bench()

    expect(mutations.survived(TS, ACTOR, HEAD, SURVIVOR)).toBe(true)
    expect(folded()).toBe(0)
    expect(mutations.record(ID)).toEqual(OPEN)
    expect(mutations.record('another')).toBeNull()
    expect(mutations.openRecords()).toEqual([OPEN])
  })

  it('the same mutation from another line, card and pull request makes no second record', () => {
    const { mutations, folded } = bench()
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR)
    mutations.survived(TS, ACTOR, NEXT_HEAD, ELSEWHERE)

    expect(folded()).toBe(0)
    expect(mutations.openRecords()).toEqual([OPEN])
  })

  it('reading one artifact twice appends nothing, and another head or pull request appends', () => {
    const { mutations } = bench()

    expect(mutations.survived(TS, ACTOR, HEAD, SURVIVOR)).toBe(true)
    expect(mutations.survived(TS, ACTOR, HEAD, { ...SURVIVOR, line: 5 })).toBe(false)
    expect(mutations.survived(TS, ACTOR, NEXT_HEAD, SURVIVOR)).toBe(true)
    expect(mutations.survived(TS, ACTOR, HEAD, { ...SURVIVOR, pr: 71 })).toBe(true)
    expect(mutations.survived(TS, ACTOR, HEAD, { ...SURVIVOR, replacement: '==' })).toBe(true)
    for (const close of [mutations.killed, mutations.gone]) {
      expect(close(TS, ACTOR, HEAD, ID)).toBe(true)
      expect(close(TS, ACTOR, HEAD, ID)).toBe(false)
      expect(close(TS, ACTOR, NEXT_HEAD, ID)).toBe(true)
      expect(close(TS, ACTOR, HEAD, 'another')).toBe(true)
    }
  })

  it('an event asked for once per run is appended for another run on one head, and once for the same run', () => {
    const { mutations } = bench()
    const appends = [
      (run: number) => mutations.survived(TS, ACTOR, HEAD, SURVIVOR, run, ONCE_PER_RUN),
      (run: number) => mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, reason: REASON }, run, ONCE_PER_RUN),
      (run: number) => mutations.killed(TS, ACTOR, HEAD, ID, run, ONCE_PER_RUN),
      (run: number) => mutations.gone(TS, ACTOR, HEAD, ID, run, ONCE_PER_RUN),
    ]

    for (const append of appends)
      expect([RUN, RUN, NEWER_RUN].map(append)).toEqual([true, false, true])
  })

  it('an event of another run on one head is appended once when no scope is asked for', () => {
    const { mutations } = bench()

    expect([RUN, NEWER_RUN].map(run => mutations.survived(TS, ACTOR, HEAD, SURVIVOR, run))).toEqual([true, false])
    expect([RUN, NEWER_RUN].map(run => mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, reason: REASON }, run))).toEqual([true, false])
    expect([RUN, NEWER_RUN].map(run => mutations.killed(TS, ACTOR, HEAD, ID, run))).toEqual([true, false])
    expect([RUN, NEWER_RUN].map(run => mutations.gone(TS, ACTOR, HEAD, ID, run))).toEqual([true, false])
  })

  it('the card and the pull request of a survivor and the judged head stand in the columns of the event', () => {
    const { store, mutations } = bench()
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR)
    mutations.killed(TS, ACTOR, NEXT_HEAD, ID)
    const { card, pr, ...fields } = SURVIVOR

    const rows = store.db.prepare('SELECT ts, type, actor, card_id, pr, head, payload, legacy FROM events ORDER BY id').all()
    expect(rows.map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }))).toEqual([
      { ts: TS, type: MUTATION_SURVIVED, actor: ACTOR, card_id: card, pr, head: HEAD, payload: { contract: 2, ...fields }, legacy: 0 },
      { ts: TS, type: MUTATION_KILLED, actor: ACTOR, card_id: null, pr: null, head: NEXT_HEAD, payload: { id: ID }, legacy: 0 },
    ])
  })

  it('an unchecked mutation carries its reason, and every event the run it was read from', () => {
    const { store, mutations } = bench()
    mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, reason: REASON }, RUN)
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR, RUN)
    mutations.killed(TS, ACTOR, HEAD, ID, RUN)
    mutations.gone(TS, ACTOR, HEAD, ID, RUN)
    const { card, pr, ...fields } = SURVIVOR

    const rows = store.db.prepare('SELECT type, card_id, pr, head, payload FROM events ORDER BY id').all()
    expect(rows.map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }))).toEqual([
      { type: MUTATION_UNCHECKED, card_id: card, pr, head: HEAD, payload: { contract: 2, ...fields, reason: REASON, run: RUN } },
      { type: MUTATION_SURVIVED, card_id: card, pr, head: HEAD, payload: { contract: 2, ...fields, run: RUN } },
      { type: MUTATION_KILLED, card_id: null, pr: null, head: HEAD, payload: { id: ID, run: RUN } },
      { type: MUTATION_GONE, card_id: null, pr: null, head: HEAD, payload: { id: ID, run: RUN } },
    ])
  })

  it('an unchecked mutation is read apart from the open ones, and once per head and pull request', () => {
    const { mutations, folded } = bench()

    expect(mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, reason: REASON }, RUN)).toBe(true)
    expect(mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, reason: LATER_REASON }, RUN)).toBe(false)
    expect(folded()).toBe(0)
    expect(mutations.uncheckedRecords()).toEqual([UNCHECKED])
    expect(mutations.openRecords()).toEqual([])
  })

  it('an unchecked mutation seen again takes the reason of the newer run and keeps the one of an equal or older run', () => {
    const { mutations, folded } = bench()
    const again = (head: string, run: number): MutationRecord | null => {
      mutations.unchecked(TS, ACTOR, head, { ...ELSEWHERE, reason: LATER_REASON }, run)
      expect(folded()).toBe(0)
      return mutations.record(ID)
    }
    mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, reason: REASON }, RUN)

    expect(again(NEXT_HEAD, OLDER_RUN)).toEqual(UNCHECKED)
    expect(again(HEAD, RUN)).toEqual(UNCHECKED)
    expect(again(LAST_HEAD, NEWER_RUN)).toEqual({ ...UNCHECKED, reason: LATER_REASON })
  })

  it('an event with no run is older than any run, and a closed record remembers the newest run that closed it', () => {
    const { mutations, folded } = bench()
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR, OLDER_RUN)
    mutations.killed(TS, ACTOR, HEAD, ID)
    expect(folded()).toBe(0)
    expect(mutations.record(ID)?.state).toBe('open')

    mutations.killed(TS, ACTOR, NEXT_HEAD, ID, OLDER_RUN)
    mutations.gone(TS, ACTOR, HEAD, ID, NEWER_RUN)
    mutations.survived(TS, ACTOR, NEXT_HEAD, SURVIVOR, RUN)
    expect(folded()).toBe(0)
    expect(mutations.record(ID)).toEqual({ ...OPEN, state: 'killed' })
  })

  it.each([0, -1, 1.5, '42'])('a run written as %j is rejected by name', (run) => {
    const { mutations, folded, rejections } = bench()
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR, run as number)

    expect(folded()).toBe(1)
    expect(rejections()).toEqual([expect.stringContaining('run is not the id of a run')])
    expect(mutations.record(ID)).toBeNull()
  })

  it.each(['killed', 'gone'] as const)('%s closes the open record with that state and leaves the others open', (state) => {
    const { mutations, folded } = bench()
    const other = { ...SURVIVOR, file: 'src/b.ts' }
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR)
    mutations.survived(TS, ACTOR, HEAD, other)
    mutations[state](TS, ACTOR, NEXT_HEAD, ID)

    expect(folded()).toBe(0)
    expect(mutations.record(ID)).toEqual({ ...OPEN, state })
    expect(mutations.openRecords()).toEqual([{ ...OPEN, ...other }])
  })

  it('a survivor seen again after killed or gone opens the same record again', () => {
    for (const state of ['killed', 'gone'] as const) {
      const { mutations, folded } = bench()
      mutations.survived(TS, ACTOR, HEAD, SURVIVOR)
      mutations[state](TS, ACTOR, NEXT_HEAD, ID)
      mutations.survived(TS, ACTOR, LAST_HEAD, ELSEWHERE)

      expect(folded()).toBe(0)
      expect(mutations.record(ID)).toEqual({ ...OPEN, ...ELSEWHERE })
      expect(mutations.openRecords()).toHaveLength(1)
    }
  })

  it('killed and gone on an unknown record are rejected', () => {
    const { mutations, folded, rejections } = bench()
    mutations.killed(TS, ACTOR, HEAD, 'unknown')
    mutations.gone(TS, ACTOR, HEAD, 'unknown')

    expect(folded()).toBe(2)
    expect(rejections()).toEqual([expect.stringContaining('mutation unknown was never recorded'), expect.stringContaining('mutation unknown was never recorded')])
    expect(mutations.record('unknown')).toBeNull()
  })

  it('killed and gone on a closed record are rejected and leave its state', () => {
    const { mutations, folded, rejections } = bench()
    mutations.survived(TS, ACTOR, HEAD, SURVIVOR)
    mutations.gone(TS, ACTOR, HEAD, ID)
    mutations.killed(TS, ACTOR, HEAD, ID)
    mutations.gone(TS, ACTOR, NEXT_HEAD, ID)

    expect(folded()).toBe(2)
    expect(rejections()).toEqual([expect.stringContaining('is already gone'), expect.stringContaining('is already gone')])
    expect(mutations.record(ID)?.state).toBe('gone')
  })

  it('an event with no id, or a survivor out of its shape, is rejected by name', () => {
    const { store, mutations, folded, rejections } = bench()
    mutations.killed(TS, ACTOR, HEAD, '')
    store.append({ ts: TS, type: MUTATION_KILLED, actor: ACTOR, cardId: null, pr: null, head: HEAD, dedupeKey: 'no-id', payload: {}, legacy: false })
    mutations.survived(TS, ACTOR, HEAD, { ...SURVIVOR, line: 0, operator: '' })

    expect(folded()).toBe(3)
    expect(rejections()).toEqual([
      expect.stringContaining('id is not the id of a mutation'),
      expect.stringContaining('id is not the id of a mutation'),
      expect.stringContaining('mutation.line: expected a positive whole number; mutation.operator: expected text that is not empty'),
    ])
    expect(mutations.openRecords()).toEqual([])
  })

  it('the last run of a record is the newest one that saw or closed it, and null with no run or no record', () => {
    const { mutations, folded } = bench()
    const lastRunAfter = (write: () => boolean): number | null => {
      write()
      expect(folded()).toBe(0)
      return mutations.lastRun(ID)
    }

    expect(mutations.lastRun(ID)).toBeNull()
    expect(lastRunAfter(() => mutations.survived(TS, ACTOR, HEAD, SURVIVOR))).toBeNull()
    expect(lastRunAfter(() => mutations.survived(TS, ACTOR, NEXT_HEAD, SURVIVOR, RUN))).toBe(RUN)
    expect(lastRunAfter(() => mutations.killed(TS, ACTOR, LAST_HEAD, ID, NEWER_RUN))).toBe(NEWER_RUN)
  })

  it('a record stands in its state since the event that brought it there, and a later sight of the same state moves nothing', () => {
    const { store, mutations, folded } = bench()
    const lastEvent = (): number => Number(store.db.prepare('SELECT max(id) AS id FROM events WHERE type LIKE \'mutation.%\'').get()!.id)
    const sinceAfter = (write: () => boolean): number | null => {
      write()
      expect(folded()).toBe(0)
      return mutations.stateSince(ID)
    }

    expect(mutations.stateSince(ID)).toBeNull()
    const opened = sinceAfter(() => mutations.survived(TS, ACTOR, HEAD, SURVIVOR, OLDER_RUN))
    expect(opened).toBe(lastEvent())
    expect(sinceAfter(() => mutations.survived(TS, ACTOR, NEXT_HEAD, SURVIVOR, RUN))).toBe(opened)
    expect(sinceAfter(() => mutations.killed(TS, ACTOR, NEXT_HEAD, ID, RUN))).toBe(lastEvent())
    expect(sinceAfter(() => mutations.survived(TS, ACTOR, LAST_HEAD, SURVIVOR, NEWER_RUN))).toBe(lastEvent())
    expect(mutations.stateSince(ID)).toBeGreaterThan(opened!)
  })

  it('the open records come in the order of their file and line', () => {
    const { mutations, folded } = bench()
    const places = [['src/b.ts', 1], ['src/a.ts', 20], ['src/a.ts', 3]] as const
    for (const [file, line] of places)
      mutations.survived(TS, ACTOR, HEAD, { ...SURVIVOR, file, line, source: `source at ${line}` })
    folded()

    expect(mutations.openRecords().map(({ file, line }) => [file, line])).toEqual([['src/a.ts', 3], ['src/a.ts', 20], ['src/b.ts', 1]])
  })

  it('the killed and the gone records are counted together, by module and file, and no other state is', () => {
    const { mutations, folded } = bench()
    const seen = (changes: Partial<Survivor>): string => {
      const survivor = { ...SURVIVOR, ...changes }
      mutations.survived(TS, ACTOR, HEAD, survivor)
      return mutationIdOf(survivor)
    }
    const [first, second, unowned] = [seen({ source: 'one' }), seen({ source: 'two' }), seen({ file: 'src/b.ts', module: null })]
    seen({ source: 'still open' })
    mutations.unchecked(TS, ACTOR, HEAD, { ...SURVIVOR, source: 'never judged', reason: REASON })
    folded()
    expect(mutations.closedCounts()).toEqual([])
    mutations.killed(TS, ACTOR, NEXT_HEAD, first)
    mutations.gone(TS, ACTOR, NEXT_HEAD, second)
    mutations.gone(TS, ACTOR, NEXT_HEAD, unowned)
    expect(folded()).toBe(0)

    expect(mutations.closedCounts()).toEqual([{ module: 'quality', file: 'src/a.ts', closed: 2 }, { module: null, file: 'src/b.ts', closed: 1 }])
  })

  it('the repository hands out no connection and no SQL', () => {
    const { mutations } = bench()

    expect(Object.keys(mutations).sort()).toEqual(['closedCounts', 'gone', 'killed', 'lastRun', 'openRecords', 'record', 'stateSince', 'survived', 'unchecked', 'uncheckedRecords'])
    expect(Object.values(mutations).every(member => typeof member === 'function')).toBe(true)
  })
})
