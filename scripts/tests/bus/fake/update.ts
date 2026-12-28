import type { DatabaseSync } from 'node:sqlite'
import type { BusCandidateRules, BusCardTransitions, BusContract } from '../../../core/ports/bus-contract.js'
import type { UpdateBusReads } from '../../../core/repositories/update-repository.js'
import type { UpdateExecutor, UpdateRepositories } from '../../../nodes/update/update-executor.js'
import type { UpdateNodeParts, updateStepLine } from '../../../nodes/update/update-worker.js'
import type { Lease } from './names.js'
import type { FakeLiveVerdict, FakeNodeWiring } from './node-base.js'
import type { NodeStep, RejectionClass } from './store.js'
import { keyOf } from './keys.js'
import { COMPLETED, MERGE_REFUSED } from './names.js'
import { QueueNodeOnFakeStore, refuseWithoutALiveVerdict } from './node-base.js'
import { FAKE_QUEUE_SQL } from './queue-reads.js'
import { admittedRows, latestDecisionOf, openCandidatesOn, orderReadsOn, rerunDueIn, tasksOf } from './readings.js'
import { BusFakeStore } from './store.js'

export function updateBusOnFakeStore(rejection: RejectionClass, contract: BusContract, cardReads: UpdateBusReads['cardReads'], rules: BusCandidateRules): UpdateBusReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { holdsTheTurn, noTurnHeldBeside, recordedOrder } = orderReadsOn(storeOf)
  const decidedPastRoundLimit: UpdateBusReads['decidedPastRoundLimit'] = (db, ts) => row => rules.mergeDecided(db, ts, row.pr, row.head) !== null
  return {
    cardReads,
    events: contract.events,
    taskRow: (db, key) => tasksOf(storeOf(db), {}).find(task => task.task_key === key),
    keyOf,
    decisionKeyOf: (db, ts, cardId) => latestDecisionOf(rules.decisionsAt(db, ts), cardId),
    recordedOrder,
    holdsTheTurn,
    noTurnHeldBeside,
    rerunDueOn: (db, pull, head) => pull !== null && pull.head === head && pull.ci === 'red' && rerunDueIn(storeOf(db), pull.pr, head),
    withTheHeadsARerunIsDueOn: (db, pulls, taken) => {
      const due = pulls.flatMap(({ pr, card_id, head, state, ci }) => state === 'open' && ci === 'red' && card_id !== null && head !== null && rerunDueIn(storeOf(db), pr, head) ? [{ pr, card_id, head }] : [])
      return [...taken, ...due.sort((a, b) => a.pr - b.pr).filter(row => !taken.some(each => each.pr === row.pr && each.head === row.head))]
    },
    aMergeCandidate: (db, ts) => {
      const decided = decidedPastRoundLimit(db, ts)
      return row => (row.verdict_on_head === 'pass' || decided(row)) && rules.mayRequeue(db, ts, { queue: 'merge', pr: row.pr, head: row.head })
    },
    decidedPastRoundLimit,
    rowsAdmitted: admittedRows,
    openUpdates: (db, ts, rows) => openCandidatesOn(db, ts, 'update', rows, rules),
    aDependencyUpdateDue: FAKE_QUEUE_SQL.aDependencyUpdateDue,
    aMergeSentToUpdate: FAKE_QUEUE_SQL.aMergeSentToUpdate,
    aTaskInFlight: FAKE_QUEUE_SQL.aTaskInFlight,
    completed: COMPLETED,
    mergeRefused: MERGE_REFUSED,
  }
}

export interface FakeUpdateWiring extends FakeNodeWiring {
  executor: typeof UpdateExecutor
  repositoriesOf: (db: DatabaseSync, cards: BusCardTransitions, silentMs: number) => UpdateRepositories
  verdict: FakeLiveVerdict
  lineOf: typeof updateStepLine
}

export class UpdateNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: UpdateExecutor

  constructor(private readonly wiring: FakeUpdateWiring, parts: UpdateNodeParts<DatabaseSync>) {
    super('update', wiring, parts)
    const { executor: Executor, repositoriesOf, supply: { cards } } = wiring
    const { db, gitHub, put, publish, clock, settle, silentMs, pushPolicy, mergeMain, post, thresholds, derived } = parts
    this.executor = new Executor({ ...repositoriesOf(db, cards, silentMs), gitHub, put, publish, clock, settle, pushPolicy, mergeMain, post, thresholds, derived })
  }

  protected override before(): void {
    refuseWithoutALiveVerdict(this.wiring.rejection, this.db, this.wiring.verdict, 'update')
  }

  protected handle(lease: Lease): NodeStep {
    return this.executor.update(lease as Parameters<UpdateExecutor['update']>[0])
  }

  protected override stepLine(step: NodeStep): string | null {
    return this.wiring.lineOf(step as Parameters<typeof updateStepLine>[0]) ?? super.stepLine(step)
  }
}
