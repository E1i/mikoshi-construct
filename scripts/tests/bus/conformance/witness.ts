import { it } from 'vitest'
import { witnessesOf } from '../../../../src/card/witness-fields.js'
import { Rejection } from '../../../core/stored.js'
import { witnessSource } from '../../../nodes/witness/witness-candidates.js'
import * as fakeModule from '../bus-fake.js'
import { BUS_CONTRACT as FAKE_CONTRACT } from '../merge-bench.js'
import { RULES as FAKE_RULES } from '../merge-detection.js'

export function witnessSourceOnTheFake(): ReturnType<typeof witnessSource> {
  return witnessSource({ bus: fakeModule.witnessBusOnFakeStore(Rejection, FAKE_CONTRACT, FAKE_RULES), namesWitnesses: row => typeof row.text === 'string' && witnessesOf(row.text).length > 0 })
}

const CASES: Readonly<Record<string, () => void>> = {}

export function witnessCases(): void {
  for (const [name, holds] of Object.entries(CASES))
    it(name, holds)
}
