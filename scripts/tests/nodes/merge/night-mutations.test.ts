import type { NightMutant, NightOfRun, NightReport, NightUnchecked, SurvivingMutant } from '../../../ci/mutants/survivors.js'
import type { MutationRepository } from '../../../core/repositories/mutation-repository.js'
import type { MutationSurvivorsParts, NightRuns, SurvivorsOutcome, SurvivorsWatch } from '../../../nodes/merge/mutation-survivors.js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { NIGHT_ARTIFACT, NIGHT_FILE, nightOfRun, nightText } from '../../../ci/mutants/survivors.js'
import { BOARD_ALARM, COMMAND_EXECUTED, MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { mutationIdOf } from '../../../core/quality/mutation-record.js'
import { MUTATION_FOLDS, mutationRowsOf } from '../../../core/quality/mutation-rows.js'
import { mutationRepositoryOf } from '../../../core/repositories/mutation-repository.js'
import { finishedNights, MUTATION_SURVIVORS_ACTOR, MutationSurvivorsWatch, NAMED_BY_A_NIGHT_FIRST, nightReadDraft, NIGHTS_ASKED_IN_A_TURN, NIGHTS_LISTED_EVERY_MS, survivorsLine, unreadAlarm } from '../../../nodes/merge/mutation-survivors.js'
import { InMemoryCi } from '../../../ports/ci-reading.js'
import { BusFakeStore } from '../../bus/bus-fake.js'

const START_MS = Date.parse('2026-12-26T10:00:00.000Z')
const PR_HEAD = 'a'.repeat(40)
const PR = 70
const OTHER_PR = 80
const UNKNOWN_PR = 90
const OWNERS: Record<number, { card: number, release: string }> = { [PR]: { card: 7, release: 'factory-0.53.0' }, [OTHER_PR]: { card: 8, release: 'factory-0.52.0' } }
const PR_RUN = 41
const NIGHT = 50
const NEXT_NIGHT = 51
const LAST_NIGHT = 52
const NO_TIME = 'the time of the run ended before it was judged'
const NO_TEST = 'no test loads its file'
const MODULES = { quality: ['scripts/ci/a.ts'] }

const mutantOf = (file: string): SurvivingMutant => ({ file: `scripts/ci/${file}.ts`, line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)' })
const A = mutantOf('a')
const B = mutantOf('b')
const C = mutantOf('c')
const D = mutantOf('d')
const inPull = (mutant: SurvivingMutant, pr = PR): NightMutant => ({ ...mutant, pr })
const left = (mutant: SurvivingMutant, reason = NO_TIME, pr = PR): NightUnchecked => ({ ...mutant, pr, reason, nights: 1 })
const headOf = (run: number): string => String(run).padStart(40, '0')
const nightOf = (run: number, found: Partial<NightReport>): NightOfRun => ({ kind: 'read', head: headOf(run), taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found })
const NONE_WRITTEN = { killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

const stores: BusFakeStore[] = []

afterEach(() => {
  for (const store of stores.splice(0))
    store.db.close()
})

interface Bench {
  nights: Record<number, NightOfRun>
  asked: number[]
  listed: () => number
  mutations: MutationRepository
  uncheckedOfPull: (...mutants: SurvivingMutant[]) => void
  started: (change?: Partial<MutationSurvivorsParts>, nights?: Partial<NightRuns>) => SurvivorsWatch
  turn: (watch: SurvivorsWatch) => SurvivorsOutcome[]
  pass: (ms: number) => void
  stateOf: (mutant: SurvivingMutant) => string | null
  eventsOf: (...types: string[]) => { type: string, cardId: number | null, pr: number | null, payload: Record<string, unknown> }[]
}

function bench(nights: Record<number, NightOfRun>): Bench {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  stores.push(store)
  const asked: number[] = []
  let nowMs = START_MS
  let listed = 0
  const ts = (): string => new Date(nowMs).toISOString()
  const mutations = mutationRepositoryOf(store.db, { appendEvent: (_db, event) => store.append(event), rows: mutationRowsOf })
  const fold = (): void => expect(store.reduce('pending', { folds: [MUTATION_FOLDS, { [BOARD_ALARM]: () => {}, [COMMAND_EXECUTED]: () => {} }], incremental: [] }).rejected).toBe(0)
  const eventsOf: Bench['eventsOf'] = (...types) => store.db.prepare('SELECT type, card_id, pr, payload FROM events ORDER BY id').all().filter(({ type }) => types.includes(String(type))).map(({ type, card_id: cardId, pr, payload }) => ({ type: String(type), cardId: cardId as number | null, pr: pr as number | null, payload: JSON.parse(String(payload)) as Record<string, unknown> }))
  return {
    nights,
    asked,
    listed: () => listed,
    mutations,
    eventsOf,
    uncheckedOfPull: (...mutants) => {
      for (const mutant of mutants)
        mutations.unchecked(ts(), MUTATION_SURVIVORS_ACTOR, PR_HEAD, { ...mutant, ...OWNERS[PR]!, pr: PR, module: null, reason: NO_TIME }, PR_RUN)
      fold()
    },
    started: (change = {}, ofNights = {}) => new MutationSurvivorsWatch({
      packs: { judged: () => {}, withoutARun: () => {}, unread: () => {} },
      on: () => true,
      merged: () => [],
      runOn: () => ({ kind: 'no-job' }),
      artifactOf: () => ({ kind: 'later', why: 'no head here' }),
      mutations,
      together: (work) => {
        store.db.exec('BEGIN')
        try {
          work()
          store.db.exec('COMMIT')
        }
        catch (error) {
          store.db.exec('ROLLBACK')
          throw error
        }
      },
      releaseOf: () => null,
      modules: () => MODULES,
      alarms: {
        told: () => new Set(eventsOf(BOARD_ALARM).map(({ payload }) => String(payload.ref))),
        tell: (source, why) => void store.append(unreadAlarm(source, why, ts())),
      },
      nights: {
        finished: () => {
          listed += 1
          return { kind: 'read', value: Object.keys(nights).map(Number).reverse() }
        },
        reportOf: (run) => {
          asked.push(run)
          return nights[run]!
        },
        read: () => new Set(eventsOf(COMMAND_EXECUTED).map(({ payload }) => Number(payload.run))),
        markRead: (run, head) => void store.append(nightReadDraft(run, head, ts())),
        ownerOf: pr => OWNERS[pr] ?? null,
        ...ofNights,
      },
      clock: () => new Date(nowMs),
      ...change,
    }),
    turn: (watch) => {
      const outcomes = watch.watch()
      fold()
      return outcomes
    },
    pass: (ms) => {
      nowMs += ms
    },
    stateOf: mutant => mutations.record(mutationIdOf(mutant))?.state ?? null,
  }
}

const OF_MUTATIONS = [MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_GONE, MUTATION_UNCHECKED]

describe('the outcomes of the night runs', () => {
  it('the outcomes of a night close the unchecked records of the bus', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { killed: [inPull(A)], survivors: [inPull(B)], gone: [inPull(C)], unchecked: [left(D, NO_TEST)] }) })
    world.uncheckedOfPull(A, B, C, D)

    expect(world.turn(world.started())).toEqual([{ kind: 'night', run: NIGHT, killed: 1, survived: 1, gone: 1, unchecked: 1, unowned: [] }])
    expect([A, B, C, D].map(world.stateOf)).toEqual(['killed', 'open', 'gone', 'unchecked'])
    expect(world.mutations.uncheckedRecords()).toMatchObject([{ file: D.file, reason: NO_TEST }])
  })

  it('two nights that ended while the bus was off are both read, the oldest first', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { killed: [inPull(A)], unchecked: [left(B)] }), [NEXT_NIGHT]: nightOf(NEXT_NIGHT, { killed: [inPull(B)] }) })
    world.uncheckedOfPull(A, B)

    expect(world.turn(world.started())).toMatchObject([{ kind: 'night', run: NIGHT, killed: 1 }, { kind: 'night', run: NEXT_NIGHT, killed: 1 }])
    expect(world.asked).toEqual([NIGHT, NEXT_NIGHT])
    expect([A, B].map(world.stateOf)).toEqual(['killed', 'killed'])
    expect(world.turn(world.started())).toEqual([])
    expect(world.asked).toEqual([NIGHT, NEXT_NIGHT])
  })

  it('a mutation that stays unchecked with the same reason writes no event', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { unchecked: [left(A), left(B)] }), [NEXT_NIGHT]: nightOf(NEXT_NIGHT, { unchecked: [left(A), left(B)] }) })
    world.uncheckedOfPull(A)

    expect(world.turn(world.started())).toEqual([{ ...NONE_WRITTEN, kind: 'night', run: NIGHT, unchecked: 1 }, { ...NONE_WRITTEN, kind: 'night', run: NEXT_NIGHT }])
    expect(world.eventsOf(MUTATION_UNCHECKED).map(({ payload }) => payload.file)).toEqual([A.file, B.file])
    expect(world.turn(world.started())).toEqual([])
    expect(world.asked).toEqual([NIGHT, NEXT_NIGHT])
  })

  it('a new reason and a reason that returns are written when the nights ran on one main head', () => {
    const head = headOf(NIGHT)
    const world = bench({})
    const nightLeaves = (run: number, reason: string): unknown => {
      world.nights[run] = nightOf(run, { head, unchecked: [left(A, reason)] })
      const outcomes = world.turn(world.started())
      return [outcomes, world.mutations.record(mutationIdOf(A))?.reason]
    }

    for (const [run, reason] of [[NIGHT, NO_TIME], [NEXT_NIGHT, NO_TEST], [LAST_NIGHT, NO_TIME]] as const)
      expect(nightLeaves(run, reason)).toEqual([[{ ...NONE_WRITTEN, kind: 'night', run, unchecked: 1 }], reason])
    expect(world.eventsOf(MUTATION_UNCHECKED).map(({ payload }) => payload.reason)).toEqual([NO_TIME, NO_TEST, NO_TIME])
  })

  it.each([
    ['killed', 'killed', 'killed'],
    ['gone', 'gone', 'gone'],
    ['survived', 'survivors', 'open'],
  ] as const)('an outcome %s that changes and comes back on one main head is written again', (counted, named, state) => {
    const head = headOf(NIGHT)
    const other = named === 'survivors' ? 'killed' : 'survivors'
    const world = bench({
      [NIGHT]: nightOf(NIGHT, { head, [named]: [inPull(A)] }),
      [NEXT_NIGHT]: nightOf(NEXT_NIGHT, { head, [other]: [inPull(A)] }),
      [LAST_NIGHT]: nightOf(LAST_NIGHT, { head, [named]: [inPull(A)] }),
    })

    expect(world.turn(world.started())).toMatchObject([{ [counted]: 1 }, { [counted]: 0 }, { [counted]: 1 }])
    expect(world.stateOf(A)).toBe(state)
  })

  it('a mutation known to survive is not written as unchecked', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { survivors: [inPull(A)] }), [NEXT_NIGHT]: nightOf(NEXT_NIGHT, { unchecked: [left(A)] }) })

    world.turn(world.started())
    expect(world.eventsOf(...OF_MUTATIONS).map(({ type }) => type)).toEqual([MUTATION_SURVIVED])
    expect(world.stateOf(A)).toBe('open')
  })

  it('a mutation with no record gets it with the card, the release and the module first, and then its outcome', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { killed: [inPull(A, OTHER_PR)], gone: [inPull(B, OTHER_PR)], survivors: [inPull(C, OTHER_PR)] }) })

    expect(world.turn(world.started())).toEqual([{ kind: 'night', run: NIGHT, killed: 1, survived: 1, gone: 1, unchecked: 0, unowned: [] }])
    expect(world.eventsOf(...OF_MUTATIONS).map(({ type }) => type)).toEqual([MUTATION_SURVIVED, MUTATION_UNCHECKED, MUTATION_KILLED, MUTATION_UNCHECKED, MUTATION_GONE])
    expect(world.eventsOf(MUTATION_UNCHECKED)[0]).toMatchObject({ cardId: 8, pr: OTHER_PR, payload: { reason: NAMED_BY_A_NIGHT_FIRST, module: 'quality', release: 'factory-0.52.0', run: NIGHT } })
    expect([A, B, C].map(world.stateOf)).toEqual(['killed', 'gone', 'open'])
  })

  it('one mutation named for two pull requests is written once', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { killed: [inPull(A), inPull(A, OTHER_PR)] }) })

    expect(world.turn(world.started())).toMatchObject([{ killed: 1 }])
    expect(world.eventsOf(...OF_MUTATIONS)).toHaveLength(2)
  })
})

describe('a pull request the bus knows no card of', () => {
  it('is named and raises one alarm over all nights, and does not stop the others', () => {
    const unknown = { killed: [inPull(A, UNKNOWN_PR), inPull(B, UNKNOWN_PR), inPull(C)] }
    const world = bench({ [NIGHT]: nightOf(NIGHT, unknown), [NEXT_NIGHT]: nightOf(NEXT_NIGHT, { unchecked: [left(D, NO_TIME, UNKNOWN_PR)] }) })
    const outcomes = world.turn(world.started())

    expect(outcomes).toMatchObject([{ kind: 'night', killed: 1, unowned: [UNKNOWN_PR] }, { kind: 'night', unchecked: 0, unowned: [UNKNOWN_PR] }])
    expect(survivorsLine(outcomes[0]!)).toContain(`the bus knows no card of #${UNKNOWN_PR}`)
    expect([A, B, C].map(world.stateOf)).toEqual([null, null, 'killed'])
    expect(world.eventsOf(BOARD_ALARM).map(({ payload }) => payload.ref)).toEqual([`no-card:${UNKNOWN_PR}`])
  })

  it('needs no card for a mutation that has its record', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { killed: [inPull(A, UNKNOWN_PR)], survivors: [inPull(B, UNKNOWN_PR)] }) })
    world.uncheckedOfPull(A, B)

    expect(world.turn(world.started())).toMatchObject([{ killed: 1, survived: 1, unowned: [] }])
    expect(world.mutations.record(mutationIdOf(B))).toMatchObject({ state: 'open', card: 7, pr: PR })
    expect(world.eventsOf(BOARD_ALARM)).toEqual([])
  })
})

describe('a night that is not read', () => {
  it('is told once when its artifact can never be read, after a restart too, and the next night is read', () => {
    const world = bench({ [NIGHT]: { kind: 'unread', why: 'it was refused' }, [NEXT_NIGHT]: nightOf(NEXT_NIGHT, {}) })

    expect(world.turn(world.started())).toEqual([{ kind: 'night-unread', run: NIGHT, why: 'it was refused' }, { ...NONE_WRITTEN, kind: 'night', run: NEXT_NIGHT }])
    expect(world.turn(world.started())).toEqual([])
    expect(world.eventsOf(BOARD_ALARM).map(({ payload }) => payload)).toMatchObject([{ ref: `night:${NIGHT}`, detail: `night run ${NIGHT}: it was refused` }])
  })

  it('is asked again when GitHub refused it for now, and raises no alarm', () => {
    const world = bench({ [NIGHT]: { kind: 'later', why: 'rate limit' } })
    const watch = world.started()

    expect(world.turn(watch)).toEqual([{ kind: 'night-later', run: NIGHT, why: 'rate limit' }])
    world.nights[NIGHT] = nightOf(NIGHT, { killed: [inPull(A)] })
    expect(world.turn(watch)).toMatchObject([{ kind: 'night', killed: 1 }])
    expect(world.eventsOf(BOARD_ALARM)).toEqual([])
  })

  it('leaves nothing behind when its transaction fails, and is written whole on a later turn', () => {
    const world = bench({ [NIGHT]: nightOf(NIGHT, { killed: [inPull(A)] }) })
    const falling = world.started({}, { markRead: () => {
      throw new Error('the bus is locked')
    } })

    expect(world.turn(falling)).toEqual([{ kind: 'night-later', run: NIGHT, why: 'the bus is locked' }])
    expect(world.eventsOf(...OF_MUTATIONS)).toEqual([])
    expect(world.turn(world.started())).toMatchObject([{ kind: 'night', killed: 1 }])
    expect(world.stateOf(A)).toBe('killed')
  })

  it('throws nothing out of the step when the list of the nights is refused or falls', () => {
    const world = bench({})
    const refused = world.started({}, { finished: () => ({ kind: 'failed', reason: 'gh timed out', cause: 'timeout' }) })
    const falling = world.started({}, { finished: () => {
      throw new Error('gh is gone')
    } })

    expect(refused.watch()).toEqual([{ kind: 'nights-later', why: 'gh timed out' }])
    expect(falling.watch()).toEqual([{ kind: 'nights-later', why: 'gh is gone' }])
  })
})

describe('what one turn asks GitHub', () => {
  it('a few nights in a turn, the never asked before the ones asked already, with one list for many turns', () => {
    const runs = Array.from({ length: NIGHTS_ASKED_IN_A_TURN + 2 }, (_, at) => at + 1)
    const world = bench(Object.fromEntries(runs.map(run => [run, { kind: 'later', why: 'rate limit' } as const])))
    const watch = world.started()

    world.turn(watch)
    expect(world.asked.splice(0)).toEqual([1, 2, 3, 4, 5])
    world.turn(watch)
    expect(world.asked).toEqual([6, 7, 1, 2, 3])
    expect(world.listed()).toBe(1)
  })

  it('a night that ends while the bus runs is found by the next list', () => {
    const world = bench({})
    const watch = world.started()
    world.turn(watch)
    world.nights[NIGHT] = nightOf(NIGHT, {})

    expect(world.turn(watch)).toEqual([])
    world.pass(NIGHTS_LISTED_EVERY_MS)
    expect(world.turn(watch)).toMatchObject([{ kind: 'night', run: NIGHT }])
  })

  it('lists each run on main once, and no artifact of a fork or a branch', () => {
    const stored = (id: number, run: number, fromMain = true): { id: number, run: number, head: string, createdAt: string, fromMain: boolean } => ({ id, run, head: headOf(run), createdAt: '', fromMain })
    const ci = new InMemoryCi({ stored: { [NIGHT_ARTIFACT]: [stored(1, NIGHT), stored(2, NIGHT), stored(3, NEXT_NIGHT), stored(4, 52, false)] } })

    expect(finishedNights(ci)).toEqual({ kind: 'read', value: [NEXT_NIGHT, NIGHT] })
    const failed = { kind: 'failed', reason: 'gh timed out', cause: 'timeout' } as const
    expect(finishedNights({ artifactsStored: () => failed })).toEqual(failed)
  })
})

describe('the artifact of a night', () => {
  it('goes from its text to the bus through the parser the night itself reads with', () => {
    const { kind: _kind, ...report } = nightOf(NIGHT, { killed: [inPull(A)], unchecked: [left(B)] }) as { kind: 'read' } & NightReport
    const world = bench({ [NIGHT]: nightOfRun((_run, { dir }) => {
      writeFileSync(path.join(dir, NIGHT_FILE), nightText(report))
      return { done: true }
    }, NIGHT) })

    expect(world.turn(world.started())).toMatchObject([{ kind: 'night', killed: 1, unchecked: 1 }])
  })

  it('has a line for every way it can end', () => {
    expect(survivorsLine({ kind: 'night', run: NIGHT, killed: 1, survived: 2, gone: 3, unchecked: 4, unowned: [] })).toBe(`mutations: night run ${NIGHT} is read: 1 killed, 2 survived, 3 gone, 4 unchecked that are new to the bus or have a new reason`)
    expect(survivorsLine({ kind: 'nights-later', why: 'rate limit' })).toBe('mutations: the night runs are asked again on a later turn: rate limit')
    expect(survivorsLine({ kind: 'night-later', run: NIGHT, why: 'rate limit' })).toBe(`mutations: night run ${NIGHT} is asked again on a later turn: rate limit`)
    expect(survivorsLine({ kind: 'night-unread', run: NIGHT, why: 'refused' })).toBe(`mutations: the outcomes of night run ${NIGHT} are not known and not asked again: refused`)
  })
})
