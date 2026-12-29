import type { CandidateRules, QueueSource } from '../core/queue.js'
import type { MergeBusReads } from '../core/repositories/merge-repository.js'
import type { CardsSelected } from '../core/repositories/queue-repository.js'
import type { MergeParts, MergeRules } from '../nodes/merge/merge-candidates.js'
import type { MergeRun } from '../nodes/merge/merge-worker.js'
import type { ModuleRegistry, OwnerOfPull } from '../nodes/merge/mutation-survivors.js'
import type { GitHub } from '../ports/github.js'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { ATTACH_RECORD_FILE, MANIFEST_FILE, mutationsOf } from '../../src/manifest.js'
import { nightOfRun, survivorsOfRun } from '../ci/mutants/survivors.js'
import { driftOfRun } from '../ci/weights-law.js'
import { fromArchivedCardRows } from '../core/archive.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { appendEvent, defaultBusPath } from '../core/db.js'
import { byId, events, unspentShardsOf, WINDOW_SHARDS_LIVE_AT } from '../core/events-query.js'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../core/events/events.js'
import { MODULE_FILES } from '../core/layout/declarations.js'
import { Node, runNode, UNDERSTOOD_NOW } from '../core/node.js'
import { orderDeclarationsAt, overlaps } from '../core/order/overlap.js'
import { releases } from '../core/plan/plan-readings.js'
import { ofPr, all as pullRequests } from '../core/pr/pr-readings.js'
import { mutationRowsOf } from '../core/quality/mutation-rows.js'
import { decidedPastRoundLimit, holdsTheTurn, mergeCandidateRows, mergeCandidateRowsWithoutPass, noTurnHeldBeside, openCandidates, QUESTION_OPEN, recordedOrder, WITHDRAWN } from '../core/queue.js'
import { mergeRepositoryOf } from '../core/repositories/merge-repository.js'
import { mutationRepositoryOf } from '../core/repositories/mutation-repository.js'
import * as tasks from '../core/tasks-query.js'
import { INTAKE_BUS } from '../intake/intake-ports.js'
import { intakeRepositoryOf } from '../intake/intake-repository.js'
import { BusWeightsRecompute } from '../intake/intake.js'
import { packsIn } from '../nodes/launch/filler-card.js'
import { handFile } from '../nodes/launch/launch-starter.js'
import { mergeCandidates, mergeSource } from '../nodes/merge/merge-candidates.js'
import { finishedNights, MUTATION_SURVIVORS_ACTOR, MUTATIONS_UNREAD, mutationsRunOn, MutationSurvivorsWatch, NIGHT_READ_COMMAND, nightReadDraft, refsToldForGood, unreadAlarm } from '../nodes/merge/mutation-survivors.js'
import { PackVerdicts } from '../nodes/merge/pack-verdicts.js'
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

function modulesAt(root: string): ModuleRegistry {
  const file = path.join(root, MODULE_FILES)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as ModuleRegistry : {}
}

function recordAt(root: string, file: string): { mutations?: unknown } | null {
  try {
    return JSON.parse(readFileSync(path.join(root, file), 'utf8')) as { mutations?: unknown } | null
  }
  catch {
    return null
  }
}

function mutationsAreOnAt(root: string): boolean {
  const record = [MANIFEST_FILE, ATTACH_RECORD_FILE].map(file => recordAt(root, file)).find(each => each?.mutations !== undefined) ?? null
  return mutationsOf(record).run === 'ci'
}

function ownerInRowsOf(db: Parameters<typeof ofPr>[0], pr: number): OwnerOfPull | null {
  const card = ofPr(db, pr)?.card_id ?? null
  return card === null ? null : { card, release: releases.ofCard(db, card) }
}

export function ownerOfPull(db: Parameters<typeof ofPr>[0], pr: number): OwnerOfPull | null {
  return ownerInRowsOf(db, pr) ?? fromArchivedCardRows(db, archive => ownerInRowsOf(archive, pr), null)
}

function packVerdictsOf(db: Parameters<typeof events>[0], clock: () => Date): PackVerdicts {
  return new PackVerdicts({
    packs: () => packsIn({ events: query => events(db, query) }),
    reads: { events: query => events(db, query) },
    append: event => appendEvent(db, event as Parameters<typeof appendEvent>[1]),
    mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
    together: work => BUS_CONTRACT.inTransaction(db, work),
    clock,
  })
}

export function mutationSurvivorsWatch(root: string): Required<MergeRun>['survivors'] {
  const ci = new GhCiRuns()
  const clock = (): Date => new Date()
  return db => new MutationSurvivorsWatch({
    packs: packVerdictsOf(db, clock),
    on: () => mutationsAreOnAt(root),
    merged: () => pullRequests(db).flatMap(({ pr, card_id: card, head, state }) => state === 'merged' && card !== null && head !== null ? [{ pr, card, head }] : []),
    runOn: head => mutationsRunOn(ci, head),
    artifactOf: (run, head) => survivorsOfRun((id, artifact) => ci.downloadArtifact(id, artifact), run, head),
    mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
    together: work => BUS_CONTRACT.inTransaction(db, work),
    releaseOf: card => releases.ofCard(db, card),
    modules: () => modulesAt(root),
    alarms: {
      told: () => refsToldForGood(BUS_CONTRACT.slicesOf(db).where({ actor: MUTATION_SURVIVORS_ACTOR }).slice(BOARD_ALARM, ['reason', 'ref', 'detail']).filter(({ fields }) => fields.reason === MUTATIONS_UNREAD).map(({ fields }) => fields)),
      tell: (source, why) => void appendEvent(db, unreadAlarm(source, why, clock().toISOString()) as Parameters<typeof appendEvent>[1]),
    },
    nights: {
      finished: () => finishedNights(ci),
      reportOf: run => nightOfRun((id, artifact) => ci.downloadArtifact(id, artifact), run),
      read: () => new Set(BUS_CONTRACT.slicesOf(db).where({ actor: MUTATION_SURVIVORS_ACTOR }).slice(COMMAND_EXECUTED, ['command', 'run']).filter(({ fields }) => fields.command === NIGHT_READ_COMMAND).map(({ fields }) => Number(fields.run))),
      markRead: (run, head) => void appendEvent(db, nightReadDraft(run, head, clock().toISOString()) as Parameters<typeof appendEvent>[1]),
      ownerOf: pr => ownerOfPull(db, pr),
    },
    clock,
  })
}

export function weightsDriftWatch(gitHub: GitHub, busPath: string): Required<MergeRun>['weights'] {
  const ci = new GhCiRuns()
  return db => new WeightsDriftWatch({
    latestRuns: () => ci.successfulRunsOnMain(RUNS_LOOKED_BACK),
    shards: (run) => {
      const jobs = ci.jobsOfRun(run.databaseId)
      return jobs.kind === 'failed' ? { kind: 'unread', reason: jobs.reason } : vitestShardsOf(jobs.value.jobs)
    },
    measure: run => driftOfRun((id, artifact) => ci.downloadArtifact(id, artifact), gitHub, run),
    ledger: new BusWeightsRecompute({ intake: intakeRepositoryOf(db, INTAKE_BUS), gitHub, hand: (cardId, file, text) => handFile(launchDirOf(homedir(), busPath), cardId, file, text), clock: () => new Date() }),
  })
}
