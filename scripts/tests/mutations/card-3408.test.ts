/* eslint-disable test/prefer-lowercase-title -- card #3408 asks each title to be the id of its mutation */
import type { HoldReads } from '../../core/card/card-hold.js'
import type { CardBusEvent, CardBusEventsQuery, ClosedWait } from '../../core/card/card-reads.js'
import type { Fold, StoredEvent } from '../../core/events/stored-event.js'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { AMEND_SOURCE, closedOrDropped, RUNNING_CARD } from '../../core/card/card-automaton.js'
import { pathsStillOutsideOn } from '../../core/card/card-hold.js'
import { closeOpenWaitsOfCard, followedBy } from '../../core/card/card-wait-rows.js'
import { downgradeWaitId } from '../../core/card/downgrade-wait.js'
import { CARD_WAITING, DECISION_RECORDED, OWNER_WAIT_CLOSED, WINDOW_REQUEST } from '../../core/events/events.js'
import { CLOSED_WAIT, OPEN_WAIT } from '../../core/events/stored-event.js'
import { ANSWER_CONTRACT } from '../../core/ports/question.js'

const TS = '1970-01-01T00:00:00.000Z'
const CARD = 7
const OTHER_CARD = 8
const EVENT = 20
const STOP = 10
const REQUEST = 12
const OUTSIDE = 'eslint.config.mjs'
const NO_CONNECTION = {} as DatabaseSync

function event(type: string, payload: Record<string, unknown> = {}): StoredEvent {
  return { id: EVENT, ts: TS, type, card_id: CARD, pr: null, head: null, dedupe_key: `${type}:${EVENT}`, payload: JSON.stringify(payload) }
}

function journalOf(rows: readonly Partial<CardBusEvent>[]) {
  return ({ types, ids, keys }: CardBusEventsQuery): CardBusEvent[] => rows.filter(row =>
    (types === undefined || types.includes(row.type!))
    && (ids === undefined || ids.includes(row.id!))
    && (keys === undefined || keys.includes(row.dedupe_key!))) as CardBusEvent[]
}

function stillOutsideAfter(closes: ClosedWait[], journal: readonly Partial<CardBusEvent>[]): string[] {
  const bus: HoldReads = {
    events: journalOf(journal),
    closedWaitsOfCard: () => closes,
    pathsOutsideTheBody: () => [OUTSIDE],
    tasksOfCard: () => [],
    tasksOfQueue: () => [],
  }
  return pathsStillOutsideOn(bus, CARD, STOP, [OUTSIDE])
}

function foldsRunWhen({ firstHasTheType }: { firstHasTheType: boolean }): string[] {
  const ran: string[] = []
  const first: Fold = () => void ran.push('first')
  const second: Fold = () => void ran.push('second')
  followedBy(firstHasTheType ? { [CARD_WAITING]: first } : {}, { [CARD_WAITING]: second })[CARD_WAITING]!(NO_CONNECTION, event(CARD_WAITING))
  return ran
}

it('M31c47f5195aa41e51e113da3b06887e119e9524f8a12ad19737dbe5e49e40e46', () => {
  expect(foldsRunWhen({ firstHasTheType: true })).toContain('first')
})

it('M121acc18ad4437510303afb35d6e495af3c650c44ed39d95e268bd34e741f450', () => {
  expect(foldsRunWhen({ firstHasTheType: true })).toContain('second')
})

it('M2ace154bfc396f59062ec646cecbf86ef3f5041a3c49a966ccdfa92c1c2bcd57', () => {
  expect(foldsRunWhen({ firstHasTheType: true })).toEqual(['first', 'second'])
})

it('Mca4a267c9952c749af64c4bcde50c7d73d2a6c386dfa073d7620b5155ded625f', () => {
  expect([true, false].map(firstHasTheType => foldsRunWhen({ firstHasTheType }))).toEqual([['first', 'second'], ['second']])
})

it('Mde2270c39e64c79d09bcf2ce6e7c059867d652568d52bd0b27db2d57a184166e', () => {
  expect(foldsRunWhen({ firstHasTheType: false })).toEqual(['second'])
})

it('M91272971bcc2c096b578d301664a4dcdbd6a00d3be024ef639ee52ff470b51e5', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE owner_waits (id TEXT PRIMARY KEY, card_id INTEGER, state TEXT NOT NULL, answer TEXT, event_id INTEGER)')
    db.prepare('INSERT INTO owner_waits (id, card_id, state, answer, event_id) VALUES (?, ?, ?, NULL, 1), (?, ?, ?, NULL, 2)').run('Q1', CARD, OPEN_WAIT, 'Q2', OTHER_CARD, OPEN_WAIT)

    closeOpenWaitsOfCard(db, CARD, 'card #7 merged', EVENT)

    expect(db.prepare('SELECT id, state, answer, event_id FROM owner_waits ORDER BY id').all().map(row => ({ ...row }))).toEqual([
      { id: 'Q1', state: CLOSED_WAIT, answer: 'card #7 merged', event_id: EVENT },
      { id: 'Q2', state: OPEN_WAIT, answer: null, event_id: 2 },
    ])
  }
  finally {
    db.close()
  }
})

it('M18453f9ca60bad990ab78914f9b67592a1dc2bbb3641f68a33fa316f7f2e21e6', () => {
  expect(downgradeWaitId(EVENT, undefined, 3)).toBe('W20.1')
})

it('Mf77b7effba87fbf27c7baae07fedc50e87a668f3548138b339484a13ff7ac3c7', () => {
  expect(downgradeWaitId(EVENT)).toBe('W20')
})

it('Mab8df1bd8984d0a6d8024c31dc008aa11f3467af05528ff72f6950f8d0a9eea9', () => {
  const endedAndAdmittedAt = (end: number, admission: number) => closedOrDropped({ state: RUNNING_CARD, ends: [{ id: end }], admissions: [{ id: admission, source: null }, { id: EVENT, source: AMEND_SOURCE }] })

  expect(endedAndAdmittedAt(5, 5)).toBe(true)
  expect(endedAndAdmittedAt(5, 6)).toBe(false)
})

it('M879f04e24cc48b44264155ba4f965538829c9e8a0fa528bcc5cb8f68135e9346', () => {
  const byADecision = { id: 'Q1', event_id: 13, type: DECISION_RECORDED }
  const byAClosing = { id: 'Q2', event_id: 14, type: OWNER_WAIT_CLOSED }

  expect(stillOutsideAfter([byADecision, byAClosing], [])).toEqual([])
  expect(stillOutsideAfter([byAClosing], [])).toEqual([OUTSIDE])
})

it('M498d516bac6abe2f82e7a16fe0888943086303d88be44c460e2cd4fdde1239bb', () => {
  const closes = [{ id: 'Q1', event_id: 13, type: OWNER_WAIT_CLOSED }, { id: 'Q2', event_id: 14, type: OWNER_WAIT_CLOSED }]
  const answer = { contract: ANSWER_CONTRACT, question: 'no-question-stored-Q1', option: 1, by: 'owner', comment: null }
  const answeredByTheOwner = { id: 13, type: OWNER_WAIT_CLOSED, data: { id: 'Q1', request: REQUEST } }
  const closedWithNoRequest = { id: 14, type: OWNER_WAIT_CLOSED, data: { id: 'Q2' } }

  expect(stillOutsideAfter(closes, [{ id: REQUEST, type: WINDOW_REQUEST, data: { answer } }, answeredByTheOwner, closedWithNoRequest])).toEqual([])
  expect(stillOutsideAfter(closes, [answeredByTheOwner, closedWithNoRequest])).toEqual([OUTSIDE])
})
