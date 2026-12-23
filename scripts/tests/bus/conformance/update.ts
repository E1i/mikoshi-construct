import type { DatabaseSync } from 'node:sqlite'
import type { NodeOnBothBuses } from './shared.js'
import { it } from 'vitest'
import { updateCandidates, updateSource } from '../../../nodes/update/update-candidates.js'
import { UpdateNode } from '../../../nodes/update/update-root.js'
import * as fakeModule from '../bus-fake.js'
import { UPDATE as FAKE_UPDATE } from '../update-detection.js'

export function updateCandidatesOnTheFake(db: DatabaseSync, ts: string): ReturnType<typeof updateCandidates> {
  return updateCandidates(db, ts, FAKE_UPDATE)
}

export function updateSourceOnTheFake(): ReturnType<typeof updateSource> {
  return updateSource(FAKE_UPDATE)
}

export function updateTaskRowOnTheFake(db: DatabaseSync, key: string): ReturnType<typeof FAKE_UPDATE.bus.taskRow> {
  return FAKE_UPDATE.bus.taskRow(db, key)
}

export function updateNodes(): NodeOnBothBuses {
  return { real: UpdateNode, fake: fakeModule.UpdateNodeOnFakeStore }
}

const CASES: Readonly<Record<string, () => void>> = {}

export function updateCases(): void {
  for (const [name, holds] of Object.entries(CASES))
    it(name, holds)
}
