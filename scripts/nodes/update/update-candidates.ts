import type { BusLease, BusQueueName } from '../../core/ports/bus-contract.js'
import type { AdmitsUpdate, QueuedUpdate, UpdateBusReads, UpdateCauses, UpdateRepository, UpdateRow } from '../../core/repositories/update-repository.js'
import { withTheRerunsMarked } from './update-action.js'

export const UPDATE_KIND = 'update'

export type Lease = BusLease<BusQueueName>

export interface UpdateRequeue {
  task_key: string
  queue: BusQueueName
  card_id: number
  pr: number | null
  head: string | null
  failure: number
}

export interface UpdateSource<Connection> {
  queue: BusQueueName
  requeue: (db: Connection, ts: string) => UpdateRequeue[]
}

export interface UpdateSourceParts {
  bus: UpdateBusReads
  topPriority: string
}

function updateDue(repository: UpdateRepository, ts: string): (row: UpdateCauses) => boolean {
  const order = repository.recordedOrder()
  const mayMerge: AdmitsUpdate = repository.aMergeCandidate(ts)
  const decided: AdmitsUpdate = repository.decidedPastRoundLimit(ts)
  const ownerMergeAwaited = repository.prsWaitingOnlyForTheOwnerMerge(ts)
  return (row) => {
    const conflictToResolve = row.mergeable === 'dirty' && row.answering === 0
    const behindWork = (row.mergeable !== 'dirty' && row.dependency_due === 1) || row.sent_at !== null || order.needUpdate.has(row.pr!)
    const turn = repository.holdsTheTurn(order, row.pr) || (decided(row) && repository.noTurnHeldBeside(order, row.pr))
    return turn && mayMerge(row) && (conflictToResolve || (behindWork && !ownerMergeAwaited.has(row.pr!)))
  }
}

function theRerunsMarked(repository: UpdateRepository, taken: UpdateRow[]): UpdateRow[] {
  const { rows, due } = repository.withTheRerunsDue(taken)
  return withTheRerunsMarked(rows, due)
}

export function updateCandidates(repository: UpdateRepository, ts: string): QueuedUpdate[] {
  const rows = repository.openPrsWithTheirUpdateCauses(updateDue(repository, ts))
  return repository.openUpdates(ts, theRerunsMarked(repository, rows)).map(task => ({ ...task, queue: UPDATE_KIND }))
}

function updatesSpentBeforeAMergeSentThem(repository: UpdateRepository, ts: string): UpdateRequeue[] {
  const mayMerge: AdmitsUpdate = repository.aMergeCandidate(ts)
  const ownerMergeAwaited = repository.prsWaitingOnlyForTheOwnerMerge(ts)
  return repository.openPrsAMergeSentToUpdate(row => mayMerge(row) && (row.mergeable === 'dirty' || !ownerMergeAwaited.has(row.pr!))).flatMap((row) => {
    const spent: UpdateRequeue = { task_key: repository.keyOf({ queue: UPDATE_KIND, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, decision: repository.decisionKeyOf(ts, row.card_id) }), queue: UPDATE_KIND, card_id: row.card_id, pr: row.pr, head: row.head, failure: Number(row.sent_at) }
    const task = repository.taskByKey(spent.task_key)
    return task?.state === repository.completed && Number(task.event_id) < spent.failure ? [spent] : []
  })
}

export function updateSource<Connection>(repositoryOf: (db: Connection) => UpdateRepository): UpdateSource<Connection> {
  return { queue: UPDATE_KIND, requeue: (db, ts) => updatesSpentBeforeAMergeSentThem(repositoryOf(db), ts) }
}
