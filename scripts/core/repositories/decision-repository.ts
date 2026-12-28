import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { CardStates, DecisionEnd, DecisionJournal, DecisionProjections, DecisionRepository, OwnerDecision, RecordedQuery, StoredDecision } from '../decisions/decision-tables.js'
import type { EventPayload } from '../events/events.js'
import type { StoredEvent } from '../events/stored-event.js'
import { allDecisions, decisionNumbers, decisionReadsOf, decisionsArchivedByAnEarlierVersion, decisionsOfEvent, dropTheStateColumn, holdsDecision, holdsDecisionOnTheCardAfter, insertDecision, keepsTheStateOfAnEarlierVersion, putDecisionInForce, removeDecision } from '../decisions/decision-tables.js'
import { OWNER } from '../decisions/inbox.js'
import { CLOSED_PLAN, DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_PROJECTED, OPEN_PLAN } from '../events/events.js'
import { payloadOf, Rejection } from '../events/stored-event.js'

export type { DecisionJournal, DecisionProjections, DecisionRepository, OwnerDecision, StoredDecision } from '../decisions/decision-tables.js'
export { decisionReadsOf } from '../decisions/decision-tables.js'

export interface DecisionPort {
  actorOf: (db: DatabaseSync, eventId: number) => string | null
  projectedBefore: (db: DatabaseSync, eventId?: number) => boolean
  expiredDecisionIds: (db: DatabaseSync, before?: number) => unknown[]
  importedDecisionIds: (db: DatabaseSync) => unknown[]
  recordedByTheOwner: (db: DatabaseSync, query?: RecordedQuery) => StoredEvent[]
  plansInState: (db: DatabaseSync, state: string) => string[]
  tsOf: (db: DatabaseSync, eventIds: readonly number[]) => Map<number, string>
  cardEnded: (state: string | null) => boolean
  waitIdsAmong: (db: DatabaseSync, ids: readonly string[]) => string[]
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  netwatch: string
  cardStates: (db: DatabaseSync, cardIds: readonly number[]) => CardStates
  reducePending: (db: DatabaseSync, projections: DecisionProjections) => void
}

function rowsOf(db: DatabaseSync, port: DecisionPort): StoredDecision[] {
  const stored = allDecisions(db)
  const tsOf = port.tsOf(db, stored.map(row => row.eventId))
  return stored.flatMap(({ eventId, ...row }) => {
    const ts = tsOf.get(eventId)
    return ts === undefined ? [] : [{ ...row, ts }]
  })
}

function recordedEvent({ ts, decisionId, text, cards, supersedes = [], release = null, standing = false }: OwnerDecision): BusEvent {
  return {
    ts,
    type: DECISION_RECORDED,
    actor: OWNER,
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${DECISION_RECORDED}:${decisionId}`,
    payload: { decision_id: decisionId, text, scope: cards, source: OWNER, ...(supersedes.length === 0 ? {} : { supersedes }), ...(release === null ? {} : { release }), ...(standing ? { standing } : {}) },
    legacy: false,
  }
}

function expiredEvent(ts: string, actor: string, decisionId: number, reason: DecisionEnd): BusEvent {
  return { ts, type: DECISION_EXPIRED, actor, cardId: null, pr: null, head: null, dedupeKey: `${DECISION_EXPIRED}:${decisionId}:${reason}`, payload: { decision_id: decisionId, reason } satisfies EventPayload<typeof DECISION_EXPIRED>, legacy: false }
}

function projectedEvent(ts: string, actor: string): BusEvent {
  return { ts, type: DECISIONS_PROJECTED, actor, cardId: null, pr: null, head: null, dedupeKey: DECISIONS_PROJECTED, payload: {}, legacy: false }
}

function ownersScopeNames(event: StoredEvent, cardId: number): boolean {
  try {
    const { scope, source } = payloadOf(event)
    return source === OWNER && Array.isArray(scope) && scope.includes(cardId)
  }
  catch (error) {
    if (error instanceof Rejection)
      return false
    throw error
  }
}

export function decisionJournalOf(db: DatabaseSync, port: DecisionPort): DecisionJournal {
  return {
    ...decisionReadsOf(db),
    netwatch: port.netwatch,
    decidedOnTheCardAfter: (eventId, cardId) => holdsDecisionOnTheCardAfter(db, eventId, cardId)
      || port.recordedByTheOwner(db, { since: eventId, mentions: String(cardId) }).some(event => ownersScopeNames(event, cardId)),
    holds: decisionId => holdsDecision(db, decisionId),
    rows: () => rowsOf(db, port),
    numbers: () => decisionNumbers(db),
    importedNumbers: () => port.importedDecisionIds(db).map(Number),
    expiredNumbers: before => port.expiredDecisionIds(db, before).map(Number),
    ofEvent: eventId => decisionsOfEvent(db, eventId),
    recordedByTheOwner: query => port.recordedByTheOwner(db, query),
    actorOf: eventId => port.actorOf(db, eventId),
    projectedBefore: eventId => port.projectedBefore(db, eventId),
    cardStates: cardIds => port.cardStates(db, cardIds),
    cardEnded: state => port.cardEnded(state),
    openReleases: () => port.plansInState(db, OPEN_PLAN),
    closedReleases: () => port.plansInState(db, CLOSED_PLAN),
    waitIdsAmong: ids => port.waitIdsAmong(db, ids),
    record: decision => port.appendEvent(db, recordedEvent(decision)),
    expire: (ts, decisionId, reason) => port.appendEvent(db, expiredEvent(ts, port.netwatch, decisionId, reason)),
    startProjecting: ts => port.appendEvent(db, projectedEvent(ts, port.netwatch)),
    reducePending: projections => port.reducePending(db, projections),
  }
}

export function decisionRepositoryOf(db: DatabaseSync, port: DecisionPort): DecisionRepository {
  return {
    ...decisionJournalOf(db, port),
    insert: entry => insertDecision(db, entry),
    putInForce: entry => putDecisionInForce(db, entry),
    remove: decisionId => removeDecision(db, decisionId),
  }
}

export interface ArchivedDecisionsPort extends Pick<DecisionPort, 'appendEvent' | 'netwatch'> {
  inTransaction: (db: DatabaseSync, work: () => void) => void
  reduceTheEnds: (db: DatabaseSync) => void
}

export function endDecisionsArchivedByAnEarlierVersion(db: DatabaseSync, { appendEvent, netwatch, inTransaction, reduceTheEnds }: ArchivedDecisionsPort, now: Date): void {
  if (decisionsArchivedByAnEarlierVersion(db).length === 0)
    return
  inTransaction(db, () => {
    for (const decisionId of decisionsArchivedByAnEarlierVersion(db))
      appendEvent(db, expiredEvent(now.toISOString(), netwatch, decisionId, 'archived'))
  })
  reduceTheEnds(db)
}

export function dropTheStateOfAnEarlierVersion(db: DatabaseSync, { inTransaction }: Pick<ArchivedDecisionsPort, 'inTransaction'>): void {
  if (!keepsTheStateOfAnEarlierVersion(db))
    return
  inTransaction(db, () => {
    if (keepsTheStateOfAnEarlierVersion(db) && decisionsArchivedByAnEarlierVersion(db).length === 0)
      dropTheStateColumn(db)
  })
}
