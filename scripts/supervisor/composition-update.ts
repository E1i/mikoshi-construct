import type { BusRead } from '../core/bus-read/index.js'
import type { CandidateRules, QueueSource } from '../core/queue.js'
import type { UpdateBusReads, UpdateRepository } from '../core/repositories/update-repository.js'
import type { cardTreeReading } from '../nodes/answer/card-tree.js'
import type { UpdateSourceParts } from '../nodes/update/update-candidates.js'
import type { DerivedHolds, ThresholdSet } from '../nodes/update/update-executor.js'
import { PRIORITIES } from '../../src/card/parking.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { defaultBusPath } from '../core/db.js'
import { RATCHET_THRESHOLD_SET } from '../core/events/events.js'
import { cardDecisionKeyOf } from '../core/identifiers.js'
import { Node, runNode, UNDERSTOOD_NOW } from '../core/node.js'
import { rerunDueOn, withTheHeadsARerunIsDueOn } from '../core/observations.js'
import { A_DEPENDENCY_UPDATE_DUE, A_MERGE_SENT_TO_UPDATE_ON_THE_HEAD, aMergeCandidate, aTaskInFlight, candidateRows, COMPLETED, decidedPastRoundLimit, holdsTheTurn, MERGE_REFUSED, noTurnHeldBeside, openCandidates, recordedOrder, taskRow } from '../core/queue.js'
import { updateRepositoryOf } from '../core/repositories/update-repository.js'
import { updateCandidates, updateSource } from '../nodes/update/update-candidates.js'
import { derivedHoldOf } from '../policy/touch-scope.js'
import { cardTree } from '../ports/worktree-home.js'

export const UPDATE_BUS = { ...BUS_CONTRACT, Node, runNode, understands: UNDERSTOOD_NOW, cardTree, defaultBusPath } as const

export const updateBusUnder = (rules: CandidateRules): UpdateBusReads => ({ ...BUS_CONTRACT, cardReads: busCardReads, taskRow, decisionKeyOf: (db, ts, cardId) => cardDecisionKeyOf('update', cardId, () => rules.decisionsAt(db, ts)), recordedOrder, holdsTheTurn, noTurnHeldBeside, rerunDueOn, withTheHeadsARerunIsDueOn, aMergeCandidate: (db, ts) => aMergeCandidate(db, ts, rules), decidedPastRoundLimit: (db, ts) => decidedPastRoundLimit(db, ts, rules), rowsAdmitted: (db, query, admits) => candidateRows(db, query, admits, rules.mergedCards(db)), openUpdates: (db, ts, rows) => openCandidates(db, ts, 'update', rows, rules), aDependencyUpdateDue: A_DEPENDENCY_UPDATE_DUE, aMergeSentToUpdate: A_MERGE_SENT_TO_UPDATE_ON_THE_HEAD, aTaskInFlight, completed: COMPLETED, mergeRefused: MERGE_REFUSED })

export const updateParts = (rules: CandidateRules): UpdateSourceParts => ({ bus: updateBusUnder(rules), topPriority: PRIORITIES[0] })

function updateRepositoryUnder(rules: CandidateRules): (db: Parameters<typeof updateRepositoryOf>[0]) => UpdateRepository {
  const { bus, topPriority } = updateParts(rules)
  return db => updateRepositoryOf(db, bus, topPriority)
}

export function updateQueueRow(rules: CandidateRules): QueueSource {
  return updateSource(updateRepositoryUnder(rules))
}

export function updatesDue(rules: CandidateRules): Required<QueueSource>['enqueue'] {
  const repositoryOf = updateRepositoryUnder(rules)
  return (db, ts) => updateCandidates(repositoryOf(db), ts)
}

export function ratchetThresholdSets(read: BusRead): (cardId: number) => ThresholdSet[] {
  return cardId => read.where({ card: cardId }).slice(RATCHET_THRESHOLD_SET, ['decision', 'row', 'to']).flatMap(({ fields: { decision, row, to } }) =>
    typeof decision === 'string' && typeof row === 'string' && typeof to === 'number' ? [{ decision, row, to }] : [])
}

export function derivedHolds(allowances: (cardId: number) => string[], readTree: (cardId: number) => ReturnType<typeof cardTreeReading>): DerivedHolds {
  return (cardId, scope, files) => derivedHoldOf(scope, files, () => readTree(cardId), () => allowances(cardId))
}
