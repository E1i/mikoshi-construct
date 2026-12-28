import type { WindowRequestRepository } from '../../core/repositories/window-request-repository.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_HELD, REQUEST_DONE, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { latestTurnIdOf, openOwnerStopOf } from '../../core/repositories/window-request-repository.js'
import { pendingRequests, requestFromWindow } from '../../window/window-requests.js'
import { windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench } from '../bus/merge-bench.js'
import { requestRepositoryOn } from '../bus/window-requests-on.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const CARD = 3160
const PR = 4160
const AT = '2026-12-25T10:00:00.000Z'

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function opened(): { bench: MergeBench, repository: WindowRequestRepository } {
  const bench = mergeBench()
  benches.push(bench)
  return { bench, repository: requestRepositoryOn(bench.db, WINDOW_REQUEST_BUS) }
}

describe('the repository of the window requests', () => {
  it('the window request repository answers the pending requests without handing out the connection', () => {
    const { bench, repository } = opened()
    const first = requestFromWindow(repository, AT, 'session', { kind: 'hold', card: CARD, reason: 'why' })
    const second = requestFromWindow(repository, AT, 'session', { kind: 'release', card: CARD })
    expect(pendingRequests(repository).map(request => request.id)).toEqual([first, second])

    repository.appendEvent({ ts: AT, type: REQUEST_DONE, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${WINDOW_REQUEST}:${first}:answered`, payload: { request: first, kind: 'hold', detail: 'held' }, legacy: false })
    expect(pendingRequests(repository).map(request => request.id)).toEqual([second])
    expect(Object.values(repository)).not.toContain(bench.db)
  })

  it('a refused transaction leaves none of its events', () => {
    const { repository } = opened()
    expect(() => repository.inTransaction(() => {
      repository.appendEvent({ ts: AT, type: CARD_HELD, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: 'held-in-a-refused-transaction', payload: { request: 1, reason: 'why' }, legacy: false })
      throw new Error('refused')
    })).toThrow('refused')
    expect(repository.storedByKey('held-in-a-refused-transaction')).toBeUndefined()
  })

  it('an empty bus answers every reading of a request with nothing', () => {
    const { repository } = opened()
    expect({
      body: repository.bodyOf(CARD),
      unfolded: repository.bodyNotFoldedYet(CARD),
      pull: repository.pullRequestOf(PR),
      pulls: repository.pullRequestsOf(CARD),
      head: repository.headOf(PR),
      linked: repository.linkedCardsOf('factory-0.53.0'),
      task: repository.taskOf('launch:3160'),
      decisions: repository.decisionsInForceAt(new Date(AT)),
      words: repository.ownerWordsInForce(),
      rounds: repository.changesRoundsOf(PR),
      cleanUpdates: repository.cleanUpdatesOf(PR),
      heads: repository.observedHeadsOf(PR),
      closed: repository.closedByRounds(AT, { queue: 'review', pr: PR, head: null }),
      shards: repository.windowShardsAt(new Date(AT)),
      decisionsShard: repository.decisionsShardAt(new Date(AT)),
    }).toEqual({ body: null, unfolded: false, pull: null, pulls: [], head: null, linked: [], task: null, decisions: [], words: [], rounds: 0, cleanUpdates: [], heads: [], closed: false, shards: [], decisionsShard: null })
  })

  it('the open owner stop and the latest turn are read by the query they are given, and no card reads nothing', () => {
    const { bench } = opened()
    const stopOfCard = 'SELECT id, payload FROM (SELECT 4 AS id, \'{}\' AS payload, 3160 AS card) WHERE card = ?'
    expect([CARD, CARD + 1, null].map(card => openOwnerStopOf(bench.db, card, stopOfCard)?.id)).toEqual([4, undefined, undefined])
    expect([CARD, CARD + 1].map(card => latestTurnIdOf(bench.db, card, given => `(SELECT 9 WHERE ${given} = 3160)`))).toEqual([9, null])
  })

  it('a move of the order and a suspension are recorded once for one request', () => {
    const { repository } = opened()
    expect([repository.recordMove(AT, 'policy', 5, PR, null), repository.recordMove(AT, 'policy', 5, PR, null)]).toEqual([true, false])
    expect([repository.recordSuspension(AT, 'policy', 6, [PR, PR + 1], null), repository.recordSuspension(AT, 'policy', 6, [PR, PR + 1], null)]).toEqual([true, false])
  })
})
