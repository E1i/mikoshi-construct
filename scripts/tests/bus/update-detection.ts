import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions } from '../../core/ports/bus-contract.js'
import type { UpdateRepository } from '../../core/repositories/update-repository.js'
import type { UpdateParts, UpdateRepositories } from '../../nodes/update/update-executor.js'
import type { DetectionScope } from './bus-fake.js'
import type { NodeBench } from './merge-detection.js'
import { PRIORITIES } from '../../../src/card/parking.js'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { updateRepositoryOf } from '../../core/repositories/update-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { UPDATE_NODE } from '../../nodes/node-rows.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { recordedVerdictOn, UpdateExecutor } from '../../nodes/update/update-executor.js'
import { inUpdateScope, updateScopeOf, updateStepLine } from '../../nodes/update/update-worker.js'
import { detectedOnFakeStore, openBusWaitOnFakeStore, registerFakeQueueFunctions, updateBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, contract, journalOf, RULES } from './merge-detection.js'

export { manualUpdateDone } from '../../nodes/update/update-executor.js'
export type { UpdateOutcome } from '../../nodes/update/update-executor.js'

export const UPDATE_READS = updateBusOnFakeStore(Rejection, contract, journalOf, RULES)
const openBusWait = openBusWaitOnFakeStore(Rejection)

export interface UpdatePartsOnTheFake extends Omit<UpdateParts, keyof UpdateRepositories> {
  db: DatabaseSync
  cards: BusCardTransitions
  silentMs: number
}

export function updateRepositoryOnTheFake(db: DatabaseSync): UpdateRepository {
  return updateRepositoryOf(db, UPDATE_READS, PRIORITIES[0])
}

export function updateRepositoriesOnTheFake(db: DatabaseSync, transitions: BusCardTransitions, silentMs: number): UpdateRepositories {
  const cards = cardReadsOf(db, journalOf(db))
  return {
    repository: updateRepositoryOnTheFake(db),
    cards: {
      contractOf: cardId => cardContract(cardBodyReadsOf(db), cards, cardId),
      closedWaitIds: cards.closedWaitIds,
      closedWaitTextsOf: cards.closedWaitTextsOf,
      pathsOutsideTheBody: (cardId, named) => pathsOutsideTheBody(db, cardId, named),
    },
    tasks: {
      assertHeld: lease => BUS_CONTRACT.assertHeld(db, lease),
      complete: (ts, lease, outcome) => BUS_CONTRACT.completeTask(db, transitions, ts, lease, outcome),
      fail: (ts, lease, failure, context) => BUS_CONTRACT.failTask(db, transitions, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason, context) => BUS_CONTRACT.releaseTask(db, transitions, ts, lease, reason, context),
      wait: (ts, lease, wait) => void BUS_CONTRACT.delayTask(db, transitions, ts, lease, wait),
      append: event => BUS_CONTRACT.appendEvent(db, event),
      openOwnerWait: (closedWaits, ts, actor, ask) => openBusWait(db, closedWaits, ts, actor, ask),
      isStaleLease: BUS_CONTRACT.isStaleLease,
    },
  }
}

export function updateCandidatesOf(db: DatabaseSync, ts: string): ReturnType<typeof updateCandidates> {
  return updateCandidates(updateRepositoryOnTheFake(db), ts)
}

export const UPDATE_SOURCE = updateSource(updateRepositoryOnTheFake)

export const UPDATE_NODE_WIRING = {
  declared: UPDATE_NODE,
  scopeOf: updateScopeOf,
  candidates: updateCandidatesOf,
  executor: UpdateExecutor,
  repositoriesOf: updateRepositoriesOnTheFake,
  lineOf: updateStepLine,
}

export function updateExecutorOf({ db, cards, silentMs, ...parts }: UpdatePartsOnTheFake): UpdateExecutor {
  return new UpdateExecutor({ ...parts, ...updateRepositoriesOnTheFake(db, cards, silentMs) })
}

export function recordedVerdictOf(db: DatabaseSync, pr: number, head: string): ReturnType<typeof recordedVerdictOn> {
  return recordedVerdictOn(query => BUS_CONTRACT.events(db, query), pr, head)
}

export function detectUpdate(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  registerFakeQueueFunctions(Rejection, bench.db, mergedCards)
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'update', bench.db, ts, updateCandidatesOf(bench.db, ts).filter(task => inUpdateScope(task, scope)))
}
