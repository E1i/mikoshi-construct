import type { DatabaseSync } from 'node:sqlite'
import type { UpdateTaskState } from '../../../core/repositories/update-repository.js'
import type { updateCandidates, UpdateSource } from '../../../nodes/update/update-candidates.js'
import type { NodeOnBothBuses } from './shared.js'
import { it } from 'vitest'
import { UpdateNode } from '../../../nodes/update/update-root.js'
import * as fakeModule from '../bus-fake.js'
import { UPDATE_SOURCE, updateCandidatesOf, updateRepositoryOnTheFake } from '../update-detection.js'

export function updateCandidatesOnTheFake(db: DatabaseSync, ts: string): ReturnType<typeof updateCandidates> {
  return updateCandidatesOf(db, ts)
}

export function updateSourceOnTheFake(): UpdateSource<DatabaseSync> {
  return UPDATE_SOURCE
}

export function updateTaskRowOnTheFake(db: DatabaseSync, key: string): UpdateTaskState | undefined {
  return updateRepositoryOnTheFake(db).taskByKey(key)
}

export function updateNodes(): NodeOnBothBuses {
  return { real: UpdateNode, fake: fakeModule.UpdateNodeOnFakeStore }
}

const CASES: Readonly<Record<string, () => void>> = {}

export function updateCases(): void {
  for (const [name, holds] of Object.entries(CASES))
    it(name, holds)
}
