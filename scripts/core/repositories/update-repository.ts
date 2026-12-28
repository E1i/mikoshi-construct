import type { DatabaseSync } from 'node:sqlite'
import type { CardEventReads } from '../card/card-reads.js'
import type { BusEventRow, BusEventsQuery, BusQueueName } from '../ports/bus-contract.js'
import type { PrRow } from '../pr/pr-readings.js'
import { MAIN_BRANCH } from '../../ports/identifier-shapes.js'
import { cardPriorityOf, cardReadsOf } from '../card/card-reads.js'
import { POLICY_DENIED, SHARD_EXPIRED, SHARD_ISSUED, SHARD_REVOKED } from '../events/events.js'
import { all, ofPr, openPrsWhere } from '../pr/pr-readings.js'

const MERGE = 'merge'
const NEVER = 0

type ReadEvents = UpdateRepository['events']

export interface UpdateRow {
  pr: number | null
  card_id: number
  head: string | null
  verdict_on_head?: string | null
  action?: string
}

export interface UpdateCauses extends UpdateRow {
  mergeable: string | null
  sent_at: number | null
  dependency_due: number
  answering: number
}

export interface SentToUpdate extends UpdateRow {
  mergeable: string | null
  sent_at: number
}

export interface OpenUpdate {
  cardId: number
  pr?: number
  head?: string
  decision?: number
  action?: string
}

export interface QueuedUpdate extends OpenUpdate {
  queue: BusQueueName
}

export interface UpdateOrder {
  groups: readonly { prs: readonly number[], turn: number | null }[]
  needUpdate: ReadonlySet<number>
}

export interface UpdateTaskState {
  state: string
  event_id: number
}

export interface WithTheRerunsDue {
  rows: UpdateRow[]
  due: UpdateRow[]
}

export type AdmitsUpdate = (row: UpdateRow) => boolean

export interface UpdateBusReads {
  cardReads: (db: DatabaseSync) => CardEventReads
  events: (db: DatabaseSync, query: BusEventsQuery) => BusEventRow[]
  taskRow: (db: DatabaseSync, key: string) => UpdateTaskState | undefined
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

export interface UpdateRepository extends Pick<UpdateBusReads, 'keyOf' | 'holdsTheTurn' | 'noTurnHeldBeside' | 'completed' | 'mergeRefused'> {
  openPrsWithTheirUpdateCauses: (admits: (row: UpdateCauses) => boolean) => UpdateRow[]
  openPrsAMergeSentToUpdate: (admits: (row: SentToUpdate) => boolean) => SentToUpdate[]
  prsWaitingOnlyForTheOwnerMerge: (ts: string) => ReadonlySet<number>
  recordedOrder: () => UpdateOrder
  aMergeCandidate: (ts: string) => AdmitsUpdate
  decidedPastRoundLimit: (ts: string) => AdmitsUpdate
  decisionKeyOf: (ts: string, cardId: number) => number | undefined
  openUpdates: (ts: string, rows: UpdateRow[]) => OpenUpdate[]
  withTheRerunsDue: (taken: UpdateRow[]) => WithTheRerunsDue
  rerunDueOn: (pull: PrRow | null, head: string) => boolean
  prByNumber: (pr: number) => PrRow | null
  events: (query: BusEventsQuery) => BusEventRow[]
  taskByKey: (key: string) => UpdateTaskState | undefined
}

function openPrsByCardPriority(topPriority: string, condition: string, column = ''): string {
  return openPrsWhere(`prs.pr, prs.card_id, prs.head, prs.verdict_on_head${column}`, `prs.base = '${MAIN_BRANCH}' AND prs.draft = 0 AND prs.card_id IS NOT NULL AND prs.head IS NOT NULL
    AND ${condition}`, `${cardPriorityOf('prs.card_id')} IS NOT '${topPriority}', prs.pr`)
}

function openPrsWithTheirUpdateCauses(port: UpdateBusReads, topPriority: string): string {
  return openPrsByCardPriority(topPriority, '1', `, prs.mergeable, ${port.aMergeSentToUpdate} AS sent_at, ${port.aDependencyUpdateDue} AS dependency_due, ${port.aTaskInFlight('answer', 'live.card_id = prs.card_id')} AS answering`)
}

function openPrsAMergeSentToUpdate(port: UpdateBusReads, topPriority: string): string {
  return openPrsByCardPriority(topPriority, `sent_at IS NOT NULL`, `, prs.mergeable, ${port.aMergeSentToUpdate} AS sent_at`)
}

function newestWindowShardInForce(events: ReadEvents, ts: string): number {
  const ended = new Set(events({ types: [SHARD_REVOKED, SHARD_EXPIRED] }).map(event => event.data?.id))
  const inForce = events({ types: [SHARD_ISSUED], newestFirst: true }).find(({ data }) =>
    data?.window === true && !ended.has(data.id) && typeof data.until === 'string' && Date.parse(data.until) > Date.parse(ts))
  return inForce?.id ?? NEVER
}

function lastAuthorityDenialOfTheMerge(events: ReadEvents, pr: number): number {
  return events({ types: [POLICY_DENIED], pr, newestFirst: true }).find(({ data }) => data?.command === MERGE && data.kind === 'authority')?.id ?? NEVER
}

function prsWaitingOnlyForTheOwnerMerge(db: DatabaseSync, port: UpdateBusReads, ts: string): ReadonlySet<number> {
  const waiting = cardReadsOf(db, port.cardReads(db)).openWaitPrsOf(MERGE)
  if (waiting.size === 0)
    return waiting
  const events: ReadEvents = query => port.events(db, query)
  const shard = newestWindowShardInForce(events, ts)
  return new Set([...waiting].filter(pr => shard <= lastAuthorityDenialOfTheMerge(events, pr)))
}

export function updateRepositoryOf(db: DatabaseSync, port: UpdateBusReads, topPriority: string): UpdateRepository {
  return {
    keyOf: port.keyOf,
    holdsTheTurn: port.holdsTheTurn,
    noTurnHeldBeside: port.noTurnHeldBeside,
    completed: port.completed,
    mergeRefused: port.mergeRefused,
    openPrsWithTheirUpdateCauses: admits => port.rowsAdmitted(db, openPrsWithTheirUpdateCauses(port, topPriority), row => admits(row as UpdateCauses)),
    openPrsAMergeSentToUpdate: admits => port.rowsAdmitted(db, openPrsAMergeSentToUpdate(port, topPriority), row => admits(row as SentToUpdate)) as SentToUpdate[],
    prsWaitingOnlyForTheOwnerMerge: ts => prsWaitingOnlyForTheOwnerMerge(db, port, ts),
    recordedOrder: () => port.recordedOrder(db),
    aMergeCandidate: ts => port.aMergeCandidate(db, ts),
    decidedPastRoundLimit: ts => port.decidedPastRoundLimit(db, ts),
    decisionKeyOf: (ts, cardId) => port.decisionKeyOf(db, ts, cardId),
    openUpdates: (ts, rows) => port.openUpdates(db, ts, rows),
    withTheRerunsDue: (taken) => {
      const pulls = all(db)
      return { rows: port.withTheHeadsARerunIsDueOn(db, pulls, taken), due: port.withTheHeadsARerunIsDueOn(db, pulls, []) }
    },
    rerunDueOn: (pull, head) => port.rerunDueOn(db, pull, head),
    prByNumber: pr => ofPr(db, pr),
    events: query => port.events(db, query),
    taskByKey: key => port.taskRow(db, key),
  }
}
