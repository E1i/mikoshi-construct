import type { DatabaseSync } from 'node:sqlite'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { Rejection } from '../../core/stored-event.js'
import { WITNESS_NODE } from '../../nodes/node-rows.js'
import { witnessCandidates, witnessSource } from '../../nodes/witness/witness-candidates.js'
import { WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { witnessScopeOf } from '../../nodes/witness/witness-worker.js'
import { witnessBusOnFakeStore, witnessExecutorBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, contract, RULES } from './merge-detection.js'

export { UNFIT } from '../../nodes/witness/witness-executor.js'
export type { TimedShellResult } from '../../nodes/witness/witness-executor.js'

const WITNESS_READS = { bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: (row: { text?: unknown }) => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }

export function witnessCandidatesOf(db: DatabaseSync, ts: string): ReturnType<typeof witnessCandidates> {
  return witnessCandidates(db, ts, WITNESS_READS)
}

export const WITNESS_SOURCE = witnessSource(WITNESS_READS)

export const WITNESS_NODE_WIRING = {
  declared: WITNESS_NODE,
  scopeOf: witnessScopeOf,
  candidates: (db: DatabaseSync, ts: string) => witnessCandidatesOf(db, ts),
  bus: witnessExecutorBusOnFakeStore(Rejection, BUS_CONTRACT),
  executor: WitnessExecutor,
}
