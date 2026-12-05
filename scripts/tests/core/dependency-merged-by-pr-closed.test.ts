import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { BACKFILL_SOURCE } from '../../core/backfill-source.js'
import { dependencyWaitOf } from '../../core/dependency-wait.js'
import { CARD_ADMITTED, CARD_VERIFIED, MERGE_DONE, PR_CLOSED, PR_OBSERVED, PR_OPENED } from '../../core/events.js'

const CARD = 2693
const PR = 2242
const DEPENDENCY = 2670
const DEPENDENCY_PR = 2226
const HEAD = 'a'.repeat(40)
const SETTLED_UPDATE_STATES = ['completed', 'withdrawn', 'stopped'] as const

const WAIT = dependencyWaitOf({ admitted: CARD_ADMITTED, backfillSource: BACKFILL_SOURCE, mergeDone: MERGE_DONE, prClosed: PR_CLOSED, prOpened: PR_OPENED, prObserved: PR_OBSERVED, settledUpdateStates: SETTLED_UPDATE_STATES, verified: CARD_VERIFIED })

const THE_SHAPE_THE_WAIT_READS = `
CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, type TEXT NOT NULL, actor TEXT, card_id INTEGER, pr INTEGER, head TEXT, dedupe_key TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0);
CREATE TABLE prs (pr INTEGER PRIMARY KEY, card_id INTEGER, head TEXT, verdict_on_head TEXT);
CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, queue TEXT NOT NULL, pr INTEGER, head TEXT, state TEXT NOT NULL, event_id INTEGER NOT NULL);
`

const buses: DatabaseSync[] = []

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function put(db: DatabaseSync, type: string, card: number, pr: number | null, head: string | null, payload: Record<string, unknown>): void {
  db.prepare('INSERT INTO events (ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)')
    .run('2026-12-05T00:00:00.000Z', type, 'netwatch', card, pr, head, `${type}:${card}:${pr}:${JSON.stringify(payload)}`, JSON.stringify(payload))
}

function changesCardWhoseDependencyClosed(merged: boolean): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  buses.push(db)
  db.exec(THE_SHAPE_THE_WAIT_READS)
  put(db, CARD_ADMITTED, CARD, null, null, { lane: 'lane-1', depends: [DEPENDENCY] })
  put(db, PR_CLOSED, DEPENDENCY, DEPENDENCY_PR, null, { merged })
  put(db, PR_OPENED, CARD, PR, HEAD, { head: HEAD })
  db.prepare('INSERT INTO prs (pr, card_id, head, verdict_on_head) VALUES (?, ?, ?, ?)').run(PR, CARD, HEAD, 'changes')
  return db
}

function answerCandidatesOf(db: DatabaseSync): number[] {
  return (db.prepare(`SELECT prs.pr FROM prs WHERE prs.verdict_on_head = 'changes' AND NOT ${WAIT.held}`).all({ merged_cards: '[]' }) as { pr: number }[]).map(row => Number(row.pr))
}

describe('a dependency merged by pr.closed alone', () => {
  it('a dependency closed merged by pr.closed alone does not hold the answer', () => {
    const db = changesCardWhoseDependencyClosed(true)

    expect(WAIT.unmergedDependenciesOf(db, [], CARD)).toEqual([])
    expect(answerCandidatesOf(db)).toEqual([PR])
  })

  it('a dependency closed without a merge still holds the answer', () => {
    const db = changesCardWhoseDependencyClosed(false)

    expect(WAIT.unmergedDependenciesOf(db, [], CARD)).toEqual([DEPENDENCY])
    expect(answerCandidatesOf(db)).toEqual([])
  })

  it('a pr.closed merged on another card does not count for the dependency', () => {
    const db = changesCardWhoseDependencyClosed(false)
    put(db, PR_CLOSED, DEPENDENCY + 1, DEPENDENCY_PR + 1, null, { merged: true })

    expect(WAIT.unmergedDependenciesOf(db, [], CARD)).toEqual([DEPENDENCY])
  })
})
