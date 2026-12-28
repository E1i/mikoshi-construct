import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ANSWERED, CARD_DROPPED, CARD_PLANNED, CARD_STARTED, PR_CLOSED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { pullRequestRecordsOf, pullRequestRepositoryOf, recutRecordsOf, verdictRecordsOf } from '../../core/repositories/pull-request-repository.js'
import { busOnFakeStore, recutBusOnFakeStore, reviewBusOnFakeStore, reviewExecutorBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, mergeBench } from '../bus/merge-bench.js'

const REVIEW_BUS = reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })
const RECUT_BUS = recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake)
const VERDICT_BUS = reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const [FIRST, SECOND, NO_CARD, ENDED] = [980, 981, 982, 983]
const HEAD = sha('a')
const cardOf = (pr: number): number => pr + 100

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function benchWithPrs(): MergeBench {
  const bench = mergeBench()
  benches.push(bench)
  for (const number of [SECOND, FIRST, ENDED])
    bench.gitHub.open({ number, head: HEAD })
  bench.gitHub.open({ number: NO_CARD, head: HEAD, body: 'An owner pull request with no card line.' })
  bench.tick()
  bench.gitHub.close(ENDED, false)
  bench.tick()
  return bench
}

function record(bench: MergeBench, type: string, cardId: number, dedupeKey: string, payload: Record<string, unknown> = {}, pr: number | null = null): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type, actor: 'worker:intake:by-hand', cardId, pr, head: null, dedupeKey, payload, legacy: false })
}

describe('the pull request repository', () => {
  it('the pull request repository names the open pull requests that have a card and no others', () => {
    const { db } = benchWithPrs()

    expect(pullRequestRecordsOf(db, REVIEW_BUS).openPrsWithACard()).toEqual([{ pr: FIRST, cardId: cardOf(FIRST) }, { pr: SECOND, cardId: cardOf(SECOND) }])
  })

  it('an open pull request of a dropped card is named with the drop, until its close is recorded', () => {
    const bench = benchWithPrs()
    const records = pullRequestRecordsOf(bench.db, REVIEW_BUS)
    expect(records.openPrsOfDroppedCards()).toEqual([])
    record(bench, CARD_DROPPED, cardOf(FIRST), 'dropped', { lane: 'dropped' })
    bench.tick()

    expect(records.openPrsOfDroppedCards()).toEqual([{ pr: FIRST, cardId: cardOf(FIRST), dropped: expect.any(Number) as unknown }])
    record(bench, PR_CLOSED, cardOf(FIRST), records.closedKey(FIRST), { merged: false }, FIRST)
    expect(records.openPrsOfDroppedCards()).toEqual([])
  })

  it('a head is observed and a key is recorded only when the bus holds them', () => {
    const bench = benchWithPrs()
    const records = pullRequestRecordsOf(bench.db, REVIEW_BUS)
    record(bench, CARD_PLANNED, cardOf(FIRST), 'a-key')

    expect(records.headObservedAt(FIRST, HEAD)).not.toBeNull()
    expect(records.headObservedAt(FIRST, sha('b'))).toBeNull()
    expect(records.recordedAt('a-key')).toBe(bench.clock.now().toISOString())
    expect(records.recordedAt('another-key')).toBeNull()
    expect([records.anyRecorded(['another-key', 'a-key']), records.anyRecorded(['another-key'])]).toEqual([true, false])
  })

  it('the sessions that wrote a card are those of its starts and answers, and an unrelated event names none', () => {
    const bench = benchWithPrs()
    const card = cardOf(FIRST)
    record(bench, CARD_STARTED, card, 'started', { session: 'author-1', sessions: [{ id: 'author-2' }, { id: '' }, null] })
    record(bench, CARD_ANSWERED, card, 'answered', { session: 'author-3' })
    record(bench, CARD_PLANNED, card, 'planned', { session: 'not-an-author' })
    record(bench, CARD_STARTED, cardOf(SECOND), 'other', { session: 'author-of-another-card' })

    expect(verdictRecordsOf(bench.db, VERDICT_BUS).authorSessions(card)).toEqual(new Set(['author-1', 'author-2', 'author-3']))
  })

  it('a card with no body has no admitted text and no plan', () => {
    const { db } = benchWithPrs()
    const records = recutRecordsOf(db, RECUT_BUS)

    expect([records.admittedText(1), records.isAdmittedText(1, 'a-sha'), records.planOfCard(1), records.queuedDependentsOf(1)]).toEqual([null, false, null, []])
    expect(records.latestPrInTheBus()).toBe(ENDED)
  })

  it('the whole repository hands out questions and never the connection', () => {
    const { db } = benchWithPrs()
    const repository = pullRequestRepositoryOf(db, { ...RECUT_BUS, assertHeld: VERDICT_BUS.assertHeld })

    expect(Object.values(repository)).not.toContain(db)
    expect(Object.values(repository).every(member => typeof member === 'function')).toBe(true)
  })
})
