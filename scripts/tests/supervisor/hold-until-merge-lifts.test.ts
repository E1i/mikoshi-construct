import type { RequestContext } from '../../window/requests/context.js'
import type { FakeTick } from '../bus/bus-fake.js'
import type { Clock } from '../bus/github-fake.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { cardHoldOn, liftableHoldsOn } from '../../core/card/card-hold.js'
import { CARD_ADMITTED, CARD_HELD, CARD_RELEASED, MERGE_DONE, PR_CLOSED, PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { holdFor } from '../../window/requests/hold.js'
import { requestOf } from '../../window/window-requests.js'
import { busOnFakeStore, orderAndShardTermTicksOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { benchOrderTick, BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../bus/merge-bench.js'
import { decisionsInForceAt } from '../bus/rules-on.js'
import { requestRepositoryOn } from '../bus/window-requests-on.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const LIFTS = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (db: DatabaseSync, card: number) => launchGenerationOf(LAUNCH_BUS.launches(db), card) }
const WALL_CLOCK = { now: () => new Date() } as Clock

function supervisorTicks(db: DatabaseSync): FakeTick {
  return orderAndShardTermTicksOnFakeStore(Rejection, db, { order: benchOrderTick(db, WALL_CLOCK), sweep: WaitLifts, product: LIFTS })
}

const TS = '2026-11-29T08:00:00.000Z'
const CARD = 2142
const BLOCKER = 2290
const OTHER = 2291
const OBSERVED_PR = 2051
const OBSERVED_HEAD = 'b'.repeat(40)

const buses: DatabaseSync[] = []
let sequence = 0

function cardHoldOf(db: DatabaseSync, card: number): string | null {
  return cardHoldOn(cardBusOnTheFake(db), card)
}

function liftableHolds(db: DatabaseSync): ReturnType<typeof liftableHoldsOn> {
  return liftableHoldsOn(cardBusOnTheFake(db), new Date(TS))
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
  reduce(db, 'pending', projectionsOnTheFake())
  return db
}

function held(db: DatabaseSync, argv: readonly string[]): void {
  sequence += 1
  const payload = requestOf(['hold', '--card', String(CARD), ...argv])
  expect(payload).not.toBeNull()
  const context = { now: () => TS, holds: () => cardBusOnTheFake(db), port: requestRepositoryOn(db, WINDOW_REQUEST_BUS) } as unknown as RequestContext
  expect(holdFor(context, sequence, payload!, CARD_HELD)).toMatchObject({ done: true })
  reduce(db, 'pending', projectionsOnTheFake())
}

function merged(db: DatabaseSync, card: number): void {
  sequence += 1
  appendEvent(db, { ts: TS, type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: card, pr: null, head: null, dedupeKey: `fixture:${MERGE_DONE}:${sequence}`, payload: {}, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
}

function observedMerged(db: DatabaseSync, card: number, pr: number): void {
  sequence += 1
  appendEvent(db, { ts: TS, type: PR_OBSERVED, actor: 'netwatch', cardId: card, pr, head: OBSERVED_HEAD, dedupeKey: `fixture:${PR_OBSERVED}:${sequence}`, payload: { card_id: card, base: 'main', head: OBSERVED_HEAD, branch: `feat/card-${card}`, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
  appendEvent(db, { ts: TS, type: PR_CLOSED, actor: 'netwatch', cardId: card, pr, head: OBSERVED_HEAD, dedupeKey: `fixture:${PR_CLOSED}:${sequence}`, payload: { merged: true }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
}

function tick(db: DatabaseSync): string[] {
  const lines = supervisorTicks(db).step()
  reduce(db, 'pending', projectionsOnTheFake())
  return lines
}

function launchState(db: DatabaseSync): unknown {
  return (db.prepare(`SELECT state FROM tasks WHERE card_id = ? AND queue = 'launch'`).get(CARD) as { state: unknown } | undefined)?.state
}

function liftOfTheHold(db: DatabaseSync): unknown {
  return liftableHolds(db).find(hold => hold.card === CARD)?.lift ?? null
}

const FORMS: Record<string, readonly string[]> = {
  'the --until-merged flag': ['--reason', 'the owner waits for the cut', '--until-merged', `#${BLOCKER}`],
  'the --until-merged flag beside a reason naming another card': ['--reason', `hold until #${OTHER} merges`, '--until-merged', `#${BLOCKER}`],
}

describe('a window hold until #N merges carries its lift as data and the sweep lifts it on the merge tick', () => {
  it('each form of the hold writes the card-merged lift, and the tick that records merge.done for #N releases the hold and queues the card again', () => {
    for (const [name, argv] of Object.entries(FORMS)) {
      const db = bus()
      held(db, argv)
      expect(liftOfTheHold(db), name).toEqual({ on: ['card-merged'], card: BLOCKER })
      expect(launchState(db), name).toBe('withdrawn')

      merged(db, OTHER)
      expect(tick(db).filter(line => line.includes('hold ')), name).toEqual([])
      expect(cardHoldOf(db, CARD), name).not.toBeNull()

      merged(db, BLOCKER)
      expect(tick(db), name).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: card #${BLOCKER} merged; queued again: `))]))
      expect(cardHoldOf(db, CARD), name).toBeNull()
      expect(launchState(db), name).toBe('queued')
      expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_RELEASED}'`).get(), name).toEqual({ n: 1 })
      expect(tick(db).filter(line => line.includes('hold ')), name).toEqual([])
    }
  })

  it('a merge the bus only observed, a pull request of #N closed as merged with no merge.done, lifts the hold', () => {
    const db = bus()
    held(db, ['--reason', 'the owner waits for the cut', '--until-merged', `#${BLOCKER}`])
    observedMerged(db, BLOCKER, OBSERVED_PR)
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${MERGE_DONE}'`).get()).toEqual({ n: 0 })
    expect(tick(db)).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: card #${BLOCKER} merged`))]))
    expect(cardHoldOf(db, CARD)).toBeNull()
  })

  it('a hold that names no card to wait for stays with the owner after any merge', () => {
    const db = bus()
    held(db, ['--reason', 'the owner holds it'])
    expect(liftOfTheHold(db)).toBeNull()
    merged(db, BLOCKER)
    tick(db)
    expect(cardHoldOf(db, CARD)).not.toBeNull()
    expect(launchState(db)).toBe('withdrawn')
  })

  it('a hold that names its merge only in the reason is refused, in every wording of the merge', () => {
    for (const wording of ['merges', 'is merged', 'has merged']) {
      const db = bus()
      sequence += 1
      const payload = requestOf(['hold', '--card', String(CARD), '--reason', `hold until #${BLOCKER} ${wording}`])
      const executed = holdFor({ now: () => TS, holds: () => cardBusOnTheFake(db), port: requestRepositoryOn(db, WINDOW_REQUEST_BUS) } as unknown as RequestContext, sequence, payload!, CARD_HELD)
      expect(executed, wording).toMatchObject({ done: false, why: expect.stringContaining(`--until-merged #${BLOCKER}`) })
      expect(cardHoldOf(db, CARD), wording).toBeNull()
    }
  })

  it('a takeover that carries a card-merged lift is not a liftable owner hold', () => {
    const db = bus()
    appendEvent(db, { ts: TS, type: CARD_HELD, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD_HELD}:takeover`, payload: { reason: 'the window takes it over', takeover: 'window', lift: { on: ['card-merged'], card: BLOCKER } }, legacy: false })
    expect(liftOfTheHold(db)).toBeNull()
  })

  it('a hold placed again after the lift is not lifted by the merge that lifted the first', () => {
    const db = bus()
    held(db, ['--reason', 'the owner waits for the cut', '--until-merged', `#${BLOCKER}`])
    merged(db, BLOCKER)
    tick(db)
    held(db, ['--reason', 'the owner holds it again'])
    tick(db)
    expect(cardHoldOf(db, CARD)).not.toBeNull()
  })
})

describe('a hold with an end time is lifted by the supervisor tick on its own clock', () => {
  const PASSED_END = '2026-11-29T22:00+07:00'
  const PASSED_END_UTC = '2026-11-29T15:00:00.000Z'
  const FAR_END = '2099-01-01T00:00Z'

  it('the composed tick releases a hold whose end has passed and queues the card again, once', () => {
    const db = bus()
    held(db, ['--reason', 'the owner holds it for the night', '--until', PASSED_END])
    expect(launchState(db)).toBe('withdrawn')
    expect(tick(db)).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: its end time ${PASSED_END_UTC} has passed; queued again: `))]))
    expect(cardHoldOf(db, CARD)).toBeNull()
    expect(launchState(db)).toBe('queued')
    expect(tick(db).filter(line => line.includes('hold '))).toEqual([])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_RELEASED}'`).get()).toEqual({ n: 1 })
  })

  it('the composed tick leaves a hold whose end is still ahead', () => {
    const db = bus()
    held(db, ['--reason', 'the owner holds it for the night', '--until', FAR_END])
    expect(tick(db).filter(line => line.includes('hold '))).toEqual([])
    expect(cardHoldOf(db, CARD)).not.toBeNull()
    expect(launchState(db)).toBe('withdrawn')
  })
})
