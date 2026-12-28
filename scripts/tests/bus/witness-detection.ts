import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions } from '../../core/ports/bus-contract.js'
import type { WitnessRepository } from '../../core/repositories/witness-repository.js'
import type { WitnessBindings, WitnessParts } from '../../nodes/witness/witness-executor.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { closedWaitIds } from '../../core/card/card-reads.js'
import { Rejection } from '../../core/events/stored-event.js'
import { ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { witnessRepositoryOf } from '../../core/repositories/witness-repository.js'
import { WITNESS_NODE } from '../../nodes/node-rows.js'
import { witnessCandidates, witnessSource } from '../../nodes/witness/witness-candidates.js'
import { WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { witnessScopeOf } from '../../nodes/witness/witness-worker.js'
import { witnessBusOnFakeStore, witnessExecutorBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, contract, RULES } from './merge-detection.js'
import { witnessSubjectOf } from './rules-on.js'

export { UNFIT } from '../../nodes/witness/witness-executor.js'
export type { TimedShellResult } from '../../nodes/witness/witness-executor.js'

const WITNESS_READS = witnessBusOnFakeStore(Rejection, contract, RULES)
const bindingsOf = witnessExecutorBusOnFakeStore(Rejection, BUS_CONTRACT, { witnessSubjectOf, pullsOfCard, closedWaitIds })

export function witnessRepositoryOnTheFake(db: DatabaseSync): WitnessRepository {
  return witnessRepositoryOf(db, WITNESS_READS)
}

export function witnessCandidatesOf(db: DatabaseSync, ts: string): ReturnType<typeof witnessCandidates> {
  return witnessCandidates(witnessRepositoryOnTheFake(db), ts, row => typeof row.text === 'string' && witnessesOf(row.text).length > 0)
}

export const WITNESS_SOURCE = witnessSource(witnessRepositoryOnTheFake)

export const WITNESS_NODE_WIRING = {
  declared: WITNESS_NODE,
  scopeOf: witnessScopeOf,
  candidates: (db: DatabaseSync, ts: string) => witnessCandidatesOf(db, ts),
  bindingsOf,
  executor: WitnessExecutor,
}

export interface WitnessExecutorBench extends Omit<WitnessParts, keyof WitnessBindings | 'env'> {
  db: DatabaseSync
  cards: BusCardTransitions
  silentMs: number
}

export function witnessExecutorOf({ db, cards, silentMs, ...parts }: WitnessExecutorBench): WitnessExecutor {
  return new WitnessExecutor({ ...bindingsOf(db, cards, silentMs), env: {}, ...parts })
}
