import type { CardEvent, CardEventReads, CardEventRow, CardEventsQuery } from '../../core/card-reads.js'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { aCardInStates, aDowngradeWaitOpenOn, cardBodiesWhere, cardPriorityOf, cardReadsOf, closedWaitIds, latestQuestionStopsWithTheirCard, notACardOf } from '../../core/card-reads.js'
import { CARD_ANSWERED, CARD_STOPPED, CARD_WAITING, OWNER_WAIT_OPENED, WITNESS_DOWNGRADE } from '../../core/events.js'

const TABLES = `
  CREATE TABLE cards (card_id INTEGER PRIMARY KEY, state TEXT, pr INTEGER, event_id INTEGER NOT NULL);
  CREATE TABLE card_bodies (card_id INTEGER PRIMARY KEY, admission_event_id INTEGER, text TEXT, card_line TEXT, branch TEXT, lane TEXT, who TEXT, priority TEXT, touches TEXT, creates TEXT, depends TEXT);
  CREATE TABLE owner_waits (id TEXT PRIMARY KEY, need TEXT NOT NULL, text TEXT NOT NULL, command TEXT, card_id INTEGER, pr INTEGER, state TEXT NOT NULL, answer TEXT, opened_at TEXT NOT NULL, event_id INTEGER);
`
const TS = '2026-12-02T08:00:00.000Z'

function tables(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(TABLES)
  return db
}

function noEvents(overrides: Partial<CardEventReads> = {}): CardEventReads {
  return {
    eitherJournal: 'either',
    events: () => [],
    latest: () => null,
    lastLaneTurns: () => new Map(),
    waitIdsClosedByAnEvent: () => new Set(),
    decisionsOfWaitOpenings: ids => new Map(ids.map(id => [id, null])),
    latestSessionHeartbeat: () => null,
    ...overrides,
  }
}

describe('the card reads shape the card tables and the events the bus passes in', () => {
  it('a card reads its line from its body and has no body without one', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (2, 'running', 31, 7), (1, NULL, NULL, 5)`)
    db.exec(`INSERT INTO card_bodies (card_id, card_line) VALUES (2, '#2 line')`)
    expect(cardReadsOf(db, noEvents()).cardsWithTheirLines()).toEqual([
      { id: 1, state: null, pr: null, line: null, body: false, event_id: 5 },
      { id: 2, state: 'running', pr: 31, line: '#2 line', body: true, event_id: 7 },
    ])
  })

  it('a lane turned by an event overrides the lane of the body', () => {
    const db = tables()
    db.exec(`INSERT INTO card_bodies (card_id, lane, who, priority, depends) VALUES (1, 'implement', 'shift', 'p1', '[3]'), (2, NULL, NULL, NULL, '4')`)
    const reads = cardReadsOf(db, noEvents({ lastLaneTurns: () => new Map([[2, 'done']]) }))
    expect(reads.cardBodyLanes()).toEqual([
      { card_id: 1, lane: 'implement', who: 'shift', priority: 'p1', depends: [3] },
      { card_id: 2, lane: null, who: null, priority: null, depends: [4] },
    ])
    expect(reads.lanesOfCards()).toEqual(new Map([[1, 'implement'], [2, 'done']]))
  })

  it('linked prs and the state events of cards in given states come from the cards table', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (1, 'running', 10, 5), (2, 'stopped', NULL, 6), (3, 'closed', 12, 7)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.linkedPrs()).toEqual(new Map([[1, 10], [3, 12]]))
    expect(reads.stateEventsOfCardsIn(['running', 'stopped'])).toEqual(new Map([[1, 5], [2, 6]]))
    expect(reads.stateEventsOfCardsIn([])).toEqual(new Map())
  })

  it('the last heartbeat keeps only text step and session', () => {
    const beat: CardEventRow = { ts: TS, pr: 9, head: 'abc', data: { step: 'review', session: 7 } }
    const reads = cardReadsOf(tables(), noEvents({ latestSessionHeartbeat: card => card === 1 ? beat : null }))
    expect(reads.lastHeartbeat(1)).toEqual({ ts: TS, pr: 9, head: 'abc', step: 'review', session: null })
    expect(reads.lastHeartbeat(2)).toBeNull()
  })

  it('open owner waits leave out those closed by an event, in number order, lifted by the window once a decision opened them', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at) VALUES
      ('Q10', 'decision', 'a', 1, 'open', '${TS}'),
      ('Q2', 'merge', 'b', 2, 'open', '${TS}'),
      ('Q3', 'decision', 'c', 3, 'open', '${TS}'),
      ('Q4', 'decision', 'd', 4, 'closed', '${TS}')`)
    const reads = cardReadsOf<'decision' | 'merge'>(db, noEvents({
      waitIdsClosedByAnEvent: () => new Set(['Q3']),
      decisionsOfWaitOpenings: ids => new Map(ids.map(id => [id, id === 'Q10' ? 'D-9' : null])),
    }))
    expect(reads.openOwnerWaits().map(wait => [wait.id, wait.need, wait.decision, wait.lifter])).toEqual([
      ['Q2', 'merge', null, 'owner'],
      ['Q10', 'decision', 'D-9', 'window'],
    ])
  })

  it('cards with a state leave out the stateless, and cards among given ids carry their state and pr', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (1, 'running', 10, 5), (2, NULL, NULL, 6), (3, 'stopped', NULL, 7)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.cardsWithAState()).toEqual(new Map([[1, 'running'], [3, 'stopped']]))
    expect(reads.cardsAmong([2, 3, 9])).toEqual(new Map([[2, { state: null, pr: null }], [3, { state: 'stopped', pr: null }]]))
    expect(reads.cardsAmong([1]).get(1)).toEqual({ state: 'running', pr: 10 })
  })

  it('wait reads come from the owner_waits projection: closed ids in id order, states among ids, open wait events per card', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at, event_id) VALUES
      ('Q5', 'decision', 'a', 1, 'closed', '${TS}', 50),
      ('Q3', 'merge', 'b', 2, 'closed', '${TS}', 30),
      ('Q7', 'decision', 'c', 1, 'open', '${TS}', 70),
      ('Q6', 'decision', 'd', 1, 'open', '${TS}', 60),
      ('Q8', 'command', 'e', NULL, 'open', '${TS}', 80)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.closedWaitIds()).toEqual(['Q3', 'Q5'])
    expect(reads.waitStatesAmong(['Q3', 'Q7', 'Q99'])).toEqual(new Map([['Q3', 'closed'], ['Q7', 'open']]))
    expect(reads.openWaitEventsByCard()).toEqual(new Map([[1, [60, 70]]]))
  })

  it('a wait by id carries its state whatever it is, and the open waits of a card come in event order', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, pr, state, opened_at, event_id) VALUES
      ('Q1', 'decision', 'a', 4, 12, 'closed', '${TS}', 10),
      ('Q2', 'merge', 'b', 4, NULL, 'open', '${TS}', 30),
      ('Q3', 'command', 'c', 4, NULL, 'open', '${TS}', 20),
      ('Q4', 'decision', 'd', NULL, NULL, 'open', '${TS}', 40)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.ownerWaitOf('Q1')).toEqual({ id: 'Q1', state: 'closed', need: 'decision', card_id: 4, pr: 12 })
    expect(reads.ownerWaitOf('Q4')).toEqual({ id: 'Q4', state: 'open', need: 'decision', card_id: null, pr: null })
    expect(reads.ownerWaitOf('Q9')).toBeNull()
    expect(reads.openWaitsOfCard(4).map(wait => wait.id)).toEqual(['Q3', 'Q2'])
    expect(reads.openWaitsOfCard(5)).toEqual([])
  })

  it('open card waits come in event order and leave out those closed by an event and those with no card', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at, event_id) VALUES
      ('Q9', 'decision', 'a', 1, 'open', '${TS}', 10),
      ('Q2', 'merge', 'b', 2, 'open', '${TS}', 20),
      ('Q3', 'decision', 'c', 1, 'open', '${TS}', 30),
      ('Q4', 'decision', 'd', NULL, 'open', '${TS}', 40),
      ('Q5', 'decision', 'e', 3, 'closed', '${TS}', 50)`)
    const reads = cardReadsOf(db, noEvents({ waitIdsClosedByAnEvent: () => new Set(['Q2']) }))
    expect(reads.openCardWaits()).toEqual([
      { id: 'Q9', need: 'decision', card: 1, since: TS, event_id: 10 },
      { id: 'Q3', need: 'decision', card: 1, since: TS, event_id: 30 },
    ])
    expect(reads.openWaitEventsByCard()).toEqual(new Map([[1, [10, 30]], [2, [20]]]))
  })

  it('a body line carries the card line, the branch and the lane, and a card with no body has none', () => {
    const db = tables()
    db.exec(`INSERT INTO card_bodies (card_id, card_line, branch, lane) VALUES (7, '#7 line', 'feat/seven', 'implement'), (8, NULL, NULL, NULL)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.bodyLineOf(7)).toEqual({ card_line: '#7 line', branch: 'feat/seven', lane: 'implement' })
    expect(reads.bodyLineOf(8)).toEqual({ card_line: null, branch: null, lane: null })
    expect(reads.bodyLineOf(9)).toBeNull()
  })

  it('the cards of a who are those whose body names it, in card order, with their state and pr', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (3, 'running', NULL, 5), (1, 'stopped', 12, 6), (2, 'running', NULL, 7)`)
    db.exec(`INSERT INTO card_bodies (card_id, who) VALUES (3, 'window'), (1, 'window'), (2, 'shift'), (4, 'window')`)
    expect(cardReadsOf(db, noEvents()).cardsOfWho('window')).toEqual([
      { id: 1, state: 'stopped', pr: 12 },
      { id: 3, state: 'running', pr: null },
    ])
  })

  it('the open decision waits of a card come in the order they were opened', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at) VALUES
      ('Q2', 'decision', 'later', 4, 'open', '2026-12-02T09:00:00.000Z'),
      ('Q1', 'decision', 'earlier', 4, 'open', '${TS}'),
      ('Q3', 'merge', 'not a decision', 4, 'open', '${TS}'),
      ('Q4', 'decision', 'closed', 4, 'closed', '${TS}'),
      ('Q5', 'decision', 'other card', 5, 'open', '${TS}')`)
    expect(cardReadsOf(db, noEvents()).openDecisionWaitsOfCard(4).map(wait => ({ ...wait }))).toEqual([
      { id: 'Q1', text: 'earlier' },
      { id: 'Q2', text: 'later' },
    ])
  })

  it('card states and state events among ids leave out the cards not asked for and those not in the state', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (1, 'dropped', NULL, 5), (2, NULL, NULL, 6), (3, 'dropped', NULL, 7), (4, 'running', NULL, 8)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.cardStatesAmong([1, 2, 9])).toEqual(new Map([[1, 'dropped'], [2, null]]))
    expect(reads.stateEventsAmong('dropped', [1, 4, 9])).toEqual(new Map([[1, 5]]))
  })

  it('a stop stands only while it is the latest turn of the card', () => {
    const turns: HeldEvent[] = [
      { id: 1, type: CARD_STOPPED, card: 4, data: { reason: 'question.agent' } },
      { id: 2, type: CARD_ANSWERED, card: 5, data: null },
      { id: 3, type: CARD_STOPPED, card: 5, data: null },
      { id: 4, type: CARD_ANSWERED, card: 5, data: null },
    ]
    const reads = cardReadsOf(tables(), noEvents(eventsHeld(turns)))
    expect(reads.standingStopOf(4)).toEqual({ id: 1, payload: { reason: 'question.agent' } })
    expect(reads.standingStopOf(5)).toBeNull()
    expect(reads.standingStopOf(6)).toBeNull()
  })

  it('closed waits of a card carry their answer in event order, and the type of the event that closed them when the bus holds it', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, answer, opened_at, event_id) VALUES
      ('Q2', 'decision', 'b', 4, 'closed', NULL, '${TS}', 20),
      ('Q1', 'decision', 'a', 4, 'closed', 'yes', '${TS}', 10),
      ('Q3', 'decision', 'c', 4, 'open', NULL, '${TS}', 30),
      ('Q4', 'decision', 'd', 5, 'closed', 'no', '${TS}', 40)`)
    const reads = cardReadsOf(db, noEvents(eventsHeld([{ id: 10, type: 'owner.wait.closed', card: 4, data: null }])))
    expect(reads.closedWaitAnswersOfCard(4)).toEqual([{ id: 'Q1', answer: 'yes' }, { id: 'Q2', answer: null }])
    expect(reads.closedWaitsOfCard(4)).toEqual([{ id: 'Q1', event_id: 10, type: 'owner.wait.closed' }])
    expect(closedWaitIds(db)).toEqual(['Q1', 'Q2', 'Q4'])
  })

  it('the closed wait texts of a card are the texts its openings asked for waits now closed', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at, event_id) VALUES ('Q1', 'decision', 'a', 4, 'closed', '${TS}', 10), ('Q2', 'decision', 'b', 4, 'open', '${TS}', 20)`)
    const openings: HeldEvent[] = [
      { id: 10, type: OWNER_WAIT_OPENED, card: 4, data: { id: 'Q1', text: 'grew by 3' } },
      { id: 20, type: OWNER_WAIT_OPENED, card: 4, data: { id: 'Q2', text: 'still open' } },
      { id: 30, type: OWNER_WAIT_OPENED, card: 5, data: { id: 'Q1', text: 'another card' } },
    ]
    expect(cardReadsOf(db, noEvents(eventsHeld(openings))).closedWaitTextsOf(4)).toEqual(['grew by 3'])
  })

  it('a downgrade wait is open on a card only when an open wait of the card was asked by a witness downgrade', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at, event_id) VALUES
      ('Q1', 'decision', 'a', 4, 'open', '${TS}', 10),
      ('Q2', 'decision', 'b', 5, 'open', '${TS}', 20),
      ('Q3', 'decision', 'c', 6, 'closed', '${TS}', 30)`)
    const asked: HeldEvent[] = [
      { id: 10, type: CARD_WAITING, card: 4, data: { reason: WITNESS_DOWNGRADE } },
      { id: 20, type: CARD_WAITING, card: 5, data: { reason: 'other' } },
      { id: 30, type: CARD_WAITING, card: 6, data: { reason: WITNESS_DOWNGRADE } },
    ]
    const reads = cardReadsOf(db, noEvents(eventsHeld(asked)))
    expect(reads.downgradeWaitOpenOn(4)).toBe(true)
    expect(reads.downgradeWaitOpenOn(5)).toBe(false)
    expect(reads.downgradeWaitOpenOn(6)).toBe(false)
  })

  it('the prs of open waits of a need include those an event already closed and leave out the closed and the prless', () => {
    const db = tables()
    db.exec(`INSERT INTO owner_waits (id, need, text, pr, state, opened_at) VALUES
      ('Q1', 'merge', 'a', 11, 'open', '${TS}'),
      ('Q2', 'merge', 'b', 11, 'open', '${TS}'),
      ('Q3', 'merge', 'c', NULL, 'open', '${TS}'),
      ('Q4', 'merge', 'd', 12, 'closed', '${TS}'),
      ('Q5', 'decision', 'e', 13, 'open', '${TS}'),
      ('Q6', 'merge', 'f', 14, 'open', '${TS}')`)
    const reads = cardReadsOf(db, noEvents({ waitIdsClosedByAnEvent: () => new Set(['Q6']) }))
    expect(reads.openWaitPrsOf('merge')).toEqual(new Set([11, 14]))
  })

  it('an admitted body carries its admission and its listed touches and creates', () => {
    const db = tables()
    db.exec(`INSERT INTO card_bodies (card_id, admission_event_id, touches, creates) VALUES (7, 40, '["a.ts","b.ts"]', '"c.ts"'), (8, 41, NULL, NULL)`)
    const reads = cardReadsOf(db, noEvents())
    expect(reads.admittedBodyOf(7)).toEqual({ admission_event_id: 40, touches: ['a.ts', 'b.ts'], creates: ['c.ts'] })
    expect(reads.admittedBodyOf(8)).toEqual({ admission_event_id: 41, touches: [], creates: [] })
    expect(reads.admittedBodyOf(9)).toBeNull()
  })

  it('the dependents of a card in a state are the bodies that list it in their depends, in card order', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (3, 'queued', NULL, 5), (2, 'queued', NULL, 6), (4, 'running', NULL, 7), (5, 'queued', NULL, 8), (6, 'queued', NULL, 9)`)
    db.exec(`INSERT INTO card_bodies (card_id, text, depends) VALUES (3, 'three', '[9, 1]'), (2, 'two', '9'), (4, 'four', '[9]'), (5, 'five', '["9"]'), (6, 'six', NULL), (7, 'seven', '[9]')`)
    expect(cardReadsOf(db, noEvents()).dependentsInStateOf(9, 'queued')).toEqual([{ id: 2, text: 'two' }, { id: 3, text: 'three' }])
  })
})

interface HeldEvent extends CardEvent {
  card: number | null
}

function eventsHeld(held: readonly HeldEvent[]): Partial<CardEventReads> {
  const matches = (query: CardEventsQuery) => (event: HeldEvent): boolean =>
    (query.types === undefined || query.types.includes(event.type))
    && (query.ids === undefined || query.ids.includes(event.id))
    && (query.card === undefined || query.card === event.card)
  return {
    events: query => held.filter(matches(query)),
    latest: query => held.filter(matches(query)).at(-1) ?? null,
  }
}

const EVENTS_TABLE = `CREATE TABLE events (id INTEGER PRIMARY KEY, type TEXT NOT NULL, card_id INTEGER, pr INTEGER, payload TEXT NOT NULL DEFAULT '{}', legacy INTEGER NOT NULL DEFAULT 0)`

function eventsWhere(alias: string, columns: string, condition: string): string {
  return `SELECT ${columns} FROM events AS ${alias} WHERE ${condition}`
}

function holds(db: DatabaseSync, condition: string): boolean {
  return (db.prepare(`SELECT ${condition} AS held`).get() as { held: number }).held === 1
}

describe('the card fragments a queue source splices into its candidate query read the card tables', () => {
  it('a card in states holds only for a card whose state is one of them', () => {
    const db = tables()
    db.exec(`INSERT INTO cards VALUES (1, 'closed', NULL, 5), (2, 'running', NULL, 6)`)
    expect(holds(db, aCardInStates('1', ['closed', 'merged']))).toBe(true)
    expect(holds(db, aCardInStates('2', ['closed', 'merged']))).toBe(false)
    expect(holds(db, aCardInStates('3', ['closed']))).toBe(false)
  })

  it('a card priority, the bodies where a condition holds, and not a card of a who read the bodies', () => {
    const db = tables()
    db.exec(`INSERT INTO card_bodies (card_id, who, priority) VALUES (2, 'window', 'p0'), (1, 'shift', 'p1')`)
    expect((db.prepare(`SELECT ${cardPriorityOf('2')} AS priority`).get() as { priority: string }).priority).toBe('p0')
    expect((db.prepare(cardBodiesWhere('body.card_id AS id', `body.priority IS NOT NULL`)).all() as { id: number }[]).map(row => row.id)).toEqual([1, 2])
    expect(holds(db, notACardOf('window')('1'))).toBe(true)
    expect(holds(db, notACardOf('window')('2'))).toBe(false)
  })

  it('a downgrade wait is open on a card only through an open wait of the card asked by a witness downgrade', () => {
    const db = tables()
    db.exec(EVENTS_TABLE)
    db.exec(`INSERT INTO events (id, type, card_id, payload) VALUES (10, '${CARD_WAITING}', 4, '{"reason":"${WITNESS_DOWNGRADE}"}'), (20, '${CARD_WAITING}', 5, '{"reason":"other"}'), (30, '${CARD_WAITING}', 6, '{"reason":"${WITNESS_DOWNGRADE}"}')`)
    db.exec(`INSERT INTO owner_waits (id, need, text, card_id, state, opened_at, event_id) VALUES ('Q1', 'decision', 'a', 4, 'open', '${TS}', 10), ('Q2', 'decision', 'b', 5, 'open', '${TS}', 20), ('Q3', 'decision', 'c', 6, 'closed', '${TS}', 30)`)
    expect([4, 5, 6].map(card => holds(db, aDowngradeWaitOpenOn(String(card), eventsWhere)))).toEqual([true, false, false])
  })

  it('the latest question stops come with the pr of their card, stopless cards left out', () => {
    const db = tables()
    db.exec(EVENTS_TABLE)
    db.exec(`INSERT INTO cards VALUES (4, 'stopped', 31, 5), (5, 'stopped', NULL, 6)`)
    db.exec(`INSERT INTO events (id, type, card_id, payload) VALUES (1, '${CARD_STOPPED}', 4, '{"reason":"question.agent"}'), (2, '${CARD_STOPPED}', 5, '{"reason":"other"}'), (3, '${CARD_STOPPED}', 7, '{"reason":"question.agent"}')`)
    const latestTurnOf = (card: string): string => `(SELECT max(turn.id) FROM events AS turn WHERE turn.card_id = ${card})`
    const rows = db.prepare(`SELECT stop.card_id, cards.pr FROM ${latestQuestionStopsWithTheirCard(latestTurnOf, eventsWhere)} ORDER BY stop.card_id`).all()
    expect(rows.map(row => ({ ...row }))).toEqual([{ card_id: 4, pr: 31 }, { card_id: 7, pr: null }])
  })
})
