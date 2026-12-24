import type { DatabaseSync } from 'node:sqlite'
import type { WitnessSource } from '../../../nodes/witness/witness-candidates.js'
import { it } from 'vitest'
import { witnessRepositoryOf } from '../../../core/repositories/witness-repository.js'
import { Rejection } from '../../../core/stored.js'
import { witnessSource } from '../../../nodes/witness/witness-candidates.js'
import * as fakeModule from '../bus-fake.js'
import { BUS_CONTRACT as FAKE_CONTRACT } from '../merge-bench.js'
import { RULES as FAKE_RULES } from '../merge-detection.js'

export function witnessSourceOnTheFake(): WitnessSource<DatabaseSync> {
  const reads = fakeModule.witnessBusOnFakeStore(Rejection, FAKE_CONTRACT, FAKE_RULES)
  return witnessSource(db => witnessRepositoryOf(db, reads))
}

const CASES: Readonly<Record<string, () => void>> = {}

export function witnessCases(): void {
  for (const [name, holds] of Object.entries(CASES))
    it(name, holds)
}
