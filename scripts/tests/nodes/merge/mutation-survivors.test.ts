import type { SurvivingMutant, SurvivorsOfRun } from '../../../ci/mutants/survivors.js'
import type { MergedHead, MutationsRun, MutationSurvivorsParts, SurvivorsOutcome, SurvivorsWatch } from '../../../nodes/merge/mutation-survivors.js'
import type { CiRead, CiWorld, PullRequestWorkflow, ReleaseRun, RunJob } from '../../../ports/ci-reading.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { MUTATIONS_JOB } from '../../../ci/mutants/survivors.js'
import { BOARD_ALARM, MUTATION_SURVIVED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { mutationIdOf } from '../../../core/quality/mutation-record.js'
import { MUTATION_FOLDS, mutationRowsOf } from '../../../core/quality/mutation-rows.js'
import { mutationRepositoryOf } from '../../../core/repositories/mutation-repository.js'
import { HEADS_ASKED_IN_A_TURN, moduleOfFile, MUTATION_SURVIVORS_ACTOR, MUTATIONS_UNREAD, mutationsRunOn, MutationSurvivorsWatch, survivorsLine, unreadAlarm } from '../../../nodes/merge/mutation-survivors.js'
import { CI_WORKFLOW, InMemoryCi, MUTATIONS_WORKFLOW } from '../../../ports/ci-reading.js'
import { BusFakeStore } from '../../bus/bus-fake.js'

const TS = '2026-12-24T10:00:00.000Z'
const LATER_TS = '2026-12-24T11:00:00.000Z'
const HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const RUN = 42
const CI_RUN = 41
const MERGED: MergedHead = { pr: 70, card: 7, head: HEAD }
const NEXT_MERGED: MergedHead = { pr: 80, card: 8, head: NEXT_HEAD }
const SURVIVOR: SurvivingMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)' }
const UNOWNED: SurvivingMutant = { ...SURVIVOR, file: 'scripts/ci/unowned.ts' }
const RELEASE = 'factory-0.53.0'
const ENDED: MutationsRun = { kind: 'ended', run: RUN }
const readOf = (survivors: SurvivingMutant[]): SurvivorsOfRun => ({ kind: 'read', survivors, unchecked: [], unnamed: 0 })
const READ = readOf([SURVIVOR, UNOWNED])
const NONE_UNCHECKED = { unchecked: 0, unnamed: 0, uncheckedAdded: 0 }
const prOf = (outcome: SurvivorsOutcome): number | null => 'pr' in outcome ? outcome.pr : null

const stores: BusFakeStore[] = []

afterEach(() => {
  for (const store of stores.splice(0))
    store.db.close()
})

interface World {
  merged: MergedHead[]
  runs: Record<string, MutationsRun>
  artifacts: Record<string, SurvivorsOfRun>
}

interface Bench {
  world: World
  store: BusFakeStore
  asked: string[]
  transactions: () => number
  started: () => SurvivorsWatch
  openRecords: () => ReturnType<ReturnType<typeof mutationRowsOf>['openRecords']>
  rowsOf: (type: string) => Record<string, unknown>[]
  kill: (survivor: SurvivingMutant) => void
}

function bench(world: World, change: Partial<MutationSurvivorsParts> = {}): Bench {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  stores.push(store)
  const asked: string[] = []
  let transactions = 0
  const mutations = mutationRepositoryOf(store.db, { appendEvent: (_db, event) => store.append(event), rows: mutationRowsOf })
  const rowsOf = (type: string): Record<string, unknown>[] => store.db.prepare('SELECT actor, card_id, pr, head, payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }))
  const fold = (): void => {
    expect(store.reduce('pending', { folds: [MUTATION_FOLDS, { [BOARD_ALARM]: () => {} }], incremental: [] }).rejected).toBe(0)
  }
  return {
    world,
    store,
    asked,
    transactions: () => transactions,
    rowsOf,
    openRecords: () => {
      fold()
      return mutationRowsOf(store.db).openRecords()
    },
    kill: (survivor) => {
      mutations.killed(LATER_TS, 'worker:ci:test', NEXT_HEAD, mutationIdOf(survivor), RUN + 1)
      fold()
    },
    started: () => new MutationSurvivorsWatch({
      on: () => true,
      merged: () => world.merged,
      runOn: (head) => {
        asked.push(head)
        return world.runs[head] ?? { kind: 'no-job' }
      },
      artifactOf: (run, head) => {
        expect(run).toBe(RUN)
        return world.artifacts[head]!
      },
      mutations,
      together: (work) => {
        transactions += 1
        work()
      },
      releaseOf: card => card === MERGED.card ? RELEASE : null,
      modules: () => ({ quality: [SURVIVOR.file], ports: ['scripts/ports/gh.ts'] }),
      alarms: {
        told: () => new Set(rowsOf(BOARD_ALARM).map(({ payload }) => String((payload as { ref: string }).ref))),
        tell: (source, why) => void store.append(unreadAlarm(source, why, TS)),
      },
      nights: { finished: () => ({ kind: 'read', value: [] }), reportOf: () => ({ kind: 'later', why: 'no night here' }), read: () => new Set(), markRead: () => {}, ownerOf: () => null },
      clock: () => new Date(TS),
      ...change,
    }),
  }
}

function mergedWithArtifact(): World {
  return { merged: [MERGED], runs: { [HEAD]: ENDED }, artifacts: { [HEAD]: READ } }
}

describe('the survivors of a merged pull request', () => {
  it('each survivor becomes a record with the card, the release and the module of its file, and an unknown one is null', () => {
    const { started, openRecords, transactions, rowsOf } = bench(mergedWithArtifact())

    expect(started().watch()).toEqual([{ kind: 'recorded', pr: 70, survivors: 2, added: 2, ...NONE_UNCHECKED }])
    expect(openRecords()).toEqual([
      { contract: 2, ...SURVIVOR, card: 7, pr: 70, release: RELEASE, module: 'quality', state: 'open', reason: null },
      { contract: 2, ...UNOWNED, card: 7, pr: 70, release: RELEASE, module: null, state: 'open', reason: null },
    ])
    expect(rowsOf(MUTATION_SURVIVED).map(({ actor, head }) => [actor, head])).toEqual([[MUTATION_SURVIVORS_ACTOR, HEAD], [MUTATION_SURVIVORS_ACTOR, HEAD]])
    expect(transactions()).toBe(1)
  })

  it('a run that ends after the merge still records its survivors', () => {
    const { world, started, openRecords } = bench({ ...mergedWithArtifact(), runs: { [HEAD]: { kind: 'going' } } })
    const watch = started()

    expect(watch.watch()).toEqual([{ kind: 'going', pr: 70 }])
    expect(openRecords()).toEqual([])
    world.runs[HEAD] = ENDED
    expect(watch.watch()).toMatchObject([{ kind: 'recorded', added: 2 }])
    expect(openRecords()).toHaveLength(2)
  })

  it('the same survivor twice makes one record', () => {
    const { world, started, openRecords } = bench({ merged: [MERGED, NEXT_MERGED], runs: { [HEAD]: ENDED, [NEXT_HEAD]: ENDED }, artifacts: { [HEAD]: readOf([SURVIVOR]), [NEXT_HEAD]: readOf([{ ...SURVIVOR, line: 9 }]) } })

    expect(started().watch().map(prOf)).toEqual([80, 70])
    expect(openRecords()).toHaveLength(1)
    world.merged = [MERGED]
    expect(started().watch()).toEqual([{ kind: 'recorded', pr: 70, survivors: 1, added: 0, ...NONE_UNCHECKED }])
    expect(openRecords()).toHaveLength(1)
  })

  it('a restart that reads the artifact again adds nothing and does not open a record closed since', () => {
    const { started, openRecords, kill } = bench(mergedWithArtifact())
    started().watch()
    openRecords()
    kill(SURVIVOR)

    expect(started().watch()).toMatchObject([{ added: 0 }])
    expect(openRecords().map(({ file }) => file)).toEqual([UNOWNED.file])
  })

  it('an artifact that was read, an empty one and a run with no job are asked for once', () => {
    const { world, started, asked, transactions } = bench({ merged: [MERGED, NEXT_MERGED], runs: { [HEAD]: ENDED }, artifacts: { [HEAD]: readOf([]) } })
    const watch = started()

    expect(watch.watch()).toEqual([{ kind: 'no-job', pr: 80 }, { kind: 'recorded', pr: 70, survivors: 0, added: 0, ...NONE_UNCHECKED }])
    expect(watch.watch()).toEqual([])
    expect(asked).toHaveLength(world.merged.length)
    expect(transactions()).toBe(0)
  })

  it('an artifact that cannot be read is told once with its reason, with no card and no pull request in the columns, after a restart too', () => {
    const { started, rowsOf, asked } = bench({ ...mergedWithArtifact(), artifacts: { [HEAD]: { kind: 'unread', why: 'it was refused' } } })
    const watch = started()

    expect(watch.watch()).toEqual([{ kind: 'unread', pr: 70, why: 'it was refused' }])
    expect(watch.watch()).toEqual([])
    expect(started().watch()).toEqual([])
    expect(asked).toEqual([HEAD])
    expect(rowsOf(BOARD_ALARM)).toEqual([{ actor: MUTATION_SURVIVORS_ACTOR, card_id: null, pr: null, head: null, payload: { reason: MUTATIONS_UNREAD, ref: `70:${HEAD}`, detail: 'pull request #70 of card #7: it was refused' } }])
  })

  it('a reading GitHub refused for now, and one that throws, are asked again and tell nothing', () => {
    const { world, started, rowsOf } = bench({ ...mergedWithArtifact(), artifacts: { [HEAD]: { kind: 'later', why: 'rate limit' } } })
    const watch = started()

    expect(watch.watch()).toEqual([{ kind: 'later', pr: 70, why: 'rate limit' }])
    world.runs[HEAD] = { kind: 'later', why: 'timed out' }
    expect(watch.watch()).toEqual([{ kind: 'later', pr: 70, why: 'timed out' }])
    expect(rowsOf(BOARD_ALARM)).toEqual([])
    const { started: falling } = bench(mergedWithArtifact(), { together: () => {
      throw new Error('the bus is locked')
    } })
    expect(falling().watch()).toEqual([{ kind: 'later', pr: 70, why: 'the bus is locked' }])
  })

  it('asks for a few heads in a turn, the never asked before the ones still going', () => {
    const merged = Array.from({ length: HEADS_ASKED_IN_A_TURN + 2 }, (_, at): MergedHead => ({ pr: at + 1, card: at + 1, head: String(at + 1).repeat(40) }))
    const { started } = bench({ merged, runs: Object.fromEntries(merged.map(({ head }) => [head, { kind: 'going' }])), artifacts: {} })
    const watch = started()

    expect(watch.watch().map(prOf)).toEqual([7, 6, 5, 4, 3])
    expect(watch.watch().map(prOf)).toEqual([2, 1, 7, 6, 5])
  })

  it('mutations that are off ask GitHub nothing', () => {
    let on = false
    let nightsListed = 0
    const finished = (): CiRead<number[]> => {
      nightsListed += 1
      return { kind: 'read', value: [] }
    }
    const nights: MutationSurvivorsParts['nights'] = { finished, reportOf: () => ({ kind: 'later', why: 'no night here' }), read: () => new Set(), markRead: () => {}, ownerOf: () => null }
    const { started, asked } = bench(mergedWithArtifact(), { on: () => on, nights })
    const watch = started()

    expect(watch.watch()).toEqual([])
    expect([asked, nightsListed]).toEqual([[], 0])
    on = true
    expect(watch.watch()).toMatchObject([{ kind: 'recorded', pr: 70 }])
    expect([asked, nightsListed]).toEqual([[HEAD], 1])
  })
})

describe('the mutations job of a run', () => {
  const runOf = (databaseId: number, status: string): Record<string, ReleaseRun> => ({ [HEAD]: { databaseId, status, conclusion: null } })
  const run = (status: string): CiWorld['pullRequestRuns'] => ({ [CI_WORKFLOW]: runOf(RUN, status) })
  const both = (ci: string, mutations: string): CiWorld['pullRequestRuns'] => ({ [CI_WORKFLOW]: runOf(CI_RUN, ci), [MUTATIONS_WORKFLOW]: runOf(RUN, mutations) })
  const job = (conclusion: string, name = MUTATIONS_JOB): RunJob => ({ name, conclusion, startedAt: '', completedAt: '' })
  const readOn = (world: CiWorld): MutationsRun => mutationsRunOn(new InMemoryCi(world), HEAD)

  it('has ended once it has a conclusion, red or green, while the rest of the run still goes', () => {
    for (const conclusion of ['success', 'failure', 'cancelled'])
      expect(readOn({ pullRequestRuns: run('in_progress'), jobs: { [RUN]: [job(conclusion)] } })).toEqual(ENDED)
  })

  it('is going while it has no conclusion, and while a run still going does not list it', () => {
    expect(readOn({ pullRequestRuns: run('in_progress'), jobs: { [RUN]: [job('')] } })).toEqual({ kind: 'going' })
    expect(readOn({ pullRequestRuns: run('queued'), jobs: { [RUN]: [job('success', 'lint')] } })).toEqual({ kind: 'going' })
  })

  it('is absent where the head has no run, the ended run does not list it or the lane skipped it', () => {
    expect(readOn({})).toEqual({ kind: 'no-job' })
    expect(readOn({ pullRequestRuns: run('completed'), jobs: { [RUN]: [job('success', 'lint')] } })).toEqual({ kind: 'no-job' })
    expect(readOn({ pullRequestRuns: run('completed'), jobs: { [RUN]: [job('skipped')] } })).toEqual({ kind: 'no-job' })
  })

  it('a run of CI without the job leads to the run of the workflow Mutations', () => {
    const lint = [job('success', 'lint')]

    expect(readOn({ pullRequestRuns: { [MUTATIONS_WORKFLOW]: runOf(RUN, 'completed') }, jobs: { [RUN]: [job('failure')] } })).toEqual(ENDED)
    for (const status of ['completed', 'in_progress'])
      expect(readOn({ pullRequestRuns: both(status, 'completed'), jobs: { [CI_RUN]: lint, [RUN]: [job('success')] } })).toEqual(ENDED)
    expect(readOn({ pullRequestRuns: both('completed', 'in_progress'), jobs: { [CI_RUN]: lint, [RUN]: [job('')] } })).toEqual({ kind: 'going' })
    expect(readOn({ pullRequestRuns: both('completed', 'queued'), jobs: { [CI_RUN]: lint } })).toEqual({ kind: 'going' })
    expect(readOn({ pullRequestRuns: both('completed', 'completed'), jobs: { [CI_RUN]: lint, [RUN]: [job('skipped')] } })).toEqual({ kind: 'no-job' })
    expect(readOn({ pullRequestRuns: both('completed', 'completed'), jobs: { [CI_RUN]: lint, [RUN]: lint } })).toEqual({ kind: 'no-job' })
    expect(readOn({ pullRequestRuns: both('in_progress', 'completed'), jobs: { [CI_RUN]: lint, [RUN]: lint } })).toEqual({ kind: 'going' })
  })

  it('a job that CI lists, a skipped one too, does not lead to the workflow Mutations', () => {
    const jobs = (conclusion: string): CiWorld['jobs'] => ({ [CI_RUN]: [job(conclusion)], [RUN]: [job('success')] })

    expect(readOn({ pullRequestRuns: both('completed', 'completed'), jobs: jobs('skipped') })).toEqual({ kind: 'no-job' })
    expect(readOn({ pullRequestRuns: both('in_progress', 'completed'), jobs: jobs('') })).toEqual({ kind: 'going' })
    expect(readOn({ pullRequestRuns: both('completed', 'completed'), jobs: jobs('success') })).toEqual({ kind: 'ended', run: CI_RUN })
  })

  it('is asked again later when the run or its jobs could not be read', () => {
    const failed = { kind: 'failed', reason: 'gh timed out', cause: 'timeout' } as const
    const jobsOfRun = (): typeof failed => failed

    expect(mutationsRunOn({ pullRequestRunOn: () => failed, jobsOfRun }, HEAD)).toEqual({ kind: 'later', why: 'gh timed out' })
    expect(mutationsRunOn({ pullRequestRunOn: () => ({ kind: 'read', value: { databaseId: RUN, status: 'completed', conclusion: 'success' } }), jobsOfRun }, HEAD)).toEqual({ kind: 'later', why: 'gh timed out' })
    const onlyCiIsRead = (_head: string, workflow: PullRequestWorkflow): CiRead<ReleaseRun | null> => workflow === CI_WORKFLOW ? { kind: 'read', value: null } : failed
    expect(mutationsRunOn({ pullRequestRunOn: onlyCiIsRead, jobsOfRun }, HEAD)).toEqual({ kind: 'later', why: 'gh timed out' })
  })
})

describe('what the step says', () => {
  it('names what it recorded or could not read, and is silent on a run still going or without the job', () => {
    const recorded = { kind: 'recorded', pr: 70, survivors: 2, added: 1, unchecked: 5, uncheckedAdded: 4, unnamed: 0 } as const
    const line = 'mutations: pull request #70 left 2 survivors, 1 of them new to the bus, and 5 unchecked, 4 of them new to the bus'
    expect(survivorsLine(recorded)).toBe(line)
    expect(survivorsLine({ ...recorded, unnamed: 3 })).toBe(`${line}; 3 more were unchecked and are not known: its artifact carries only their number`)
    expect(survivorsLine({ kind: 'later', pr: 70, why: 'rate limit' })).toContain('is asked again on a later turn: rate limit')
    expect(survivorsLine({ kind: 'unread', pr: 70, why: 'refused' })).toContain('not asked again: refused')
    expect(survivorsLine({ kind: 'going', pr: 70 })).toBeNull()
    expect(survivorsLine({ kind: 'no-job', pr: 70 })).toBeNull()
  })

  it('finds the module that lists a file, and none for another', () => {
    expect(moduleOfFile({ ports: ['a.ts'], quality: ['b.ts'] }, 'b.ts')).toBe('quality')
    expect(moduleOfFile({}, 'b.ts')).toBeNull()
  })
})
