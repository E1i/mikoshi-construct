import type { ShiftTask } from '../../../src/card/task-file.js'
import type { CardDecisionTurn } from '../../core/decisions/card-decisions.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { busCardDecisions, CARD_DECISIONS_HEADING, cardDecisionBlock, cardFragmentsQuery, continuesTheCard, oneContinuationPerCard, withCardDecisions } from '../../core/decisions/card-decisions.js'
import { Rejection } from '../../core/events/stored-event.js'
import { ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { BusFakeStore, continuationReadsOnFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { cardDecisionLines } from '../bus/rules-on.js'

const CONTINUATION_READS = continuationReadsOnFakeStore(Rejection, (db, cardId) => pullsOfCard(db, cardId).filter(row => row.state === 'open').at(-1) ?? null)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-11-08T10:00:00Z')
const CARD = 1719
const OTHER_CARD = 1720
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function storeAt(file: string): BusFakeStore {
  return new BusFakeStore(new DatabaseSync(file), Rejection)
}

function openStore(file: string): DatabaseSync {
  return storeAt(file).db
}

function busWithDecisions(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'card-decisions-'))
  roots.push(root)
  const file = path.join(root, 'bus.db')
  const store = storeAt(file)
  const { db } = store
  recordDecision(db, { ts: NOW.toISOString(), decisionId: 1, text: 'every card.', cards: [] }, DECISION_EVENT_READS)
  recordDecision(db, { ts: NOW.toISOString(), decisionId: 2, text: 'this card.', cards: [CARD] }, DECISION_EVENT_READS)
  recordDecision(db, { ts: NOW.toISOString(), decisionId: 3, text: 'another card.', cards: [OTHER_CARD] }, DECISION_EVENT_READS)
  store.reduce('pending', projectionsOnTheFake())
  db.close()
  return file
}

function turn(fields: Partial<CardDecisionTurn>): CardDecisionTurn {
  return { decision: 2, decided_at: 10, card_id: CARD, pr: 900, head: 'a'.repeat(40), card_body: null, last_review: null, owner_stop: null, ...fields }
}

interface AnswerTask {
  queue: 'answer'
  cardId: number
  pr: number
  head: string
  decision?: number
}

function answerTask(cardId: number, decision?: number): AnswerTask {
  return { queue: 'answer', cardId, pr: 900, head: 'a'.repeat(40), decision }
}

describe('the decisions of a card in a session prompt', () => {
  it('a card sees the decisions bound to it and the unbound ones, never another card\'s', () => {
    const file = busWithDecisions()
    expect(busCardDecisions(openStore, file, cardDecisionLines, () => NOW)(CARD)).toEqual(['D-1: every card.', 'D-2: this card.'])
    const db = openStore(file)
    expect(cardDecisionLines(db, OTHER_CARD, NOW)).toEqual(['D-1: every card.', 'D-3: another card.'])
    db.close()
  })

  it('a bus that does not exist yet gives no decisions', () => {
    expect(busCardDecisions(openStore, path.join(tmpdir(), 'no-such-dir-card-decisions', 'bus.db'), () => ['D-1: never read.'])(CARD)).toEqual([])
  })

  it('the block opens with the heading, and no decisions give no block and leave the task as it was', () => {
    expect(cardDecisionBlock(['D-2: this card.'])).toEqual([CARD_DECISIONS_HEADING, 'D-2: this card.'])
    expect(cardDecisionBlock([])).toEqual([])
    const task = { body: `#${CARD} body`, card: { id: CARD } } as unknown as ShiftTask
    expect(withCardDecisions(task, ['D-2: this card.']).body).toBe(`#${CARD} body\n\n${CARD_DECISIONS_HEADING}\nD-2: this card.`)
    expect(withCardDecisions(task, [])).toBe(task)
  })
})

describe('a card decision continues the card', () => {
  const pastTheLimit = (): boolean => true
  const withinTheLimit = (): boolean => false

  it('a decision after a question.owner stop continues the card, with or without a pull request', () => {
    expect(continuesTheCard(turn({ owner_stop: 5 }), withinTheLimit)).toBe(true)
    expect(continuesTheCard(turn({ owner_stop: 5, pr: null }), withinTheLimit)).toBe(true)
  })

  it('past the round limit only a decision recorded after the last review continues the card', () => {
    expect(continuesTheCard(turn({ last_review: 9 }), pastTheLimit)).toBe(true)
    expect(continuesTheCard(turn({ last_review: 11 }), pastTheLimit)).toBe(false)
    expect(continuesTheCard(turn({ last_review: 9 }), withinTheLimit)).toBe(false)
    expect(continuesTheCard(turn({ pr: null }), pastTheLimit)).toBe(false)
  })

  it('the turn reads the card through the fragments the queue passes, in a query that names no table', () => {
    const query = cardFragmentsQuery({ cardBody: card => `BODY(${card})`, latestTurn: card => `TURN(${card})`, notAWindowCard: card => `NOT_WINDOW(${card})`, downgradeWaitOpenOn: card => `WAIT(${card})` })
    expect(query).toContain('BODY(:card) AS card_body')
    expect(query).toContain('TURN(:card) AS turn')
    expect(query).toContain('NOT_WINDOW(:card) AS not_a_window_card')
    expect(query).toContain('WAIT(:card) AS downgrade_wait_open')
    expect(query).not.toMatch(/\bFROM\b/)
  })

  it('a card gets one continuation, and none while another answer of it is planned', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'card-decisions-'))
    roots.push(root)
    const db = openStore(path.join(root, 'bus.db'))
    const decided = [answerTask(CARD, 2), answerTask(CARD, 4), answerTask(OTHER_CARD, 3)]
    expect(oneContinuationPerCard(db, [], decided, CONTINUATION_READS)).toEqual([answerTask(CARD, 2), answerTask(OTHER_CARD, 3)])
    expect(oneContinuationPerCard(db, [answerTask(OTHER_CARD)], decided, CONTINUATION_READS)).toEqual([answerTask(CARD, 2)])
    db.close()
  })
})
