import type { MainRun, MeasuredDrift, RecomputeLedger, RunJobState, VitestShards } from '../../nodes/merge/weights-drift.js'
import { describe, expect, it } from 'vitest'
import { driftLine, vitestShardsOf, WeightsDriftWatch } from '../../nodes/merge/weights-drift.js'

const HEAD = 'a'.repeat(40)
const SHARD_COUNT = 8
const FRESH: MeasuredDrift = { kind: 'fresh', share: 0.1, line: 0.3 }

function shardJobs(conclusion: string): RunJobState[] {
  return Array.from({ length: SHARD_COUNT }, (_, at) => ({ name: `vitest ${at + 1}/${SHARD_COUNT}`, conclusion }))
}

const VERSION_PACKAGES_RUN_JOBS: RunJobState[] = [
  { name: 'changes', conclusion: 'success' },
  { name: 'checks', conclusion: 'skipped' },
  { name: 'lint', conclusion: 'skipped' },
  ...shardJobs('skipped'),
  { name: 'required', conclusion: 'success' },
]

interface Ledger extends RecomputeLedger {
  unreadRuns: number[]
}

function ledger(): Ledger {
  const unreadRuns: number[] = []
  return {
    unreadRuns,
    decided: () => false,
    tableOrder: () => ({ kind: 'current' }),
    openCard: () => null,
    admit: () => 1,
    unread: run => unreadRuns.push(run),
  }
}

interface World {
  runs: number[]
  shards: Record<number, VitestShards>
  drift: Record<number, MeasuredDrift>
}

function watchOf(world: World): { watch: WeightsDriftWatch, ledger: Ledger, measured: number[], asked: number[] } {
  const measured: number[] = []
  const asked: number[] = []
  const books = ledger()
  const watch = new WeightsDriftWatch({
    latestRuns: () => ({ kind: 'read', value: world.runs.map((databaseId): MainRun => ({ databaseId, headSha: HEAD })) }),
    shards: (run) => {
      asked.push(run.databaseId)
      return world.shards[run.databaseId] ?? { kind: 'ran' }
    },
    measure: (run) => {
      measured.push(run.databaseId)
      return world.drift[run.databaseId] ?? { kind: 'unread', why: `no artifact vitest-report on run ${run.databaseId}` }
    },
    ledger: books,
  })
  return { watch, ledger: books, measured, asked }
}

describe('the drift watch passes over a main run whose vitest shards were skipped', () => {
  it('a run like the version-packages merge, every shard skipped, reads as skipped', () => {
    expect(vitestShardsOf(VERSION_PACKAGES_RUN_JOBS)).toEqual({ kind: 'skipped' })
  })

  it('a run with any shard that ran reads as ran', () => {
    expect(vitestShardsOf([...shardJobs('skipped').slice(1), { name: 'vitest 1/8', conclusion: 'success' }])).toEqual({ kind: 'ran' })
    expect(vitestShardsOf(shardJobs('success'))).toEqual({ kind: 'ran' })
  })

  it('a run with no vitest job at all reads as skipped', () => {
    expect(vitestShardsOf([{ name: 'changes', conclusion: 'success' }])).toEqual({ kind: 'skipped' })
  })

  it('the latest run without shards is passed over and the next one that ran is measured, with no alarm', () => {
    const { watch, ledger: books, measured } = watchOf({ runs: [9002, 9001], shards: { 9002: { kind: 'skipped' } }, drift: { 9001: FRESH } })
    expect(watch.watch()).toEqual({ kind: 'fresh', run: 9001, share: 0.1, line: 0.3 })
    expect(measured).toEqual([9001])
    expect(books.unreadRuns).toEqual([])
  })

  it('when no listed run ran its shards nothing is measured and no alarm is raised', () => {
    const { watch, ledger: books, measured } = watchOf({ runs: [9004, 9003], shards: { 9004: { kind: 'skipped' }, 9003: { kind: 'skipped' } }, drift: {} })
    const outcome = watch.watch()
    expect(outcome).toEqual({ kind: 'no-shards', passed: 2 })
    expect(driftLine(outcome)).toContain('vitest shards')
    expect(measured).toEqual([])
    expect(books.unreadRuns).toEqual([])
  })

  it('a run whose shards ran but whose report cannot be read still raises the unread alarm', () => {
    const { watch, ledger: books } = watchOf({ runs: [9006, 9005], shards: { 9006: { kind: 'skipped' } }, drift: {} })
    expect(watch.watch()).toMatchObject({ kind: 'unread', run: 9005 })
    expect(books.unreadRuns).toEqual([9005])
  })

  it('a run whose jobs cannot be listed is measured, so an unreadable report still alarms', () => {
    const { watch, ledger: books, measured } = watchOf({ runs: [9007], shards: { 9007: { kind: 'unread', reason: 'gh timed out' } }, drift: {} })
    expect(watch.watch()).toMatchObject({ kind: 'unread', run: 9007 })
    expect(measured).toEqual([9007])
    expect(books.unreadRuns).toEqual([9007])
  })

  it('a run found without shards is not asked about again', () => {
    const { watch, asked } = watchOf({ runs: [9009, 9008], shards: { 9009: { kind: 'skipped' } }, drift: { 9008: FRESH } })
    watch.watch()
    expect(watch.watch()).toEqual({ kind: 'seen', run: 9008 })
    expect(asked).toEqual([9009, 9008])
  })
})
