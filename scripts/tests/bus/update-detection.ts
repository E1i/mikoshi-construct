import type { DatabaseSync } from 'node:sqlite'
import type { UpdateBus } from '../../nodes/update/update-candidates.js'
import type { UpdateParts } from '../../nodes/update/update-executor.js'
import type { DetectionScope } from './bus-fake.js'
import type { NodeBench } from './merge-detection.js'
import { PRIORITIES } from '../../../src/card/parking.js'
import { mergedCards } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { UPDATE_NODE } from '../../nodes/node-rows.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { recordedVerdictOn, UpdateExecutor } from '../../nodes/update/update-executor.js'
import { inUpdateScope, updateScopeOf, updateStepLine } from '../../nodes/update/update-worker.js'
import { detectedOnFakeStore, registerFakeQueueFunctions, updateBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, contract, journalOf, RULES } from './merge-detection.js'

export { manualUpdateDone } from '../../nodes/update/update-executor.js'
export type { UpdateOutcome } from '../../nodes/update/update-executor.js'

export const UPDATE = { bus: updateBusOnFakeStore(Rejection, contract, journalOf, RULES) as UpdateBus, topPriority: PRIORITIES[0] }

const UPDATE_ON_THE_CONTRACT = { ...UPDATE, bus: { ...BUS_CONTRACT, ...UPDATE.bus } }

export function updateCandidatesOf(db: DatabaseSync, ts: string): ReturnType<typeof updateCandidates> {
  return updateCandidates(db, ts, UPDATE_ON_THE_CONTRACT)
}

export const UPDATE_SOURCE = updateSource(UPDATE_ON_THE_CONTRACT)

export const UPDATE_NODE_WIRING = {
  declared: UPDATE_NODE,
  scopeOf: updateScopeOf,
  candidates: (db: DatabaseSync, ts: string) => updateCandidatesOf(db, ts),
  executor: UpdateExecutor,
  source: UPDATE_ON_THE_CONTRACT,
  lineOf: updateStepLine,
}

export function updateExecutorOf(parts: Omit<UpdateParts, 'source'>): UpdateExecutor {
  return new UpdateExecutor({ ...parts, source: UPDATE_ON_THE_CONTRACT })
}

export function recordedVerdictOf(db: DatabaseSync, pr: number, head: string): ReturnType<typeof recordedVerdictOn> {
  return recordedVerdictOn(BUS_CONTRACT, db, pr, head)
}

export function detectUpdate(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  registerFakeQueueFunctions(Rejection, bench.db, mergedCards)
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'update', bench.db, ts, updateCandidatesOf(bench.db, ts).filter(task => inUpdateScope(task, scope)))
}
