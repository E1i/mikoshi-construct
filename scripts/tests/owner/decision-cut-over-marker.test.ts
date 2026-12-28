import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { DECISIONS_CUT_OVER } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { replayDifferences } from '../../core/session/report.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { BusFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, reportBusOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const openBusWait = openBusWaitOnFakeStore(Rejection)
const CARD = 1876
const TS = '2026-11-13T09:30:00.000Z'
const EVENT_COLUMNS = 'id, ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy'

const buses: BusFakeStore[] = []

afterEach(() => {
  buses.splice(0).forEach(store => store.db.close())
})

function bus(): BusFakeStore {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  buses.push(store)
  return store
}

function closedWaits(store: BusFakeStore): string[] {
  return Object.entries(waits(store)).flatMap(([id, wait]) => wait.state === 'closed' ? [id] : [])
}

function waitOnTheCard(store: BusFakeStore): string {
  return openBusWait(store.db, closedWaits(store), TS, 'policy', { need: 'decision', text: 'may it?', command: cardDecisionCommand(CARD), card: CARD })
}

function decide({ db }: BusFakeStore, decisionId: number, text: string): void {
  recordDecision(db, { decisionId, ts: TS, text: `[owner] ${text}`, cards: [CARD] }, DECISION_EVENT_READS)
}

function waits({ db }: BusFakeStore): Record<string, { state: string, answer: string | null }> {
  const rows = db.prepare('SELECT id, state, answer FROM owner_waits ORDER BY id').all() as { id: string, state: string, answer: string | null }[]
  return Object.fromEntries(rows.map(row => [row.id, { state: row.state, answer: row.answer }]))
}

function markers({ db }: BusFakeStore): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(DECISIONS_CUT_OVER) as { n: number }).n)
}

function replayed(from: BusFakeStore): BusFakeStore {
  const into = bus()
  const insert = into.db.prepare(`INSERT INTO events (${EVENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const row of from.db.prepare(`SELECT ${EVENT_COLUMNS} FROM events ORDER BY id`).all() as Record<string, string | number | null>[])
    insert.run(row.id!, row.ts!, row.type!, row.actor!, row.card_id!, row.pr!, row.head!, row.dedupe_key!, row.payload!, row.legacy!)
  into.reduce('pending', projectionsOnTheFake())
  return into
}

describe('a decision closes waits by text or card scope only before the bus\'s own cut-over marker', () => {
  it('a rebuilt bus gives the same wait closures as the live one across the cut-over marker', () => {
    const live = bus()
    const before = waitOnTheCard(live)
    decide(live, 1, 'it may')
    live.reduce('pending', projectionsOnTheFake())
    expect(markers(live)).toBe(1)
    const after = waitOnTheCard(live)
    decide(live, 2, `${after}: it may`)
    live.reduce('pending', projectionsOnTheFake())

    const closures = waits(live)
    expect(closures).toEqual({ [before]: { state: 'closed', answer: 'D-1' }, [after]: { state: 'open', answer: null } })
    const dump = live.dump()

    expect(waits(replayed(live))).toEqual(closures)
    const projections = projectionsOnTheFake()
    expect(replayDifferences(live.db, { ...projections, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections }) }).differences).toEqual([])
    live.reduce('rebuild', projectionsOnTheFake())
    expect(live.dump()).toBe(dump)
    expect(markers(live)).toBe(1)
  })

  it('on an empty journal the old fold closes nothing', () => {
    const fresh = bus()
    fresh.reduce('pending', projectionsOnTheFake())
    expect(markers(fresh)).toBe(1)
    const wait = waitOnTheCard(fresh)
    decide(fresh, 1, `${wait}: it may`)
    fresh.reduce('pending', projectionsOnTheFake())

    expect(waits(fresh)).toEqual({ [wait]: { state: 'open', answer: null } })
    expect(markers(fresh)).toBe(1)
  })
})
