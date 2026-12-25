import type { DecisionRepository } from '../../core/repositories/decision-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { Rejection } from '../../core/stored-event.js'
import { decisionHistory, decisionRows, recordedNumbers } from '../../policy/decisions/index.js'
import { BusFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { inForceDecisions, recordDecision } from '../bus/decisions-on.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RECORDED_AT = '2026-10-11T16:48:41.490Z'
const SECOND_AT = '2026-10-12T04:27:41.909Z'
const IMPORTED_AT = '2026-11-05T17:26:35.942Z'
const AFTER_THE_CUT = '2026-11-05T18:20:46.056Z'
const decisionsOf = (db: DatabaseSync): DecisionRepository => decisionRepositoryOf(db, DECISION_EVENT_READS)
const opened: BusFakeStore[] = []

afterEach(() => {
  for (const store of opened.splice(0))
    store.db.close()
})

function bus(): BusFakeStore {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  opened.push(store)
  return store
}

function imported(store: BusFakeStore, key: string, decisions: readonly { decision_id: number, text: string, scope: number[] }[]): void {
  store.append({ ts: IMPORTED_AT, type: 'decisions.imported', actor: 'netwatch', cardId: null, pr: null, head: null, dedupeKey: `decisions.imported:${key}`, payload: { decisions }, legacy: false })
  store.reduce('pending', projectionsOnTheFake())
}

function eventIdOf(db: DatabaseSync, decisionId: number): number {
  return Number((db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(`decision.recorded:${decisionId}`) as { id: number }).id)
}

function removeAsTheFoldBefore1604Did(db: DatabaseSync, decisionId: number): void {
  db.prepare('DELETE FROM decisions WHERE decision_id = ?').run(decisionId)
}

function tableRows(db: DatabaseSync): Record<string, unknown>[] {
  return db.prepare('SELECT * FROM decisions ORDER BY decision_id').all().map(row => ({ ...row }))
}

function recordTwo(store: BusFakeStore): void {
  recordDecision(store.db, { ts: RECORDED_AT, decisionId: 84, text: 'first.', cards: [] }, DECISION_EVENT_READS)
  recordDecision(store.db, { ts: SECOND_AT, decisionId: 90, text: 'second.', cards: [841], supersedes: [84] }, DECISION_EVENT_READS)
  store.reduce('pending', projectionsOnTheFake())
}

describe('the history of decisions reads the events', () => {
  it('every recorded decision reads in the history from its own event', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)
    removeAsTheFoldBefore1604Did(db, 84)

    expect(decisionHistory(decisionsOf(db))).toEqual([
      { decisionId: 84, text: 'first.', cards: [], supersedes: [], eventId: eventIdOf(db, 84), recordedAt: RECORDED_AT },
      { decisionId: 90, text: 'second.', cards: [841], supersedes: [84], eventId: eventIdOf(db, 90), recordedAt: SECOND_AT },
    ])
  })

  it('an import leaves the date of a recorded decision as its event wrote it', () => {
    const store = bus()
    const { db } = store
    recordDecision(db, { ts: RECORDED_AT, decisionId: 84, text: 'first.', cards: [] }, DECISION_EVENT_READS)
    store.reduce('pending', projectionsOnTheFake())
    const before = decisionHistory(decisionsOf(db))

    imported(store, 'reworded', [{ decision_id: 84, text: 'first, reworded in the file.', scope: [] }])

    const row = db.prepare('SELECT d.text, d.source, e.ts FROM decisions d JOIN events e ON e.id = d.event_id WHERE d.decision_id = 84').get() as { text: string, source: string, ts: string }
    expect(row).toEqual({ text: 'first, reworded in the file.', source: 'owner-decisions.md', ts: IMPORTED_AT })
    expect(decisionHistory(decisionsOf(db))).toEqual(before)
    expect(decisionRows(decisionsOf(db)).map(decision => decision.recordedAt)).toEqual([RECORDED_AT])
  })

  it('a decision an import leaves out stays in the history and the table keeps it archived', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)

    imported(store, 'without-both', [{ decision_id: 54, text: 'only in the file.', scope: [] }])

    expect(decisionHistory(decisionsOf(db)).map(decision => decision.decisionId)).toEqual([84, 90])
    expect(inForceDecisions(db)).toEqual([{ decisionId: 54, text: 'only in the file.', cards: [] }])
    expect(db.prepare('SELECT decision_id, state FROM decisions ORDER BY 1').all().map(row => ({ ...row }))).toEqual([
      { decision_id: 54, state: 'in-force' },
      { decision_id: 84, state: 'archived' },
      { decision_id: 90, state: 'archived' },
    ])
  })

  it('an import that leaves a decision out removes no row, and a rebuild folds the same table', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)
    imported(store, 'without-both', [{ decision_id: 54, text: 'only in the file.', scope: [] }])
    const table = tableRows(db)

    store.reduce('rebuild', projectionsOnTheFake())

    expect(table.map(row => row.decision_id)).toEqual([54, 84, 90])
    expect(tableRows(db)).toEqual(table)
  })

  it('a rebuild gives back a row the fold before #1604 removed and leaves the in-force set as it was', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)
    imported(store, 'lists-second', [{ decision_id: 90, text: 'second.', scope: [841] }])
    const inForce = inForceDecisions(db)
    removeAsTheFoldBefore1604Did(db, 84)

    store.reduce('rebuild', projectionsOnTheFake())

    expect(inForceDecisions(db)).toEqual(inForce)
    expect(tableRows(db).map(row => row.decision_id)).toEqual([84, 90])
  })

  it('the in-force set reads the table, not the history', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)

    expect(decisionHistory(decisionsOf(db)).map(decision => decision.decisionId)).toEqual([84, 90])
    expect(inForceDecisions(db)).toEqual([{ decisionId: 90, text: 'second.', cards: [841] }])
  })

  it('an import after the bus projects the file changes neither the table nor the history', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)
    decisionsOf(db).startProjecting(AFTER_THE_CUT)
    store.reduce('pending', projectionsOnTheFake())
    const history = decisionHistory(decisionsOf(db))
    const rows = decisionRows(decisionsOf(db))

    imported(store, 'after-the-cut', [{ decision_id: 84, text: 'late words.', scope: [] }])

    expect(decisionHistory(decisionsOf(db))).toEqual(history)
    expect(decisionRows(decisionsOf(db))).toEqual(rows)
  })

  it('a number stays given when its row has left the table, and a number only the file gave stays given too', () => {
    const store = bus()
    const { db } = store
    recordTwo(store)
    imported(store, 'file-number', [{ decision_id: 54, text: 'only in the file.', scope: [] }])
    removeAsTheFoldBefore1604Did(db, 84)

    expect(recordedNumbers(decisionsOf(db)).sort((a, b) => a - b)).toEqual([54, 84, 90])
  })

  it('a second event with a number already given is refused by the fold and moves neither the history nor the date', () => {
    const store = bus()
    const { db } = store
    recordDecision(db, { ts: RECORDED_AT, decisionId: 84, text: 'first.', cards: [] }, DECISION_EVENT_READS)
    store.append({ ts: SECOND_AT, type: 'decision.recorded', actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: 'decision.recorded:84:again', payload: { decision_id: 84, text: 'again.', scope: [], source: 'owner' }, legacy: false })
    store.reduce('pending', projectionsOnTheFake())

    expect(decisionHistory(decisionsOf(db))).toEqual([
      { decisionId: 84, text: 'first.', cards: [], supersedes: [], eventId: eventIdOf(db, 84), recordedAt: RECORDED_AT },
    ])
    expect(decisionRows(decisionsOf(db)).map(row => [row.number, row.text, row.recordedAt])).toEqual([[84, 'first.', RECORDED_AT]])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = 'reducer.rejected'`).get()).toEqual({ n: 1 })
  })

  it('a malformed event between two recorded decisions leaves both of them in the history', () => {
    const store = bus()
    const { db } = store
    recordDecision(db, { ts: RECORDED_AT, decisionId: 84, text: 'first.', cards: [] }, DECISION_EVENT_READS)
    store.append({ ts: RECORDED_AT, type: 'decision.recorded', actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: 'decision.recorded:malformed', payload: { decision_id: 'D-7', text: 'no number.', scope: [], source: 'owner' }, legacy: false })
    recordDecision(db, { ts: SECOND_AT, decisionId: 90, text: 'second.', cards: [] }, DECISION_EVENT_READS)

    expect(decisionHistory(decisionsOf(db)).map(decision => decision.decisionId)).toEqual([84, 90])
  })

  it.each([
    ['a word of someone other than the owner', 'netwatch', { decision_id: 7, text: 'forged.', scope: [], source: 'owner' }],
    ['a source other than the owner', 'owner', { decision_id: 7, text: 'forged.', scope: [], source: 'owner-decisions.md' }],
    ['an empty text', 'owner', { decision_id: 7, text: ' ', scope: [], source: 'owner' }],
    ['a decision number that is not a positive integer', 'owner', { decision_id: -7, text: 'no number.', scope: [], source: 'owner' }],
    ['a payload that is not an object', 'owner', 'not json'],
  ])('%s is no decision in the history', (_name, actor, payload) => {
    const store = bus()
    const { db } = store
    store.append({ ts: RECORDED_AT, type: 'decision.recorded', actor, cardId: null, pr: null, head: null, dedupeKey: 'decision.recorded:7', payload, legacy: false })

    expect(decisionHistory(decisionsOf(db))).toEqual([])
    store.reduce('pending', projectionsOnTheFake())
    expect(decisionHistory(decisionsOf(db))).toEqual([])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = 'reducer.rejected'`).get()).toEqual({ n: 1 })
  })
})
