import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { BusRunPort, SlotLease } from '../../core/repositories/bus-run-repository.js'
import { describe, expect, it } from 'vitest'
import { GATE_RUN, REDUCED, WORKER_DOWN } from '../../core/events/events.js'
import { busRunRepositoryOf, eventsWakerOf, reducerRecordsOf } from '../../core/repositories/bus-run-repository.js'

const TS = '2026-12-25T12:00:00.000Z'
const LEASE: SlotLease = { taskKey: 'vitest:812:first', queue: 'vitest', cardId: 812, pr: null, head: null, leaseGen: 1, actor: 'worker:slot:first' }
const connection = {} as DatabaseSync

interface MemoryPort {
  port: BusRunPort
  calls: string[]
  events: BusEventDraft[]
}

function memoryPort(parts: Partial<BusRunPort> = {}): MemoryPort {
  const calls: string[] = []
  const events: BusEventDraft[] = []
  const named = (db: DatabaseSync, call: string): void => {
    expect(db).toBe(connection)
    calls.push(call)
  }
  const cards = { appendedOnCard: () => true }
  const port: BusRunPort = {
    renewMs: 1_000,
    cardTransitions: () => cards,
    expireLeases: (db, given, ts, silentMs) => {
      expect(given).toBe(cards)
      named(db, `expire ${ts} ${silentMs}`)
      return []
    },
    leaseWhileFree: (db, _ts, task, actor, slots) => {
      named(db, `lease ${task.queue} ${task.cardId} ${actor} ${slots}`)
      return LEASE
    },
    renewLease: (db, _ts, lease) => named(db, `renew ${lease.taskKey}`),
    completeTask: (db, given, _ts, lease, outcome) => {
      expect(given).toBe(cards)
      expect(outcome).toEqual([])
      named(db, `complete ${lease.taskKey}`)
    },
    isStaleLease: error => error === LEASE,
    appendEvent: (db, event) => {
      named(db, `append ${event.type}`)
      if (events.some(each => each.dedupeKey === event.dedupeKey))
        return false
      events.push(event)
      return true
    },
    inTransaction: (db, work) => {
      named(db, 'begin')
      const done = work()
      calls.push('commit')
      return done
    },
    cardReads: (db) => {
      named(db, 'cards')
      return { openOwnerWaits: () => [{ card: 2 }, { card: null }], cardsWithAState: () => new Map([[1, 'in_review'], [2, 'closed']]) }
    },
    pullRequests: (db) => {
      named(db, 'pull requests')
      return [{ pr: 10, card_id: 1, state: 'open' }, { pr: 11, card_id: 1, state: 'merged' }, { pr: 12, card_id: 2, state: 'closed' }, { pr: 13, card_id: null, state: 'open' }]
    },
    closeWaitsOfEndedCards: (db, ts) => {
      named(db, `close waits ${ts}`)
      return ['Q1']
    },
    ...parts,
  }
  return { port, calls, events }
}

function gateRun(dedupeKey: string): BusEventDraft {
  return { ts: TS, type: GATE_RUN, actor: 'gate', cardId: 812, pr: null, head: null, dedupeKey, payload: {}, legacy: false }
}

describe('the repository of the bus run', () => {
  it('the bus run repository answers the standings of the cards without handing out the connection', () => {
    const { port } = memoryPort()
    const repository = busRunRepositoryOf(connection, port)
    expect(repository.cardStandings()).toEqual([
      { card: 1, state: 'in_review', prs: [10, 11], openPr: true, openWait: false },
      { card: 2, state: 'closed', prs: [12], openPr: false, openWait: true },
    ])
    expect(Object.values(repository)).not.toContain(connection)
  })

  it('the waits of ended cards are closed inside one transaction', () => {
    const { port, calls } = memoryPort()
    expect(busRunRepositoryOf(connection, port).closeWaitsOfEndedCards(TS)).toEqual(['Q1'])
    expect(calls).toEqual(['begin', `close waits ${TS}`, 'commit'])
  })

  it('a board thread that went down is recorded with its cause and its next attempt', () => {
    const { port, events } = memoryPort()
    busRunRepositoryOf(connection, port).recordBoardThreadDown(TS, { worker: 'board', cause: 'killed', failures: 2, nextAttemptAt: new Date(TS) })
    expect(events).toEqual([{ ts: TS, type: WORKER_DOWN, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: `${WORKER_DOWN}:board:${TS}`, payload: { worker: 'board', failures: 2, cause: 'killed', next_attempt_at: TS }, legacy: false }])
  })

  it('a slot is taken after the lapsed leases are expired, then renewed and given back', () => {
    const { port, calls } = memoryPort()
    const slots = busRunRepositoryOf(connection, port)
    expect(slots.takeSlot(TS, { queue: 'vitest', cardId: 812, generation: 'first' }, LEASE.actor, { slots: 2, silentMs: 5 })).toBe(LEASE)
    slots.renewSlot(TS, LEASE)
    slots.giveSlotBack(TS, LEASE)
    expect(calls).toEqual([`expire ${TS} 5`, `lease vitest 812 ${LEASE.actor} 2`, `renew ${LEASE.taskKey}`, `complete ${LEASE.taskKey}`])
    expect([slots.renewMs, slots.isStaleLease(LEASE), slots.isStaleLease(new Error('other'))]).toEqual([1_000, true, false])
  })

  it('the runs of the gate are taken in one transaction, and one the bus refuses does not lose the others', () => {
    const memory = memoryPort()
    const refusal = new Error('refused')
    const port: BusRunPort = { ...memory.port, appendEvent: (db, event) => {
      if (event.dedupeKey === 'bad')
        throw refusal
      return memory.port.appendEvent(db, event)
    } }
    expect(busRunRepositoryOf(connection, port).takeGateRuns(['one', 'bad', 'one', 'two'].map(gateRun))).toEqual([{ kind: 'imported' }, { kind: 'refused', error: refusal }, { kind: 'again' }, { kind: 'imported' }])
    expect(memory.events.map(event => event.dedupeKey)).toEqual(['one', 'two'])
    expect([memory.calls[0], memory.calls.at(-1)]).toEqual(['begin', 'commit'])
  })
})

describe('the records of the reducer', () => {
  it('a pass folds what is pending with the projections it was bound to and records what it reduced', () => {
    const { port, events } = memoryPort()
    const projections = { folds: [] }
    const asked: unknown[] = []
    const records = reducerRecordsOf(connection, { appendEvent: port.appendEvent, lastEventId: () => 7, reducedThrough: () => 6, reduce: (...given) => {
      asked.push(given)
      return { applied: 1, rejected: 0 }
    } }, projections)
    expect([records.lastEventId(), records.reducedThrough(), records.reduce()]).toEqual([7, 6, { applied: 1, rejected: 0 }])
    expect(asked).toEqual([[connection, 'pending', projections]])
    records.recordReduced(TS, 7, { applied: 1, rejected: 0 })
    expect(events).toEqual([{ ts: TS, type: REDUCED, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${REDUCED}:${TS}`, payload: { through_event_id: 7, applied: 1, rejected: 0 }, legacy: false }])
  })

  it('the waker scans its own connection and writes the stamp beside the bus', () => {
    const written: unknown[] = []
    const waker = eventsWakerOf(connection, {
      wakingEventsNotifier: (db, notify) => {
        expect(db).toBe(connection)
        return notify
      },
      writeEventsStamp: (...given) => void written.push(given),
    })
    waker.wakingEventsNotifier(through => waker.writeEventsStamp('/bus/bus.db', through))(9)
    expect(written).toEqual([['/bus/bus.db', 9]])
  })
})
