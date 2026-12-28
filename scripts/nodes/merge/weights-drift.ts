import type { CrossedFigures } from '../../ci/weights-law.js'
import { crossedLines } from '../../ci/weights-law.js'
import { messageOf } from '../../core/layout/errors.js'

export interface MainRun {
  databaseId: number
  headSha: string
}

export type LatestMainRuns
  = | { kind: 'read', value: MainRun[] }
    | { kind: 'failed', reason: string }

export type MeasuredDrift
  = | { kind: 'unread', why: string }
    | { kind: 'fresh', share: number, line: number }
    | ({ kind: 'stale', drifted: number, table: string } & CrossedFigures)

export interface RecomputeFigures extends CrossedFigures {
  run: number
  head: string
  drifted: number
}

export type TableOrder
  = | { kind: 'current' }
    | { kind: 'behind', change: string }
    | { kind: 'unread', why: string }

export interface RecomputeLedger {
  decided: (run: number) => boolean
  tableOrder: (head: string) => TableOrder
  openCard: () => number | null
  admit: (figures: RecomputeFigures, table: string) => number
  unread: (run: number, why: string) => void
}

export type VitestShards
  = | { kind: 'ran' }
    | { kind: 'skipped' }
    | { kind: 'unread', reason: string }

export interface RunJobState {
  name: string
  conclusion: string
}

export const VITEST_SHARD_JOB_PREFIX = 'vitest '
export const SKIPPED_CONCLUSION = 'skipped'
export const RUNS_LOOKED_BACK = 10

export function vitestShardsOf(jobs: readonly RunJobState[]): VitestShards {
  const shards = jobs.filter(job => job.name.startsWith(VITEST_SHARD_JOB_PREFIX))
  return shards.some(job => job.conclusion !== SKIPPED_CONCLUSION) ? { kind: 'ran' } : { kind: 'skipped' }
}

export interface WeightsDriftParts {
  latestRuns: () => LatestMainRuns
  shards: (run: MainRun) => VitestShards
  measure: (run: MainRun) => MeasuredDrift
  ledger: RecomputeLedger
}

export type DriftOutcome
  = | { kind: 'admitted', run: number, card: number, crossed: CrossedFigures }
    | { kind: 'fresh', run: number, share: number, line: number }
    | { kind: 'held', run: number, card: number }
    | { kind: 'seen', run: number }
    | { kind: 'superseded', run: number, change: string }
    | { kind: 'unread', run: number | null, why: string }
    | { kind: 'no-run' }
    | { kind: 'no-shards', passed: number }

export interface DriftWatch {
  watch: () => DriftOutcome
}

const percent = (share: number, digits: number): string => (share * 100).toFixed(digits)

export function driftLine(outcome: DriftOutcome): string {
  switch (outcome.kind) {
    case 'admitted':
      return `test weights: run ${outcome.run} crossed ${crossedLines(outcome.crossed)}; recompute card #${outcome.card} admitted`
    case 'fresh':
      return `test weights: run ${outcome.run} drifted ${percent(outcome.share, 1)}% of the longest shard, within the ${percent(outcome.line, 0)}% line`
    case 'held':
      return `test weights: run ${outcome.run} not measured while recompute card #${outcome.card} is unmerged`
    case 'seen':
      return `test weights: run ${outcome.run} was measured already`
    case 'superseded':
      return `test weights: run ${outcome.run} ran before ${outcome.change}, the last change of the table on main; recorded as seen, nothing admitted`
    case 'unread':
      return `test weights: nothing admitted: ${outcome.why}`
    case 'no-run':
      return 'test weights: no successful CI run on main yet'
    case 'no-shards':
      return `test weights: none of the last ${outcome.passed} successful CI runs on main ran its vitest shards; nothing to measure`
  }
}

export class WeightsDriftWatch implements DriftWatch {
  private readonly checked = new Set<number>()
  private readonly withoutShards = new Set<number>()

  constructor(private readonly parts: WeightsDriftParts) {}

  watch(): DriftOutcome {
    const listed = this.parts.latestRuns()
    if (listed.kind === 'failed')
      return { kind: 'unread', run: null, why: `the successful CI runs on main could not be listed: ${listed.reason}` }
    if (listed.value.length === 0)
      return { kind: 'no-run' }
    const run = listed.value.find(each => this.shardsRan(each))
    if (run === undefined)
      return { kind: 'no-shards', passed: listed.value.length }
    if (this.checked.has(run.databaseId) || this.parts.ledger.decided(run.databaseId))
      return { kind: 'seen', run: run.databaseId }
    const open = this.parts.ledger.openCard()
    if (open !== null)
      return { kind: 'held', run: run.databaseId, card: open }
    const outcome = this.outcomeOf(run)
    if (outcome.kind === 'unread')
      this.parts.ledger.unread(run.databaseId, outcome.why)
    this.checked.add(run.databaseId)
    return outcome
  }

  private shardsRan(run: MainRun): boolean {
    if (this.withoutShards.has(run.databaseId))
      return false
    if (this.checked.has(run.databaseId))
      return true
    if (this.parts.shards(run).kind !== 'skipped')
      return true
    this.withoutShards.add(run.databaseId)
    return false
  }

  private outcomeOf(run: MainRun): DriftOutcome {
    try {
      const order = this.parts.ledger.tableOrder(run.headSha)
      if (order.kind === 'unread')
        return { kind: 'unread', run: run.databaseId, why: order.why }
      if (order.kind === 'behind')
        return { kind: 'superseded', run: run.databaseId, change: order.change }
      const drift = this.parts.measure(run)
      switch (drift.kind) {
        case 'unread':
          return { kind: 'unread', run: run.databaseId, why: drift.why }
        case 'fresh':
          return { kind: 'fresh', run: run.databaseId, share: drift.share, line: drift.line }
        case 'stale': {
          const { share, driftedSeconds, longestShardSeconds, measured, unweighted } = drift
          const crossed = { share, driftedSeconds, longestShardSeconds, measured, unweighted }
          const card = this.parts.ledger.admit({ run: run.databaseId, head: run.headSha, drifted: drift.drifted, ...crossed }, drift.table)
          return { kind: 'admitted', run: run.databaseId, card, crossed }
        }
      }
    }
    catch (error) {
      return { kind: 'unread', run: run.databaseId, why: `the drift of run ${run.databaseId} was not admitted: ${messageOf(error)}` }
    }
  }
}
