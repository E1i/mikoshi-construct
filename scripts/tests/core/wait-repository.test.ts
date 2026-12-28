import type { DatabaseSync as Connection } from 'node:sqlite'
import type { OpenedWaitRow, WaitRows } from '../../core/card/card-wait-rows.js'
import type { BusEventDraft, BusQueuedTask } from '../../core/ports/bus-contract.js'
import type { LiftedWaitAsk, WaitPort, WaitRepository } from '../../core/repositories/wait-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { waitRowsOf } from '../../core/card/card-wait-rows.js'
import { BOARD_ALARM_CLEARED, CARD_MOVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { releaseRunQuestion } from '../../core/ports/bus-questions.js'
import { waitRepositoryOf } from '../../core/repositories/wait-repository.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { journalOf } from '../bus/merge-detection.js'

const { openBus, appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const TS = '2026-12-24T10:00:00.000Z'
const ACTOR = 'worker:supervisor:wait-lifts'
const CARD = 7
const OTHER_CARD = 8
const PR = 70
const EVENTS = 9
const CLOSING = { answer: 'answered', event: 5 }

const connections: Connection[] = []

afterEach(() => {
  for (const db of connections.splice(0))
    db.close()
})

function draft(type: string, key: string): BusEventDraft {
  return { ts: TS, type, actor: ACTOR, cardId: null, pr: null, head: null, dedupeKey: key, payload: {}, legacy: false }
}

function portOf(): WaitPort {
  return {
    events: vi.fn<WaitPort['events']>(() => []),
    cards: db => cardReadsOf(db, journalOf(db)),
    appendEvent: vi.fn<WaitPort['appendEvent']>(() => true),
    openOwnerWait: vi.fn<WaitPort['openOwnerWait']>(() => 'Q9'),
    closeOwnerWait: vi.fn<WaitPort['closeOwnerWait']>(() => true),
    currentHeadOf: vi.fn<WaitPort['currentHeadOf']>(() => 'current'),
    headPassed: vi.fn<WaitPort['headPassed']>(() => 'passed'),
    mergeOfPr: vi.fn<WaitPort['mergeOfPr']>(() => 12),
    inTransaction: vi.fn((_db: Connection, work: () => unknown) => work()) as unknown as WaitPort['inTransaction'],
    queueTask: vi.fn<WaitPort['queueTask']>(() => true),
  }
}

function boundRepository(): { db: Connection, port: WaitPort, rows: WaitRows, waits: WaitRepository } {
  const db = openBus(':memory:')
  connections.push(db)
  for (let event = 1; event <= EVENTS; event++)
    appendEvent(db, draft(CARD_MOVED, `seed:${event}`))
  const port = portOf()
  return { db, port, rows: waitRowsOf(db), waits: waitRepositoryOf(db, port) }
}

function openWait(rows: WaitRows, id: string, event: number, row: Partial<OpenedWaitRow> = {}): void {
  rows.open({ id, need: 'decision', text: `text of ${id}`, command: '', card: CARD, pr: null, ...row }, { id: event, ts: TS })
}

function openAmong(rows: WaitRows, ids: readonly string[]): string[] {
  return ids.filter(id => rows.stateOf(id) === 'open')
}

function closedRow(db: Connection, id: string): unknown {
  return { ...db.prepare('SELECT state, answer, event_id FROM owner_waits WHERE id = ?').get(id) }
}

const CLOSED_ROW = { state: 'closed', answer: CLOSING.answer, event_id: CLOSING.event }

describe('the wait repository', () => {
  it('the wait repository answers the open waits of a card without handing out the connection', () => {
    const { db, rows, waits } = boundRepository()
    openWait(rows, 'Q1', 1)
    openWait(rows, 'Q2', 2, { need: 'merge', pr: PR })
    openWait(rows, 'Q3', 3, { card: OTHER_CARD })
    rows.close('Q1', CLOSING)

    expect(waits.openWaitsOfCard(CARD)).toEqual([{ id: 'Q2', state: 'open', need: 'merge', card_id: CARD, pr: PR }])
    expect(waits.openDecisionWaitsOfCard(CARD)).toEqual([])
    expect(waits.openDecisionWaitsOfCard(OTHER_CARD)).toEqual([{ id: 'Q3', text: 'text of Q3' }])
    expect(waits.closedWaitIds()).toEqual(['Q1'])
    expect(Object.values(waits)).not.toContain(db)
    expect(Object.values(waits).every(member => typeof member === 'function')).toBe(true)
  })

  it('the repository hands out no write of the rows, which are the folds\' own', () => {
    const { rows, waits } = boundRepository()

    expect(Object.keys(rows).filter(name => name in waits)).toEqual([])
  })

  it('every call bound to the connection hands its own arguments to the port', () => {
    const { db, port, waits } = boundRepository()
    const ask: LiftedWaitAsk = { need: 'decision', question: releaseRunQuestion('which one'), lift: { on: ['decision'] } }
    const clearing = draft(BOARD_ALARM_CLEARED, 'cleared:1')
    const task = { queue: 'answer', cardId: CARD, pr: PR, head: 'h' } as unknown as BusQueuedTask
    db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, ?)').run(CARD, 'running', PR, 1)

    expect(waits.events({ card: CARD })).toEqual([])
    expect(waits.cardsWithAState()).toEqual(new Map([[CARD, 'running']]))
    expect(waits.openOwnerWait(TS, ACTOR, ask)).toBe('Q9')
    expect(waits.closeOwnerWait(TS, ACTOR, 'Q9', 'yes', 3)).toBe(true)
    expect(waits.clearAlarm(clearing)).toBe(true)
    expect(waits.currentHeadOf(PR)).toBe('current')
    expect(waits.headPassed(PR)).toBe('passed')
    expect(waits.mergeOfPr(PR)).toBe(12)
    expect(waits.inTransaction(() => 'worked')).toBe('worked')
    expect(waits.queueTask(TS, task)).toBe(true)
    expect(port.events).toHaveBeenCalledExactlyOnceWith(db, { card: CARD })
    expect(port.openOwnerWait).toHaveBeenCalledExactlyOnceWith(db, TS, ACTOR, ask)
    expect(port.closeOwnerWait).toHaveBeenCalledExactlyOnceWith(db, TS, ACTOR, 'Q9', 'yes', 3)
    expect(port.appendEvent).toHaveBeenCalledExactlyOnceWith(db, clearing)
    expect(port.currentHeadOf).toHaveBeenCalledExactlyOnceWith(db, PR)
    expect(port.headPassed).toHaveBeenCalledExactlyOnceWith(db, PR)
    expect(port.mergeOfPr).toHaveBeenCalledExactlyOnceWith(db, PR)
    expect(port.inTransaction).toHaveBeenCalledExactlyOnceWith(db, expect.any(Function))
    expect(port.queueTask).toHaveBeenCalledExactlyOnceWith(db, TS, task)
  })
})

describe('the rows of the waits the folds write', () => {
  it('an opened wait keeps every field it was opened with', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'Q1', 4, { need: 'command', command: 'pnpm run x', pr: PR })

    expect({ ...db.prepare('SELECT * FROM owner_waits').get() }).toEqual({ id: 'Q1', need: 'command', text: 'text of Q1', command: 'pnpm run x', card_id: CARD, pr: PR, state: 'open', answer: null, opened_at: TS, event_id: 4 })
    expect(rows.stateOf('Q1')).toBe('open')
    expect(rows.stateOf('Q2')).toBeNull()
  })

  it('the open waits are listed in the order they opened, without the closed ones', () => {
    const { rows } = boundRepository()
    openWait(rows, 'Q3', 3, { card: null, pr: PR })
    openWait(rows, 'Q2', 2)
    openWait(rows, 'Q1', 1)
    rows.close('Q1', { answer: 'answered', event: 1 })

    expect(rows.openNow().map(row => ({ ...row }))).toEqual([
      { id: 'Q2', card: CARD, pr: null, openedAt: TS, event: 2 },
      { id: 'Q3', card: null, pr: PR, openedAt: TS, event: 3 },
    ])
  })

  it('closing a wait by its id writes the answer and the event and leaves the other waits open', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'Q1', 1)
    openWait(rows, 'Q2', 2)
    rows.close('Q1', CLOSING)

    expect(closedRow(db, 'Q1')).toEqual(CLOSED_ROW)
    expect(openAmong(rows, ['Q1', 'Q2'])).toEqual(['Q2'])
  })

  it('a wait stands beside another by its id or by the same open reason of the card', () => {
    const { rows } = boundRepository()
    const reason = { id: 'Q2', card: CARD, need: 'decision', text: 'text of Q1', prefix: 'Q' }
    openWait(rows, 'Q1', 1)

    expect(rows.standingBeside({ ...reason, id: 'Q1', text: 'another text' })).toEqual({ id: 'Q1', sameId: true })
    expect(rows.standingBeside(reason)).toEqual({ id: 'Q1', sameId: false })
    expect(rows.standingBeside({ ...reason, card: null })).toBeNull()
    expect(rows.standingBeside({ ...reason, card: OTHER_CARD })).toBeNull()
    expect(rows.standingBeside({ ...reason, need: 'merge' })).toBeNull()
    expect(rows.standingBeside({ ...reason, text: 'another text' })).toBeNull()
    expect(rows.standingBeside({ ...reason, prefix: 'W' })).toBeNull()
    rows.close('Q1', CLOSING)
    expect(rows.standingBeside(reason)).toBeNull()
    expect(rows.standingBeside({ ...reason, id: 'Q1' })).toEqual({ id: 'Q1', sameId: true })
  })

  it('an answer closes the decision and command waits of its cards and the waits its commands opened', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'Q1', 1)
    openWait(rows, 'Q2', 2, { need: 'command' })
    openWait(rows, 'Q3', 3, { need: 'merge' })
    openWait(rows, 'Q4', 4, { card: OTHER_CARD })
    openWait(rows, 'Q6', 6, { card: OTHER_CARD, need: 'merge' })
    rows.closeAnswered({ scope: JSON.stringify([CARD]), named: [], openedBy: [6] }, CLOSING)

    expect(openAmong(rows, ['Q1', 'Q2', 'Q3', 'Q4', 'Q6'])).toEqual(['Q3', 'Q4'])
    expect(closedRow(db, 'Q1')).toEqual(CLOSED_ROW)
  })

  it('an answer that names waits closes only those of its cards', () => {
    const { rows } = boundRepository()
    openWait(rows, 'Q1', 1)
    openWait(rows, 'Q2', 2)
    openWait(rows, 'Q3', 3, { card: OTHER_CARD })
    rows.closeAnswered({ scope: JSON.stringify([CARD]), named: ['Q2', 'Q3'], openedBy: [] }, CLOSING)

    expect(openAmong(rows, ['Q1', 'Q2', 'Q3'])).toEqual(['Q1', 'Q3'])
  })

  it('the waits on the pull requests of a card close only when the card is dropped', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'Q1', 1, { card: null, pr: PR })
    openWait(rows, 'Q2', 2, { card: null, pr: PR + 1 })
    db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, ?)').run(CARD, 'merged', PR, 1)
    rows.closeOnPrsOfTheDroppedCard(CARD, [PR], CLOSING)
    expect(openAmong(rows, ['Q1', 'Q2'])).toEqual(['Q1', 'Q2'])

    db.prepare('UPDATE cards SET state = ? WHERE card_id = ?').run('dropped', CARD)
    rows.closeOnPrsOfTheDroppedCard(OTHER_CARD, [PR], CLOSING)
    expect(openAmong(rows, ['Q1', 'Q2'])).toEqual(['Q1', 'Q2'])
    rows.closeOnPrsOfTheDroppedCard(CARD, [PR], CLOSING)
    expect(openAmong(rows, ['Q1', 'Q2'])).toEqual(['Q2'])
    expect(closedRow(db, 'Q1')).toEqual(CLOSED_ROW)
  })

  it('a closing before an event leaves the waits opened at it or later', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'W1', 1)
    openWait(rows, 'Q2', 2)
    openWait(rows, 'W3', 3, { card: OTHER_CARD })
    openWait(rows, 'W5', CLOSING.event)
    rows.closeNamedBefore(CARD, 'W', CLOSING)
    expect(openAmong(rows, ['W1', 'Q2', 'W3', 'W5'])).toEqual(['Q2', 'W3', 'W5'])
    expect(closedRow(db, 'W1')).toEqual(CLOSED_ROW)

    openWait(rows, 'Q3', 3, { need: 'command' })
    rows.closeDecisionsBefore(CARD, CLOSING)
    expect(openAmong(rows, ['Q2', 'Q3', 'W3', 'W5'])).toEqual(['Q3', 'W3', 'W5'])
    expect(closedRow(db, 'Q2')).toEqual(CLOSED_ROW)
  })

  it('the command waits of a card close by the start of their command', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'Q1', 1, { need: 'command', command: 'pnpm admit card.md' })
    openWait(rows, 'Q2', 2, { need: 'command', command: 'pnpm other' })
    openWait(rows, 'Q3', 3, { need: 'command', command: 'pnpm admit card.md', card: OTHER_CARD })
    openWait(rows, 'Q4', 4, { need: 'decision', command: 'pnpm admit card.md' })
    openWait(rows, 'Q5', CLOSING.event, { need: 'command', command: 'pnpm admit card.md' })
    rows.closeCommandsBefore(CARD, 'pnpm admit ', CLOSING)

    expect(openAmong(rows, ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'])).toEqual(['Q2', 'Q3', 'Q4', 'Q5'])
    expect(closedRow(db, 'Q1')).toEqual(CLOSED_ROW)
  })

  it('a closed pull request closes its merge waits and no other', () => {
    const { db, rows } = boundRepository()
    openWait(rows, 'Q1', 1, { need: 'merge', pr: PR })
    openWait(rows, 'Q2', 2, { need: 'merge', pr: PR + 1 })
    openWait(rows, 'Q3', 3, { pr: PR })
    rows.closeMergesOfPr(PR, CLOSING)

    expect(openAmong(rows, ['Q1', 'Q2', 'Q3'])).toEqual(['Q2', 'Q3'])
    expect(closedRow(db, 'Q1')).toEqual(CLOSED_ROW)
  })
})
