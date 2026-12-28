import type { BoardPageRepository } from '../../cli/board-page/bus-port.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ANSWER_STEP, CARD_STARTED, PR_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore, sessionBusOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { storedByKey } = sessionBusOnFakeStore(DatabaseSync, Rejection, {})
const CARD = 3175
const OTHER = 3176
const IN_WORK = 'in work'
const TS = '2026-12-25T10:00:00.000Z'
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

function bench(): { db: DatabaseSync, board: BoardPageRepository } {
  const db = openBus(':memory:')
  opened.push(db)
  return { db, board: boardOnTheFake(db) }
}

function append(db: DatabaseSync, type: string, dedupeKey: string, cardId: number | null): number {
  appendEvent(db, { ts: TS, type, actor: 'policy', cardId, pr: null, head: null, dedupeKey, payload: {}, legacy: false })
  return storedByKey(db, dedupeKey).id
}

function pullRequest(db: DatabaseSync, pr: number, row: { card: number, state: string, verdict: string | null, head: string | null }): void {
  const event = append(db, PR_OPENED, `opened:${pr}`, row.card)
  db.prepare('INSERT INTO prs (pr, card_id, base, head, state, verdict_on_head, event_id) VALUES (?, ?, \'main\', ?, ?, ?, ?)').run(pr, row.card, row.head, row.state, row.verdict, event)
}

function cardIn(db: DatabaseSync, card: number, state: string): number {
  const event = append(db, CARD_STARTED, `started:${card}`, card)
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, ?)').run(card, state, event)
  return event
}

describe('the board reads the bus only through its repository', () => {
  it('the board repository answers the open passes without handing out the connection', () => {
    const { db, board } = bench()
    pullRequest(db, 11, { card: CARD, state: 'open', verdict: 'pass', head: 'a1' })
    pullRequest(db, 12, { card: CARD, state: 'open', verdict: 'changes', head: 'a2' })
    pullRequest(db, 13, { card: CARD, state: 'open', verdict: null, head: 'a3' })
    pullRequest(db, 14, { card: CARD, state: 'merged', verdict: 'pass', head: 'a4' })
    pullRequest(db, 15, { card: CARD, state: 'open', verdict: 'pass', head: null })
    pullRequest(db, 16, { card: OTHER, state: 'open', verdict: 'pass', head: 'a6' })

    expect(board.openPasses()).toEqual([{ pr: 11, head: 'a1' }, { pr: 16, head: 'a6' }])
    expect(Object.values(board)).not.toContain(db)
  })

  it('the pull requests of a card and the head of one are read by their numbers', () => {
    const { db, board } = bench()
    pullRequest(db, 11, { card: CARD, state: 'closed', verdict: null, head: 'a1' })
    pullRequest(db, 12, { card: OTHER, state: 'open', verdict: null, head: 'a2' })
    pullRequest(db, 13, { card: CARD, state: 'open', verdict: null, head: 'a3' })

    expect(board.pullRequestsOfCard(CARD)).toEqual([11, 13])
    expect([board.headOf(12), board.headOf(99)]).toEqual(['a2', null])
  })

  it('the last event of each card in the asked states comes in the order of the journal', () => {
    const { db, board } = bench()
    expect(board.lastEventsOfCardsIn([IN_WORK])).toEqual([])

    cardIn(db, CARD, IN_WORK)
    const started = cardIn(db, OTHER, IN_WORK)
    const settled = 3177
    cardIn(db, settled, 'merged')
    const step = append(db, ANSWER_STEP, 'step', CARD)
    append(db, ANSWER_STEP, 'step of the settled card', settled)

    expect(board.lastEventsOfCardsIn([IN_WORK])).toEqual([
      { id: started, cardId: OTHER, type: CARD_STARTED, ts: TS },
      { id: step, cardId: CARD, type: ANSWER_STEP, ts: TS },
    ])
  })
})
