import type { CardEventReads, CardEventRow } from '../../core/card-reads.js'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { cardReadsOf } from '../../core/card-reads.js'

const TABLES = `
  CREATE TABLE cards (card_id INTEGER PRIMARY KEY, state TEXT, pr INTEGER, event_id INTEGER NOT NULL);
  CREATE TABLE card_bodies (card_id INTEGER PRIMARY KEY, card_line TEXT, branch TEXT, lane TEXT, who TEXT, priority TEXT, depends TEXT);
  CREATE TABLE owner_waits (id TEXT PRIMARY KEY, need TEXT NOT NULL, text TEXT NOT NULL, command TEXT, card_id INTEGER, pr INTEGER, state TEXT NOT NULL, opened_at TEXT NOT NULL, event_id INTEGER);
`
const TS = '2026-12-02T08:00:00.000Z'

function tables(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(TABLES)
  return db
}

function noEvents(overrides: Partial<CardEventReads> = {}): CardEventReads {
  return {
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
})
