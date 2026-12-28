import type { DatabaseSync as Connection } from 'node:sqlite'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, INTAKE_EVENT, INTAKE_MOVE_EVENT, writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { taskStartRepositoryOf, taskStartsAt } from '../../core/repositories/task-start-repository.js'
import { busOnFakeStore, keyOf, taskStartContractOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT } from '../bus/merge-bench.js'

const { appendEvent, leaseQueued, openBus, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const PORT = taskStartContractOnFakeStore(Rejection, { contract: BUS_CONTRACT, writtenBeforeHistoryEnds })
const CARD = 7
const OTHER_CARD = 8
const TS = '2026-12-25T10:00:00.000Z'
const connections: Connection[] = []

afterEach(() => {
  for (const db of connections.splice(0))
    db.close()
})

function opened(): Connection {
  const db = openBus(':memory:')
  connections.push(db)
  return db
}

function draft(type: string, key: string, fields: Partial<BusEventDraft> = {}): BusEventDraft {
  return { ts: TS, type, actor: 'reducer', cardId: CARD, pr: null, head: null, dedupeKey: key, payload: {}, legacy: false, ...fields }
}

describe('the task start repository', () => {
  it('the admissions of a card come newest first and only its own, without handing out the connection', () => {
    const db = opened()
    const starts = taskStartRepositoryOf(db, PORT)
    for (const event of [draft(CARD_ADMITTED, 'first'), draft(CARD_ADMITTED, 'second'), draft(CARD_ADMITTED, 'other', { cardId: OTHER_CARD }), draft(CARD_STARTED, 'started')])
      appendEvent(db, event)

    expect(starts.admissionsNewestFirst(CARD).map(row => row.dedupe_key)).toEqual(['second', 'first'])
    expect(Object.values(starts)).not.toContain(db)
    expect(Object.values(starts).every(member => typeof member === 'function')).toBe(true)
  })

  it('the sources of an admission are the journal lines its keys name, in the order of the keys', () => {
    const db = opened()
    const starts = taskStartRepositoryOf(db, PORT)
    appendEvent(db, draft(INTAKE_EVENT, 'intake:7', { legacy: true }))
    appendEvent(db, draft(INTAKE_MOVE_EVENT, 'move:7', { legacy: true }))

    expect(starts.admissionSources(['move:7', 'unknown', 'intake:7']).map(row => row.dedupe_key)).toEqual(['move:7', 'intake:7'])
    expect(starts.admissionSources([])).toEqual([])
  })

  it('a launch is leased only while its own task is held, and a start is not written over it', () => {
    const db = opened()
    const starts = taskStartRepositoryOf(db, PORT)
    const task = { queue: 'launch', cardId: CARD, generation: 'g1' } as const
    queueTask(db, TS, task)
    expect(starts.launchLeased(CARD)).toBe(false)
    leaseQueued(db, TS, keyOf(task), 'worker:launch:s1')

    expect([starts.launchLeased(CARD), starts.launchLeased(OTHER_CARD)]).toEqual([true, false])
    expect(starts.appendUnless(() => starts.launchLeased(CARD), draft(CARD_STARTED, 'held'))).toBe(false)
    expect(starts.appendUnless(() => starts.launchLeased(OTHER_CARD), draft(CARD_STARTED, 'free', { cardId: OTHER_CARD }))).toBe(true)
    expect(db.prepare('SELECT dedupe_key FROM events WHERE type = ?').all(CARD_STARTED).map(row => row.dedupe_key)).toEqual(['free'])
  })

  it('a dependency is unsatisfied until its card is merged', () => {
    const db = opened()
    const starts = taskStartRepositoryOf(db, PORT)
    appendEvent(db, draft(CARD_ADMITTED, 'other', { cardId: OTHER_CARD }))
    db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, 1)').run(OTHER_CARD, 'merged')
    expect(starts.unsatisfied([CARD, OTHER_CARD])).toEqual([CARD])
  })

  it('a start opened by a path closes the connection it opened', () => {
    const held: Connection[] = []
    const open = (busPath: string): Connection => {
      const db = openBus(busPath)
      held.push(db)
      return db
    }
    const starts = taskStartsAt({ ...PORT, open })(':memory:')
    expect(starts.admissionsNewestFirst(CARD)).toEqual([])
    starts.close()
    expect(held.map(db => db.isOpen)).toEqual([false])
  })
})
