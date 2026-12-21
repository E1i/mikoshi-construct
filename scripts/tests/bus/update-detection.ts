import type { UpdateBus } from '../../nodes/update/update-candidates.js'
import type { DetectionScope } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { PRIORITIES } from '../../../src/card/parking.js'
import { mergedCards } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { inUpdateScope } from '../../nodes/update/update-worker.js'
import { detectedOnFakeStore, registerFakeQueueFunctions, updateBusOnFakeStore } from './bus-fake.js'
import { contract, journalOf, RULES } from './merge-detection.js'

export const UPDATE = { bus: updateBusOnFakeStore(Rejection, contract, journalOf, RULES) as UpdateBus, topPriority: PRIORITIES[0] }

export function detectUpdate(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  registerFakeQueueFunctions(Rejection, bench.db, mergedCards)
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'update', bench.db, ts, updateCandidates(bench.db, ts, UPDATE).filter(task => inUpdateScope(task, scope)))
}
