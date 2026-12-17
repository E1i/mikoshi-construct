import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusCardTransitions, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusLease, BusOwnerAsk } from '../../core/bus-contract.js'
import type { CardEventReads } from '../../core/card-reads.js'
import type { PrRow } from '../../core/pr-readings.js'
import type { WaitLift } from '../../core/stored-event.js'
import type { reviewCandidates } from '../../supervisor/derive-queues.js'
import { cardPriorityOf } from '../../core/card-reads.js'
import { all, openPrsWhere } from '../../core/pr-readings.js'
import { MAIN_BRANCH } from '../../ports/identifier-shapes.js'
import { withTheRerunsMarked } from './update-action.js'

export const UPDATE_KIND = 'update'

export type UpdateQueue = ReturnType<typeof reviewCandidates>[number]['queue']

export type Lease = BusLease<UpdateQueue>

export interface UpdateRow {
  pr: number | null
  card_id: number
  head: string | null
  verdict_on_head?: string | null
  action?: string
}

export interface OpenUpdate {
  cardId: number
  pr?: number
  head?: string
  decision?: number
  action?: string
}

export interface QueuedUpdate extends OpenUpdate {
  queue: UpdateQueue
}

export interface UpdateRequeue {
  task_key: string
  queue: UpdateQueue
  card_id: number
  pr: number | null
  head: string | null
  failure: number
}

export interface UpdateSource {
  queue: UpdateQueue
  requeue: (db: DatabaseSync, ts: string) => UpdateRequeue[]
}

export interface UpdateOrder {
  groups: readonly { prs: readonly number[], turn: number | null }[]
  needUpdate: ReadonlySet<number>
}

export type AdmitsUpdate = (row: UpdateRow) => boolean

export interface UpdateBusReads {
  cardReads: (db: DatabaseSync) => CardEventReads
  events: (db: DatabaseSync, query: BusEventsQuery) => BusEventRow[]
  taskRow: (db: DatabaseSync, key: string) => { state: string, event_id: number } | undefined
  keyOf: (task: QueuedUpdate) => string
  decisionKeyOf: (db: DatabaseSync, ts: string, cardId: number) => number | undefined
  recordedOrder: (db: DatabaseSync) => UpdateOrder
  holdsTheTurn: (order: UpdateOrder, pr: number | null) => boolean
  noTurnHeldBeside: (order: UpdateOrder, pr: number | null) => boolean
  rerunDueOn: (db: DatabaseSync, pull: PrRow | null, head: string) => boolean
  withTheHeadsARerunIsDueOn: (db: DatabaseSync, pulls: readonly PrRow[], taken: UpdateRow[]) => UpdateRow[]
  aMergeCandidate: (db: DatabaseSync, ts: string) => AdmitsUpdate
  decidedPastRoundLimit: (db: DatabaseSync, ts: string) => AdmitsUpdate
  rowsAdmitted: (db: DatabaseSync, query: string, admits: AdmitsUpdate) => UpdateRow[]
  openUpdates: (db: DatabaseSync, ts: string, rows: UpdateRow[]) => OpenUpdate[]
  aDependencyUpdateDue: string
  aMergeSentToUpdate: string
  aTaskInFlight: (queue: string, match: string) => string
  completed: 'completed'
  mergeRefused: 'merge_refused'
}

export interface UpdateBusWrites {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: Omit<BusOwnerAsk, 'need'> & { need: 'decision', lift: WaitLift }) => string
  assertHeld: (db: DatabaseSync, lease: Lease) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, outcome: BusEventDraft[]) => void
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, failure: BusFailure, silentMs: number, context: BusEventDraft[]) => BusAfterFailure
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, reason: string, context: BusEventDraft[]) => void
  isStaleLease: (error: unknown) => boolean
}

export type UpdateBus = UpdateBusReads & UpdateBusWrites

export interface UpdateSourceParts {
  bus: UpdateBus
  topPriority: string
}

function openPrsByCardPriority(topPriority: string, condition: string, column = ''): string {
  return openPrsWhere(`prs.pr, prs.card_id, prs.head, prs.verdict_on_head${column}`, `prs.base = '${MAIN_BRANCH}' AND prs.draft = 0 AND prs.card_id IS NOT NULL AND prs.head IS NOT NULL
    AND ${condition}`, `${cardPriorityOf('prs.card_id')} IS NOT '${topPriority}', prs.pr`)
}

function openPrsWithTheirUpdateCauses(bus: UpdateBusReads, topPriority: string): string {
  return openPrsByCardPriority(topPriority, '1', `, prs.mergeable, ${bus.aMergeSentToUpdate} AS sent_at, ${bus.aDependencyUpdateDue} AS dependency_due, ${bus.aTaskInFlight('answer', 'live.card_id = prs.card_id')} AS answering`)
}

function openPrsAMergeSentToUpdate(bus: UpdateBusReads, topPriority: string): string {
  return openPrsByCardPriority(topPriority, `sent_at IS NOT NULL`, `, ${bus.aMergeSentToUpdate} AS sent_at`)
}

interface UpdateCauses extends UpdateRow {
  mergeable: string | null
  sent_at: number | null
  dependency_due: number
  answering: number
}

function updateDue(bus: UpdateBusReads, order: UpdateOrder, mayMerge: AdmitsUpdate, decided: AdmitsUpdate): AdmitsUpdate {
  return (candidate) => {
    const row = candidate as UpdateCauses
    const ownWork = row.mergeable === 'dirty' ? row.answering === 0 : row.dependency_due === 1
    const turn = bus.holdsTheTurn(order, row.pr) || (decided(row) && bus.noTurnHeldBeside(order, row.pr))
    return turn && mayMerge(row) && (ownWork || row.sent_at !== null || order.needUpdate.has(row.pr!))
  }
}

function theRerunsMarked(bus: UpdateBusReads, db: DatabaseSync, taken: UpdateRow[]): UpdateRow[] {
  const pulls = all(db)
  return withTheRerunsMarked(bus.withTheHeadsARerunIsDueOn(db, pulls, taken), bus.withTheHeadsARerunIsDueOn(db, pulls, []))
}

export function updateCandidates(db: DatabaseSync, ts: string, { bus, topPriority }: UpdateSourceParts): QueuedUpdate[] {
  const due = updateDue(bus, bus.recordedOrder(db), bus.aMergeCandidate(db, ts), bus.decidedPastRoundLimit(db, ts))
  const rows = bus.rowsAdmitted(db, openPrsWithTheirUpdateCauses(bus, topPriority), due)
  return bus.openUpdates(db, ts, theRerunsMarked(bus, db, rows)).map(task => ({ ...task, queue: UPDATE_KIND }))
}

function updatesSpentBeforeAMergeSentThem(db: DatabaseSync, ts: string, { bus, topPriority }: UpdateSourceParts): UpdateRequeue[] {
  return (bus.rowsAdmitted(db, openPrsAMergeSentToUpdate(bus, topPriority), bus.aMergeCandidate(db, ts)) as (UpdateRow & { sent_at: number })[]).flatMap((row) => {
    const spent: UpdateRequeue = { task_key: bus.keyOf({ queue: UPDATE_KIND, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, decision: bus.decisionKeyOf(db, ts, row.card_id) }), queue: UPDATE_KIND, card_id: row.card_id, pr: row.pr, head: row.head, failure: Number(row.sent_at) }
    const task = bus.taskRow(db, spent.task_key)
    return task?.state === bus.completed && Number(task.event_id) < spent.failure ? [spent] : []
  })
}

export function updateSource(parts: UpdateSourceParts): UpdateSource {
  return { queue: UPDATE_KIND, requeue: (db, ts) => updatesSpentBeforeAMergeSentThem(db, ts, parts) }
}
