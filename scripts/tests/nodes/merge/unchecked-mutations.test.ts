import type { SurvivingMutant, SurvivorsOfRun, UncheckedMutant } from '../../../ci/mutants/survivors.js'
import type { MutationRepository } from '../../../core/repositories/mutation-repository.js'
import type { MergedHead, SurvivorsOutcome } from '../../../nodes/merge/mutation-survivors.js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { SURVIVORS_FILE, survivorsOfRun, survivorsText } from '../../../ci/mutants/survivors.js'
import { MUTATION_SURVIVED, MUTATION_UNCHECKED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { mutationIdOf } from '../../../core/quality/mutation-record.js'
import { MUTATION_FOLDS, mutationRowsOf } from '../../../core/quality/mutation-rows.js'
import { mutationRepositoryOf } from '../../../core/repositories/mutation-repository.js'
import { MutationSurvivorsWatch } from '../../../nodes/merge/mutation-survivors.js'
import { BusFakeStore } from '../../bus/bus-fake.js'

const TS = '2026-12-26T10:00:00.000Z'
const ACTOR = 'worker:ci:mutations'
const HEAD = 'a'.repeat(40)
const OLDER_RUN = 41
const RUN = 42
const NEWER_RUN = 43
const MERGED: MergedHead = { pr: 70, card: 7, head: HEAD }
const RELEASE = 'factory-0.53.0'
const NO_TEST = 'no test loads its file'
const NO_TIME = 'the time of the run ended before it was judged'
const SURVIVOR: SurvivingMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)' }
const UNTESTED: UncheckedMutant = { ...SURVIVOR, file: 'scripts/ci/b.ts', reason: NO_TEST }
const OUT_OF_TIME: UncheckedMutant = { ...SURVIVOR, file: 'scripts/ci/unowned.ts', reason: NO_TIME }
const OF_THE_CARD = { contract: 2, card: MERGED.card, pr: MERGED.pr, release: RELEASE }
const OPEN = { ...OF_THE_CARD, ...SURVIVOR, module: 'quality', state: 'open', reason: null }
const COLUMNS_OF_THE_UNCHECKED = ['reason', 'run']

const stores: BusFakeStore[] = []

afterEach(() => {
  for (const store of stores.splice(0))
    store.db.close()
})

interface Bench {
  store: BusFakeStore
  mutations: MutationRepository
  fold: () => void
}

function bench(db = new DatabaseSync(':memory:')): Bench {
  const store = new BusFakeStore(db, Rejection)
  if (!stores.some(known => known.db === db))
    stores.push(store)
  return {
    store,
    mutations: mutationRepositoryOf(db, { appendEvent: (_db, event) => store.append(event), rows: mutationRowsOf }),
    fold: () => expect(store.reduce('pending', { folds: [MUTATION_FOLDS], incremental: [] }).rejected).toBe(0),
  }
}

function downloaded(text: string): (run: number, head: string) => SurvivorsOfRun {
  return (run, head) => survivorsOfRun((_run, { dir }) => {
    writeFileSync(path.join(dir, SURVIVORS_FILE), text)
    return { done: true }
  }, run, head)
}

interface Turn {
  outcomes: SurvivorsOutcome[]
  alarms: string[]
  transactions: number
}

function turnOver({ mutations, fold }: Bench, artifact: string): Turn {
  const alarms: string[] = []
  let transactions = 0
  const outcomes = new MutationSurvivorsWatch({
    packs: { judged: () => {}, withoutARun: () => {}, unread: () => {} },
    on: () => true,
    merged: () => [MERGED],
    runOn: () => ({ kind: 'ended', run: RUN }),
    artifactOf: downloaded(artifact),
    mutations,
    together: (work) => {
      transactions += 1
      work()
    },
    releaseOf: () => RELEASE,
    modules: () => ({ quality: [SURVIVOR.file, UNTESTED.file] }),
    alarms: { told: () => new Set(), tell: (_source, why) => void alarms.push(why) },
    nights: { finished: () => ({ kind: 'read', value: [] }), reportOf: () => ({ kind: 'later', why: 'no night here' }), read: () => new Set(), markRead: () => {}, ownerOf: () => null },
    clock: () => new Date(TS),
  }).watch()
  fold()
  return { outcomes, alarms, transactions }
}

describe('the unchecked mutations of a merged pull request', () => {
  it('the unchecked mutations of a pull request reach the bus with their reason', () => {
    const world = bench()
    const artifact = survivorsText(HEAD, [UNTESTED, OUT_OF_TIME], [SURVIVOR])
    const recorded = { kind: 'recorded', pr: 70, survivors: 1, unchecked: 2, unnamed: 0 }

    expect(turnOver(world, artifact)).toEqual({ outcomes: [{ ...recorded, added: 1, uncheckedAdded: 2 }], alarms: [], transactions: 1 })
    const unchecked = [
      { ...OF_THE_CARD, ...UNTESTED, module: 'quality', state: 'unchecked' },
      { ...OF_THE_CARD, ...OUT_OF_TIME, module: null, state: 'unchecked' },
    ]
    expect(world.mutations.uncheckedRecords()).toEqual(unchecked)
    const runs = world.store.db.prepare('SELECT type, json_extract(payload, \'$.run\') AS run FROM events WHERE type LIKE \'mutation.%\' ORDER BY id').all().map(row => ({ ...row }))
    expect(runs).toEqual([MUTATION_SURVIVED, MUTATION_UNCHECKED, MUTATION_UNCHECKED].map(type => ({ type, run: RUN })))

    expect(turnOver(world, artifact).outcomes).toEqual([{ ...recorded, added: 0, uncheckedAdded: 0 }])
    expect(world.mutations.uncheckedRecords()).toEqual(unchecked)
  })

  it('an artifact of contract 1 is read and raises no alarm', () => {
    const world = bench()
    const artifact = JSON.stringify({ contract: 1, head: HEAD, unchecked: 3, survivors: [SURVIVOR] })

    expect(turnOver(world, artifact)).toEqual({ outcomes: [{ kind: 'recorded', pr: 70, survivors: 1, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 3 }], alarms: [], transactions: 1 })
    expect(world.mutations.openRecords()).toEqual([OPEN])
    expect(world.mutations.uncheckedRecords()).toEqual([])
  })

  it('an unchecked mutation is not among the open records a pack is made from', () => {
    const world = bench()
    turnOver(world, survivorsText(HEAD, [UNTESTED], [SURVIVOR]))

    expect(world.mutations.openRecords()).toEqual([OPEN])
    expect(world.mutations.record(mutationIdOf(UNTESTED))?.state).toBe('unchecked')
  })
})

describe('the outcome of an unchecked mutation', () => {
  const PLACED = { ...UNTESTED, card: MERGED.card, pr: MERGED.pr, release: RELEASE, module: 'quality' }
  const ID = mutationIdOf(UNTESTED)
  const headOf = (run: number): string => String(run).padStart(40, '0')
  const OUTCOMES = {
    open: ({ mutations }: Bench, run: number) => mutations.survived(TS, ACTOR, headOf(run), PLACED, run),
    killed: ({ mutations }: Bench, run: number) => mutations.killed(TS, ACTOR, headOf(run), ID, run),
    gone: ({ mutations }: Bench, run: number) => mutations.gone(TS, ACTOR, headOf(run), ID, run),
  }
  const leftUnchecked = ({ mutations }: Bench, run: number): boolean => mutations.unchecked(TS, ACTOR, headOf(run), PLACED, run)

  it('an unchecked record becomes open, killed or gone by a newer run and is never undone by an older one', () => {
    for (const [state, reach] of Object.entries(OUTCOMES)) {
      const world = bench()
      const standing = (): unknown => {
        world.fold()
        const { state: now, reason } = world.mutations.record(ID)!
        return { now, reason }
      }
      leftUnchecked(world, RUN)
      reach(world, OLDER_RUN)
      expect(standing()).toEqual({ now: 'unchecked', reason: NO_TEST })
      reach(world, NEWER_RUN)
      expect(standing()).toEqual({ now: state, reason: null })
      leftUnchecked(world, RUN - 2)
      expect(standing()).toEqual({ now: state, reason: null })
    }
  })

  it('a newer run that left a mutation unchecked opens a closed record as unchecked and leaves a survivor open', () => {
    for (const [state, reach] of Object.entries(OUTCOMES)) {
      const world = bench()
      leftUnchecked(world, OLDER_RUN)
      reach(world, RUN)
      leftUnchecked(world, NEWER_RUN)
      world.fold()

      expect(world.mutations.record(ID)?.state).toBe(state === 'open' ? 'open' : 'unchecked')
    }
  })
})

describe('a bus made before the unchecked mutations', () => {
  it('a bus of the version before gets the column and keeps its records', () => {
    const { store, mutations, fold } = bench()
    mutations.survived(TS, ACTOR, HEAD, { ...SURVIVOR, card: MERGED.card, pr: MERGED.pr, release: RELEASE, module: 'quality' })
    fold()
    const tables = store.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'mutation_records%'`).all().map(row => String(row.name))
    for (const table of tables) {
      for (const column of COLUMNS_OF_THE_UNCHECKED)
        store.db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`)
    }
    expect(() => mutations.openRecords()).toThrow('no such column: reason')

    const startedAgain = bench(store.db)
    expect(startedAgain.mutations.openRecords()).toEqual([OPEN])
    turnOver(startedAgain, survivorsText(HEAD, [UNTESTED], []))
    expect(startedAgain.mutations.openRecords()).toEqual([OPEN])
    expect(startedAgain.mutations.uncheckedRecords()).toMatchObject([{ file: UNTESTED.file, reason: NO_TEST }])
  })
})
