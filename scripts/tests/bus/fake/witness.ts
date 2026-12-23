import type { BusCandidateRules, BusContract } from '../../../core/bus-contract.js'
import type { WitnessReads } from '../../../nodes/witness/witness-candidates.js'
import type { WitnessExecutor, WitnessParts as WitnessExecutorParts } from '../../../nodes/witness/witness-executor.js'
import type { WitnessNodeParts } from '../../../nodes/witness/witness-worker.js'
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

export interface FakeWitnessWiring extends FakeNodeWiring, Pick<WitnessExecutorParts, 'identity'> {
  bus: WitnessExecutorParts['bus']
  executor: typeof WitnessExecutor
}

export class WitnessNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: WitnessExecutor

  constructor({ bus, executor: Executor, identity, ...wiring }: FakeWitnessWiring, parts: WitnessNodeParts) {
    super('witness', wiring, parts)
    const { db, clock, silentMs, trees, shell } = parts
    this.executor = new Executor({ bus, cards: wiring.supply.cards, db, clock, silentMs, trees, shell, log: line => this.log(line), identity })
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

export function witnessExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus): WitnessExecutorParts['bus'] {
  const { recordChildStarted, recordChildEnded } = taskBusOn(db => new TaskQueueFake(new BusFakeStore(db, rejection), {}))
  return {
    ...contract,
    baseOfKey: key => segmentsOfKey('witness', key).base,
    instanceOf: handedInstance,
    recordChildStarted,
    recordChildEnded,
    witnessBudgetMs: LEASE_MS - RENEW_MS,
  }
}
