import type { DatabaseSync as Connection } from 'node:sqlite'
import type { QueuePass, ReviewRules } from '../../core/repositories/queue-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_MOVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { candidateRepositoryOf, queuePassOf, queueRepositoryOf } from '../../core/repositories/queue-repository.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { openBus, appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const TS = '2026-12-24T10:00:00.000Z'
const NO_DATABASE = {} as Connection

const connections: Connection[] = []

afterEach(() => {
  for (const db of connections.splice(0))
    db.close()
})

function busWithChains(): Connection {
  const db = openBus(':memory:')
  connections.push(db)
  appendEvent(db, { ts: TS, type: CARD_MOVED, actor: 'worker:launch:l', cardId: null, pr: null, head: null, dedupeKey: 'seed', payload: {}, legacy: false })
  const chain = db.prepare('INSERT INTO chains (dir, card_id, parking, sha, pid, leader, boundary, state, event_id) VALUES (?, ?, ?, ?, 1, NULL, 0, ?, 1)')
  chain.run('/shift/lane-2', 8, '/parking/8', 'b', 'stopped')
  chain.run('/shift/lane-1', 7, '/parking/7', 'a', 'running')
  return db
}

type Answering = (...args: unknown[]) => unknown

function answeringItsName(names: readonly string[]): Record<string, ReturnType<typeof vi.fn<Answering>>> {
  return Object.fromEntries(names.map(name => [name, vi.fn<Answering>(() => name)]))
}

const QUEUE_CALLS: Readonly<Record<string, readonly unknown[]>> = {
  reviewTasks: [],
  withTheCardBody: [{ card_id: 7 }],
  events: [{ card: 7 }],
  byId: [3],
  latest: [{ card: 7 }],
  inTransaction: [() => 'work'],
  openOwnerWait: [TS, 'actor', { need: 'decision', text: 'which', lift: { on: ['decision'] } }],
  allTasks: [],
  tasksOfQueue: ['merge'],
  answersOfAnOldCardBody: [],
  supersedeTask: [TS, { queue: 'merge' }],
  withdrawTask: [TS, { queue: 'merge' }, 'gone'],
  cards: [],
}

describe('the queue repository', () => {
  it('the chains are read in the order of their folders', () => {
    const chains = queueRepositoryOf(busWithChains(), { queues: {}, prs: {} } as unknown as QueuePass).chains()

    expect(chains).toEqual([{ card_id: 7, sha: 'a', state: 'running' }, { card_id: 8, sha: 'b', state: 'stopped' }])
  })

  it('a question is asked of each stop through the reading it was given', () => {
    const asked = queueRepositoryOf(busWithChains(), { queues: {}, prs: {} } as unknown as QueuePass).questionsUnder(stop => `(${stop}.id = 4)`)

    expect([3, 4, 5].map(asked)).toEqual([false, true, false])
  })

  it('every reading of the queues hands its own arguments to the port with the connection', () => {
    const queues = answeringItsName([...Object.keys(QUEUE_CALLS), 'appendEvent'])
    const prs = answeringItsName(['all', 'ofPr', 'mainsSinceLastMechanics'])
    const cardBus = vi.fn<Answering>(() => 'cardBus')
    const repository = queueRepositoryOf(NO_DATABASE, { queues, prs, cardBus } as unknown as QueuePass)
    const methods = repository as unknown as Record<string, Answering>

    for (const [name, args] of Object.entries(QUEUE_CALLS)) {
      expect(methods[name]!(...args), name).toBe(name)
      expect(queues[name], name).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, ...args)
    }
    expect(methods.append!({ type: CARD_MOVED })).toBe('appendEvent')
    expect(queues.appendEvent).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, { type: CARD_MOVED })
    expect([methods.prs!(), methods.prOf!(70), methods.mainsSinceLastMechanics!(), methods.cardBus!()]).toEqual(['all', 'ofPr', 'mainsSinceLastMechanics', 'cardBus'])
    expect(prs.ofPr).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, 70)
    for (const called of [prs.all, prs.mainsSinceLastMechanics, cardBus])
      expect(called).toHaveBeenCalledExactlyOnceWith(NO_DATABASE)
  })

  it('a pass reads the decisions, holds them and derives the queues over its own sources', () => {
    const queues = answeringItsName(['deriveQueues'])
    const pass = { queues, prs: {}, sources: [], mayRequeue: () => true, ...answeringItsName(['decisionsAt', 'held']) }
    const repository = queuePassOf(NO_DATABASE, pass as unknown as QueuePass)
    const work = (): string => 'work'

    expect([repository.decisionsAt(TS), repository.held(TS, work), repository.deriveQueues(TS)]).toEqual(['decisionsAt', 'held', 'deriveQueues'])
    expect((pass as unknown as Record<string, unknown>).decisionsAt).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, TS)
    expect((pass as unknown as Record<string, unknown>).held).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, TS, work)
    expect(queues.deriveQueues).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, TS, pass.sources, pass.mayRequeue)
  })

  it('the candidates are read by the rules of the queue, and without a fast lane no review is skipped', () => {
    const queues = answeringItsName(['mergeCandidateRows', 'closeCandidateRows', 'openCandidates'])
    const read = { ...answeringItsName(['prs', 'reviewedUnderTheCardDecision', 'mergedCards']) }
    const fastLane = vi.fn<Answering>(() => true)
    const rules = { queues, ...read } as unknown as ReviewRules
    const repository = candidateRepositoryOf(NO_DATABASE, rules) as unknown as Record<string, Answering>
    const [rows, prs] = [[{ card_id: 7 }], [{ pr: 70 }]]

    expect([repository.prs!(), repository.reviewedUnderTheCardDecision!(TS), repository.mergeCandidateRows!(prs), repository.closeCandidateRows!(prs), repository.openCandidates!(TS, 'merge', rows)]).toEqual(['prs', 'reviewedUnderTheCardDecision', 'mergeCandidateRows', 'closeCandidateRows', 'openCandidates'])
    expect(read.reviewedUnderTheCardDecision).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, TS)
    expect(queues.mergeCandidateRows).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, prs, 'mergedCards')
    expect(queues.closeCandidateRows).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, prs)
    expect(queues.openCandidates).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, TS, 'merge', rows, rules)
    expect(repository.skipsReview!(rows[0])).toBe(false)
    expect(candidateRepositoryOf(NO_DATABASE, { ...rules, fastLane } as unknown as ReviewRules).skipsReview(rows[0] as never)).toBe(true)
    expect(fastLane).toHaveBeenCalledExactlyOnceWith(NO_DATABASE, rows[0])
  })
})
