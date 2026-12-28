import type { RequestContext } from '../../window/requests/context.js'
import type { FakeTick } from '../bus/bus-fake.js'
import type { Clock } from '../bus/github-fake.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { cardHoldOn, liftableHoldsOn, releaseHoldAndQueueAgainOn, withdrawLaunchTasksOfHeldCardsOn } from '../../core/card/card-hold.js'
import { CARD_ADMITTED, CARD_HELD, MERGE_DONE } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { holdFor } from '../../window/requests/hold.js'
import { requestOf } from '../../window/window-requests.js'
import { busOnFakeStore, orderAndShardTermTicksOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { benchOrderTick, BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake as cardBusOfTheBus, LAUNCH_BUS } from '../bus/merge-bench.js'
import { decisionsInForceAt } from '../bus/rules-on.js'
import { requestRepositoryOn } from '../bus/window-requests-on.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOfTheBus, launch: LAUNCH_BUS })
const LIFTS = { cardsOf: cardBusOfTheBus, holdsOf: cardBusOfTheBus, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (db: DatabaseSync, card: number) => launchGenerationOf(LAUNCH_BUS.launches(db), card) }
const WALL_CLOCK = { now: () => new Date() } as Clock

function supervisorTicks(db: DatabaseSync): FakeTick {
  return orderAndShardTermTicksOnFakeStore(Rejection, db, { order: benchOrderTick(db, WALL_CLOCK), sweep: WaitLifts, product: LIFTS })
}

const TS = '2026-11-29T08:00:00.000Z'
const CARD = 2142
const NAMED_IN_THE_REASON = 2290
const NAMED_BY_THE_FLAG = 2291

const buses: DatabaseSync[] = []
let sequence = 0

function cardHoldOf(db: DatabaseSync, card: number): string | null {
  return cardHoldOn(cardBusOfTheBus(db), card)
}

function liftableHolds(db: DatabaseSync): ReturnType<typeof liftableHoldsOn> {
  return liftableHoldsOn(cardBusOfTheBus(db), new Date(TS))
}

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function bus(): DatabaseSync {
  const db = openBus(':memory:')
  buses.push(db)
  appendEvent(db, { ts: TS, type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD}:admitted`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
  queueTask(db, TS, { queue: 'launch', cardId: CARD })
  reduce(db, 'pending', busProjections())
  return db
}

function held(db: DatabaseSync, argv: readonly string[]): void {
  sequence += 1
  const payload = requestOf(['hold', '--card', String(CARD), ...argv])
  expect(payload).not.toBeNull()
  const context = { now: () => TS, holds: () => cardBusOfTheBus(db), port: requestRepositoryOn(db, WINDOW_REQUEST_BUS) } as unknown as RequestContext
  expect(holdFor(context, sequence, payload!, CARD_HELD)).toMatchObject({ done: true })
  reduce(db, 'pending', busProjections())
}

function heldBeforeTheLiftWasData(db: DatabaseSync, reason: string): void {
  sequence += 1
  appendEvent(db, { ts: TS, type: CARD_HELD, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD_HELD}:${sequence}`, payload: { request: sequence, reason }, legacy: false })
  reduce(db, 'pending', busProjections())
}

function merged(db: DatabaseSync, card: number): string[] {
  sequence += 1
  appendEvent(db, { ts: TS, type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: card, pr: null, head: null, dedupeKey: `fixture:${MERGE_DONE}:${sequence}`, payload: {}, legacy: false })
  reduce(db, 'pending', busProjections())
  const lines = supervisorTicks(db).step()
  reduce(db, 'pending', busProjections())
  return lines.filter(line => line.includes('hold '))
}

function heldLift(db: DatabaseSync): unknown {
  return (db.prepare(`SELECT payload FROM events WHERE type = '${CARD_HELD}' ORDER BY id DESC LIMIT 1`).get() as { payload: string }).payload
}

function launchStates(db: DatabaseSync): unknown[] {
  return (db.prepare(`SELECT state FROM tasks WHERE card_id = ? AND queue = 'launch'`).all(CARD) as { state: string }[]).map(row => row.state)
}

describe('the port composition binds folds every task event it appends into the tasks row', () => {
  it('a held card has its queued launch withdrawn, and queued again on release, through the root port', () => {
    const db = bus()
    heldBeforeTheLiftWasData(db, 'the owner reads it first')
    expect(launchStates(db)).toEqual(['queued'])

    const withdrawn = withdrawLaunchTasksOfHeldCardsOn(cardBusOfTheBus(db), TS)
    expect(withdrawn).toHaveLength(1)
    expect(launchStates(db)).toEqual(['withdrawn'])

    const after = 'port-release'
    const again = releaseHoldAndQueueAgainOn(cardBusOfTheBus(db), TS, CARD, { dedupeKey: `card.released:${after}`, reason: 'read', request: null, after })
    expect(again).toEqual({ released: true, requeued: withdrawn })
    expect(launchStates(db)).toEqual(['queued'])
  })
})

describe('a hold lifts on the card its declared lift names and never on a card its reason names', () => {
  it('hold --reason naming #A with --until-merged #B stays held when #A merges and lifts when #B merges', () => {
    const db = bus()
    held(db, ['--reason', `wait until #${NAMED_IN_THE_REASON} merges`, '--until-merged', `#${NAMED_BY_THE_FLAG}`])
    expect(JSON.parse(heldLift(db) as string)).toMatchObject({ reason: `wait until #${NAMED_IN_THE_REASON} merges`, lift: { on: ['card-merged'], card: NAMED_BY_THE_FLAG } })
    expect(liftableHolds(db).find(hold => hold.card === CARD)?.lift).toEqual({ on: ['card-merged'], card: NAMED_BY_THE_FLAG })

    expect(merged(db, NAMED_IN_THE_REASON)).toEqual([])
    expect(cardHoldOf(db, CARD)).not.toBeNull()

    expect(merged(db, NAMED_BY_THE_FLAG)).toEqual([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: card #${NAMED_BY_THE_FLAG} merged`))])
    expect(cardHoldOf(db, CARD)).toBeNull()
  })

  it.each([
    `until #${NAMED_IN_THE_REASON} merges`,
    `hold until #${NAMED_IN_THE_REASON} is merged`,
    `do not resume until #${NAMED_IN_THE_REASON} merges and the owner re-reads it`,
  ])('a hold with no declared lift whose reason reads %j is not released when that card merges, and the window can no longer place one', (reason) => {
    const db = bus()
    heldBeforeTheLiftWasData(db, reason)
    expect(liftableHolds(db)).toEqual([])
    expect(merged(db, NAMED_IN_THE_REASON)).toEqual([])
    expect(cardHoldOf(db, CARD)).toBe(`card #${CARD} is held for the owner: ${reason}`)

    const fresh = bus()
    const context = { now: () => TS, holds: () => cardBusOfTheBus(fresh), port: requestRepositoryOn(fresh, WINDOW_REQUEST_BUS) } as unknown as RequestContext
    expect(holdFor(context, 1, requestOf(['hold', '--card', String(CARD), '--reason', reason])!, CARD_HELD)).toMatchObject({ done: false })
    expect(cardHoldOf(fresh, CARD)).toBeNull()
  })

  it.each([
    ['a valid lift of another kind naming the card', { on: ['dependency-merged'], card: NAMED_BY_THE_FLAG }],
    ['a card-merged lift that names no card', { on: ['card-merged'] }],
  ])('a hold carrying %s is not liftable and stays held when that card merges', (_, lift) => {
    const db = bus()
    sequence += 1
    appendEvent(db, { ts: TS, type: CARD_HELD, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD_HELD}:${sequence}`, payload: { request: sequence, reason: 'the owner holds it', lift }, legacy: false })
    reduce(db, 'pending', busProjections())
    expect(liftableHolds(db)).toEqual([])
    expect(merged(db, NAMED_BY_THE_FLAG)).toEqual([])
    expect(cardHoldOf(db, CARD)).toBe(`card #${CARD} is held for the owner: the owner holds it`)
  })
})
