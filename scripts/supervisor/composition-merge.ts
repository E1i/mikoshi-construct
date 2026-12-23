import type { CardsSelected } from '../ci/card-automaton.js'
import type { CandidateRules, QueueSource } from '../core/queue.js'
import type { MergeBusReads } from '../core/repositories/merge-repository.js'
import type { WeightsRecomputeParts } from '../intake/intake.js'
import type { MergeParts, MergeRules } from '../nodes/merge/merge-candidates.js'
import type { MergeRun } from '../nodes/merge/merge-worker.js'
import type { GitHub } from '../ports/github.js'
import { homedir } from 'node:os'
import { driftOfRun } from '../ci/weights-law.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { appendEvent, defaultBusPath } from '../core/db.js'
import { byId, events, unspentShardsOf, WINDOW_SHARDS_LIVE_AT } from '../core/events-query.js'
import { Node, runNode, UNDERSTOOD_NOW } from '../core/node.js'
import { orderDeclarationsAt, overlaps } from '../core/order/overlap.js'
import { decidedPastRoundLimit, holdsTheTurn, mergeCandidateRows, mergeCandidateRowsWithoutPass, noTurnHeldBeside, openCandidates, QUESTION_OPEN, recordedOrder, WITHDRAWN } from '../core/queue.js'
import { mergeRepositoryOf } from '../core/repositories/merge-repository.js'
import * as tasks from '../core/tasks-query.js'
import { BusWeightsRecompute } from '../intake/intake.js'
import { handFile } from '../nodes/launch/launch-starter.js'
import { mergeCandidates, mergeSource } from '../nodes/merge/merge-candidates.js'
import { RUNS_LOOKED_BACK, vitestShardsOf, WeightsDriftWatch } from '../nodes/merge/weights-drift.js'
import { GhCiRuns } from '../ports/ci-reading.js'
import { launchDirOf } from '../ports/tree-publish.js'

export const MERGE_BUS = { Node, runNode, understands: UNDERSTOOD_NOW, appendEvent, defaultBusPath } as const

export const mergeReadsUnder = (rules: CandidateRules): MergeBusReads => ({ withdrawn: WITHDRAWN, questionOpen: QUESTION_OPEN, cardReads: busCardReads, byId, events, tasksOfQueue: tasks.ofQueue, recordedOrder, holdsTheTurn, noTurnHeldBeside, rowsWithAPass: mergeCandidateRows, rowsWithoutAPass: mergeCandidateRowsWithoutPass, decidedPastRoundLimit: (db, ts) => decidedPastRoundLimit(db, ts, rules), openMerges: (db, ts, rows) => openCandidates(db, ts, 'merge', rows, rules) })

export const mergeParts = (rules: MergeRules): MergeParts => ({ rules, laterShards: { named: unspentShardsOf('tasks.card_id', 'tasks.pr'), window: WINDOW_SHARDS_LIVE_AT } })

export function mergeQueueRow(rules: MergeRules): QueueSource {
  return mergeSource(db => mergeRepositoryOf(db, mergeParts(rules)))
}

export function mergesDue(rules: MergeRules): Required<QueueSource>['enqueue'] {
  return (db, ts) => mergeCandidates(mergeRepositoryOf(db, mergeParts(rules)), ts)
}

export function mergeCardsSelected(rules: MergeRules): CardsSelected {
  return (db, ts) => mergesDue(rules)(db, ts).map(task => task.cardId)
}

export function mainOverlapAt(root: string): (pr: readonly string[], main: readonly string[]) => boolean {
  return (pr, main) => overlaps(pr, main, orderDeclarationsAt(root))
}

export function weightsDriftWatch(gitHub: GitHub, busPath: string, cardStatesOfTheBus: WeightsRecomputeParts['cardStates']): Required<MergeRun>['weights'] {
  const ci = new GhCiRuns()
  return db => new WeightsDriftWatch({
    latestRuns: () => ci.successfulRunsOnMain(RUNS_LOOKED_BACK),
    shards: (run) => {
      const jobs = ci.jobsOfRun(run.databaseId)
      return jobs.kind === 'failed' ? { kind: 'unread', reason: jobs.reason } : vitestShardsOf(jobs.value.jobs)
    },
    measure: run => driftOfRun((id, artifact) => ci.downloadArtifact(id, artifact), gitHub, run),
    ledger: new BusWeightsRecompute({ bus: BUS_CONTRACT, cardStates: cardStatesOfTheBus, db, gitHub, hand: (cardId, file, text) => handFile(launchDirOf(homedir(), busPath), cardId, file, text), clock: () => new Date() }),
  })
}
