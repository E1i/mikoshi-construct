import type { DatabaseSync } from 'node:sqlite'
import type { closedWaitIds } from '../../../core/card/card-reads.js'
import type { BusCandidateRules, BusCardTransitions, BusContract } from '../../../core/ports/bus-contract.js'
import type { ofCard } from '../../../core/pr/pr-readings.js'
import type { WitnessReads } from '../../../core/repositories/witness-repository.js'
import type { WitnessBindings, WitnessExecutor, WitnessParts } from '../../../nodes/witness/witness-executor.js'
import type { WitnessNodeParts } from '../../../nodes/witness/witness-worker.js'
import type { witnessSubjectOf } from '../rules-on.js'
import type { Lease } from './names.js'
import type { FakeNodeWiring } from './node-base.js'
import type { MergeExecutorBus } from './readings.js'
import type { NodeStep, RejectionClass } from './store.js'
import { segmentsOfKey } from './keys.js'
import { LEASE_MS, RENEW_MS } from './names.js'
import { QueueNodeOnFakeStore } from './node-base.js'
import { FAKE_QUEUE_SQL } from './queue-reads.js'
import { taskBusOn, TaskQueueFake } from './queue.js'
import { admittedRows, handedInstance, openCandidatesOn, tasksOf } from './readings.js'
import { BusFakeStore } from './store.js'

export function witnessBusOnFakeStore(rejection: RejectionClass, contract: BusContract, rules: BusCandidateRules): WitnessReads {
  const { cardBodyShaOf, anEventWhere, eventsWhere, latestEventIdWhere } = FAKE_QUEUE_SQL
  return {
    cardBodyShaOf,
    anEventWhere,
    eventsWhere,
    latestEventIdWhere,
    events: contract.events,
    allTasks: db => tasksOf(new BusFakeStore(db, rejection), {}),
    rowsAdmitted: admittedRows,
    openWitnesses: (db, ts, rows) => openCandidatesOn(db, ts, 'witness', rows, rules),
  }
}

export type WitnessBindingsOf = (db: DatabaseSync, cards: BusCardTransitions, silentMs: number) => WitnessBindings

export interface FakeWitnessWiring extends FakeNodeWiring, Pick<WitnessParts, 'identity'> {
  bindingsOf: WitnessBindingsOf
  executor: typeof WitnessExecutor
}

export class WitnessNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: WitnessExecutor

  constructor({ bindingsOf, executor: Executor, identity, ...wiring }: FakeWitnessWiring, parts: WitnessNodeParts<DatabaseSync>) {
    super('witness', wiring, parts)
    const { db, clock, env, silentMs, trees, shell } = parts
    this.executor = new Executor({ ...bindingsOf(db, wiring.supply.cards, silentMs), env, clock, trees, shell, log: line => this.log(line), identity })
  }

  protected handle(lease: Lease): Promise<NodeStep> {
    return this.executor.run(lease as Parameters<WitnessExecutor['run']>[0])
  }

  protected override stepLine(step: NodeStep): string | null {
    const { kind, taskKey: key, verdict, base, detail, why } = step as NodeStep & Record<string, unknown>
    if (kind === 'recorded')
      return `${key}: witness ${String(verdict)} on the base ${String(base)}: ${String(detail)}`
    return kind === 'skipped' ? `${key}: no witness run: ${String(why)}` : super.stepLine(step)
  }
}

export interface FakeWitnessReadings {
  witnessSubjectOf: typeof witnessSubjectOf
  pullsOfCard: typeof ofCard
  closedWaitIds: typeof closedWaitIds
}

export function witnessExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus, readings: FakeWitnessReadings): WitnessBindingsOf {
  const { recordChildStarted, recordChildEnded } = taskBusOn(db => new TaskQueueFake(new BusFakeStore(db, rejection), {}))
  return (db, cards, silentMs) => ({
    cards: {
      subjectOf: cardId => readings.witnessSubjectOf(db, contract, cardId),
      eventsOf: (cardId, query) => contract.ofCard(db, cardId, query),
      latestEvent: query => contract.latest(db, query),
      pullRequestsOf: cardId => readings.pullsOfCard(db, cardId),
      closedWaitIds: () => readings.closedWaitIds(db),
    },
    tasks: {
      assertHeld: lease => contract.assertHeld(db, lease),
      complete: (ts, lease, outcome) => contract.completeTask(db, cards, ts, lease, outcome),
      fail: (ts, lease, failure) => contract.failTask(db, cards, ts, lease, failure, silentMs),
      appendEvent: event => contract.appendEvent(db, event),
      openOwnerWait: (closedWaits, ts, actor, ask) => contract.openOwnerWait(db, closedWaits, ts, actor, ask),
      recordChildStarted: (ts, actor, child) => recordChildStarted(db, ts, actor, child),
      recordChildEnded: (ts, actor, ended) => recordChildEnded(db, ts, actor, ended),
      isStaleLease: contract.isStaleLease,
      baseOfKey: key => segmentsOfKey('witness', key).base,
      instanceOf: handedInstance,
      budgetMs: LEASE_MS - RENEW_MS,
    },
  })
}
