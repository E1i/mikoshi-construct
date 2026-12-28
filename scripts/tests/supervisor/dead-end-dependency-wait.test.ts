import type { BusQueueSource } from '../../core/ports/bus-contract.js'
import type { NodeCandidates } from '../../core/repositories/queue-repository.js'
import type { DeadEndEvents, DeadEndParts } from '../../supervisor/dead-ends.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_HELD, CARD_STOPPED, MERGE_DONE, OWNER_WAIT_OPENED, QUESTION_AGENT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import { mergedCards, ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { nodeCandidatesOn } from '../../core/repositories/queue-repository.js'
import { roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { brokenRouteLine, DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { ANSWER_QUEUE_SOURCE } from '../bus/answer-detection.js'
import { busOnFakeStore, composeBusOnFakeStore, deadEndEventsOnFakeStore, openOwnerWaitOnFakeStore, registerFakeQueueFunctions } from '../bus/bus-fake.js'
import { LAUNCH_SOURCE } from '../bus/launch-detection.js'
import { cardBusOnTheFake } from '../bus/merge-bench.js'
import { mergeCandidatesOf } from '../bus/merge-detection.js'
import { reviewCandidatesOf } from '../bus/review-detection.js'
import { decisionsInForceAt } from '../bus/rules-on.js'
import { UPDATE_SOURCE } from '../bus/update-detection.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const composeBus = composeBusOnFakeStore({
  cardFunctions: (db) => {
    registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine)
    registerFakeQueueFunctions(Rejection, db, mergedCards)
  },
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const SOURCES: Readonly<Record<string, BusQueueSource>> = {
  answer: ANSWER_QUEUE_SOURCE,
  update: UPDATE_SOURCE,
  launch: LAUNCH_SOURCE,
}
const CANDIDATES: readonly NodeCandidates[] = [
  ...Object.entries(SOURCES).map(([node, source]): NodeCandidates => ({ node, selects: (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)] })),
  { node: 'review', selects: (db, ts) => reviewCandidatesOf(db, ts).map(task => task.cardId) },
  { node: 'merge', selects: (db, ts) => mergeCandidatesOf(db, ts).map(task => task.cardId) },
]

function deadEndEvents(db: DatabaseSync): DeadEndEvents {
  return deadEndEventsOnFakeStore(Rejection, db, {
    roundsOf: roundRepositoryOf,
    cardsOf: cardBusOnTheFake,
    holdsOf: cardBusOnTheFake,
    mergedCards,
    decisionsAt: decisionsInForceAt,
    openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
    nobodyHolds: (bus, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(bus), heldElsewhere, ignoredActor),
  })
}

function deadEndParts(db: DatabaseSync): DeadEndParts {
  return { decisionCommandOf: cardDecisionCommand, selecting: (card, ts) => selectingNodes(nodeCandidatesOn(db, CANDIDATES), ts, card), events: deadEndEvents(db), relaunchesOnItsAnswer }
}

const LAST_EVENT_AT = '2026-11-26T08:00:00.000Z'
const ROUND_MS = UNMEASURED_ROUND_MINUTES * 60_000
const PAST_THE_ROUND = new Date(Date.parse(LAST_EVENT_AT) + ROUND_MS + 5 * 60_000)
const CARD = 2319
const DEPENDENCY = 2290
const STARTED = 'started'
const buses: DatabaseSync[] = []
let sequence = 0

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function bus(): DatabaseSync {
  const db = composeBus(openBus(':memory:'))
  buses.push(db)
  return db
}

function put(db: DatabaseSync, type: string, card: number, payload: Record<string, unknown>, ts = LAST_EVENT_AT, state = 'stopped'): void {
  sequence += 1
  appendEvent(db, { ts, type, actor: 'netwatch', cardId: card, pr: null, head: null, dedupeKey: `fixture:${type}:${sequence}`, payload, legacy: false })
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, (SELECT max(id) FROM events)) ON CONFLICT(card_id) DO UPDATE SET event_id = excluded.event_id, state = excluded.state').run(card, state)
}

function stoppedCard(db: DatabaseSync, depends: readonly number[]): void {
  put(db, CARD_ADMITTED, CARD, { card: `#${CARD}`, lane: 'lane-1', text: `card: #${CARD}`, depends })
  put(db, CARD_STOPPED, CARD, { reason: QUESTION_AGENT })
}

function count(db: DatabaseSync, type: string): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events WHERE type = ? AND actor = ?').get(type, DEAD_END_ACTOR) as { n: number }).n)
}

function blindDetector(db: DatabaseSync, at: Date): DeadEnds {
  return new DeadEnds(() => at, { ...deadEndParts(db), events: { ...deadEndEvents(db), cardsOfUnclosedOwnerWaits: () => [] } })
}

describe('deadEnds reads the same lift conditions as the sweep', () => {
  it('a card waiting on an unmerged dependency or a hold-until is no dead end, and a re-raised dead end the route table sends to the answer node asks the owner nothing', () => {
    const waiting = bus()
    stoppedCard(waiting, [DEPENDENCY])
    expect(new DeadEnds(() => PAST_THE_ROUND, deadEndParts(waiting)).step()).toEqual([])
    expect(count(waiting, BOARD_ALARM)).toBe(0)

    const held = bus()
    stoppedCard(held, [])
    put(held, CARD_HELD, CARD, { reason: 'hold until #2290 merges', request: 1 })
    expect(new DeadEnds(() => PAST_THE_ROUND, deadEndParts(held)).step()).toEqual([])

    for (const [hold, raises] of [[true, 0], [false, 1]] as const) {
      const started = bus()
      put(started, CARD_ADMITTED, CARD, { card: `#${CARD}`, lane: 'lane-1', text: `card: #${CARD}`, depends: [] }, LAST_EVENT_AT, STARTED)
      if (hold)
        put(started, CARD_HELD, CARD, { reason: 'hold until #2290 merges', request: 1 }, LAST_EVENT_AT, STARTED)
      new DeadEnds(() => PAST_THE_ROUND, deadEndParts(started)).step()
      expect([`${STARTED} held ${hold}`, count(started, BOARD_ALARM)]).toEqual([`${STARTED} held ${hold}`, raises])
    }

    const raised = bus()
    stoppedCard(raised, [DEPENDENCY])
    appendEvent(raised, { ts: LAST_EVENT_AT, type: MERGE_DONE, actor: 'netwatch', cardId: DEPENDENCY, pr: null, head: null, dedupeKey: 'fixture:merged-dependency', payload: {}, legacy: false })
    const first = blindDetector(raised, PAST_THE_ROUND).step()
    put(raised, CARD_STOPPED, CARD, { reason: QUESTION_AGENT }, PAST_THE_ROUND.toISOString())
    const again = blindDetector(raised, new Date(PAST_THE_ROUND.getTime() + 2 * ROUND_MS)).step()

    expect(count(raised, BOARD_ALARM)).toBe(2)
    expect(count(raised, OWNER_WAIT_OPENED)).toBe(0)
    expect([...first, ...again].every(line => line.endsWith(brokenRouteLine('answer')))).toBe(true)
  })
})
