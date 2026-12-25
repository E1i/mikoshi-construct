import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { CardStates, DecisionJournal, DecisionProjections, DecisionRepository, OwnerDecision, StoredDecision } from '../decision-tables.js'
import type { EventPayload } from '../events.js'
import type { StoredEvent } from '../stored-event.js'
import { allDecisions, archiveDecision, decisionNumbers, decisionReadsOf, decisionsOfEvent, holdsDecision, insertDecision, putDecisionInForce, scopedDecisionsInForce, supersededDecisionNumbers } from '../decision-tables.js'
import { DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_PROJECTED } from '../events.js'
import { OWNER } from '../inbox.js'

export type { DecisionJournal, DecisionProjections, DecisionRepository, OwnerDecision, StoredDecision } from '../decision-tables.js'
export { decisionReadsOf } from '../decision-tables.js'

export interface DecisionPort {
  actorOf: (db: DatabaseSync, eventId: number) => string | null
  projectedBefore: (db: DatabaseSync, eventId?: number) => boolean
  expiredDecisionIds: (db: DatabaseSync) => unknown[]
  recordedByTheOwner: (db: DatabaseSync) => StoredEvent[]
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

function recordedEvent({ ts, decisionId, text, cards, supersedes = [] }: OwnerDecision): BusEvent {
  return {
    ts,
    type: DECISION_RECORDED,
    actor: OWNER,
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${DECISION_RECORDED}:${decisionId}`,
    payload: { decision_id: decisionId, text, scope: cards, source: OWNER, ...(supersedes.length === 0 ? {} : { supersedes }) },
    legacy: false,
  }
}

function expiredEvent(ts: string, actor: string, decisionId: number, until: string): BusEvent {
  return { ts, type: DECISION_EXPIRED, actor, cardId: null, pr: null, head: null, dedupeKey: `${DECISION_EXPIRED}:${decisionId}:${until}`, payload: { decision_id: decisionId, until } satisfies EventPayload<typeof DECISION_EXPIRED>, legacy: false }
}

function projectedEvent(ts: string, actor: string): BusEvent {
  return { ts, type: DECISIONS_PROJECTED, actor, cardId: null, pr: null, head: null, dedupeKey: DECISIONS_PROJECTED, payload: {}, legacy: false }
}

export function decisionJournalOf(db: DatabaseSync, port: DecisionPort): DecisionJournal {
  return {
    ...decisionReadsOf(db),
    netwatch: port.netwatch,
    holds: decisionId => holdsDecision(db, decisionId),
    scopedInForce: () => scopedDecisionsInForce(db),
    rows: () => rowsOf(db, port),
    numbers: () => decisionNumbers(db),
    supersededNumbers: () => supersededDecisionNumbers(db),
    expiredNumbers: () => port.expiredDecisionIds(db).map(Number),
    ofEvent: eventId => decisionsOfEvent(db, eventId),
    recordedByTheOwner: () => port.recordedByTheOwner(db),
    actorOf: eventId => port.actorOf(db, eventId),
    projectedBefore: eventId => port.projectedBefore(db, eventId),
    cardStates: cardIds => port.cardStates(db, cardIds),
    cardEnded: state => port.cardEnded(state),
    waitIdsAmong: ids => port.waitIdsAmong(db, ids),
    record: decision => port.appendEvent(db, recordedEvent(decision)),
    expire: (ts, decisionId, until) => port.appendEvent(db, expiredEvent(ts, port.netwatch, decisionId, until)),
    startProjecting: ts => port.appendEvent(db, projectedEvent(ts, port.netwatch)),
    reducePending: projections => port.reducePending(db, projections),
  }
}

export function decisionRepositoryOf(db: DatabaseSync, port: DecisionPort): DecisionRepository {
  return {
    ...decisionJournalOf(db, port),
    insert: (entry, supersedes) => insertDecision(db, entry, supersedes),
    putInForce: entry => putDecisionInForce(db, entry),
    archive: decisionId => archiveDecision(db, decisionId),
  }
}
