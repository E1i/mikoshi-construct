import type { RequestTools } from '../../window/window-requests.js'
import type { FakeTick } from '../bus/bus-fake.js'
import type { Clock } from '../bus/github-fake.js'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { cardHoldOn, liftableHoldsOn } from '../../core/card/card-hold.js'
import { CARD_ADMITTED, CARD_HELD, MERGE_DONE, REQUEST_REFUSED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { requestOf } from '../../window/window-requests.js'
import { busOnFakeStore, orderAndShardTermTicksOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { benchOrderTick, BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake as cardBusOfTheBus, LAUNCH_BUS } from '../bus/merge-bench.js'
import { decisionsInForceAt } from '../bus/rules-on.js'
import { runRequest, WindowRequests } from '../bus/window-requests-on.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOfTheBus, launch: LAUNCH_BUS })
const LIFTS = { cardsOf: cardBusOfTheBus, holdsOf: cardBusOfTheBus, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (db: DatabaseSync, card: number) => launchGenerationOf(LAUNCH_BUS.launches(db), card) }
const WALL_CLOCK = { now: () => new Date() } as Clock

function supervisorTicks(db: DatabaseSync): FakeTick {
  return orderAndShardTermTicksOnFakeStore(Rejection, db, { order: benchOrderTick(db, WALL_CLOCK), sweep: WaitLifts, product: LIFTS })
}

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const TS = '2026-11-30T08:00:00.000Z'
const CARD = 2487
const BLOCKER = 2494

const buses: DatabaseSync[] = []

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

function refuse(): never {
  throw new Error('a hold reaches no tool')
}

const TOOLS: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }

function requested(db: DatabaseSync, ...argv: string[]): ReturnType<WindowRequests['run']> {
  return requestedAs(db, 'hold', ...argv)
}

function requestedAs(db: DatabaseSync, kind: 'hold' | 'release', ...argv: string[]): ReturnType<WindowRequests['run']> {
  const lines: string[] = []
  expect(runRequest(WINDOW_REQUEST_BUS, [kind, '--card', String(CARD), ...argv], db, new Date(TS), 'test-session', line => lines.push(line)), lines.join('\n')).toBe(0)
  const outcomes = new WindowRequests(db, () => new Date(TS), TOOLS, WINDOW_REQUEST_BUS, path.join(REPO_ROOT, 'no-owner-channel'), () => null, REPO_ROOT, {} as never).run()
  reduce(db, 'pending', busProjections())
  return outcomes
}

function merged(db: DatabaseSync, card: number): string[] {
  appendEvent(db, { ts: TS, type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: card, pr: null, head: null, dedupeKey: `fixture:${MERGE_DONE}:${card}`, payload: {}, legacy: false })
  reduce(db, 'pending', busProjections())
  const lines = supervisorTicks(db).step()
  reduce(db, 'pending', busProjections())
  return lines.filter(line => line.includes('hold '))
}

describe('a window hold until a card merges reaches the bus with its lift', () => {
  it('bus:request hold --until-merged writes a card.held that lifts when the named card merges', () => {
    const db = bus()
    expect(requested(db, '--reason', `held until #${BLOCKER} merges`, '--until-merged', `#${BLOCKER}`)).toEqual([expect.objectContaining({ kind: 'done' })])
    const payload = JSON.parse((db.prepare(`SELECT payload FROM events WHERE type = '${CARD_HELD}'`).get() as { payload: string }).payload) as unknown
    expect(payload).toMatchObject({ lift: { on: ['card-merged'], card: BLOCKER } })
    expect(liftableHolds(db).find(hold => hold.card === CARD)?.lift).toEqual({ on: ['card-merged'], card: BLOCKER })
    expect(cardHoldOf(db, CARD)).not.toBeNull()

    expect(merged(db, BLOCKER)).toEqual([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: card #${BLOCKER} merged`))])
    expect(cardHoldOf(db, CARD)).toBeNull()
  })

  it.each([
    `until #${BLOCKER} merges`,
    `hold until #${BLOCKER} is merged`,
    `until #${BLOCKER} has merged`,
    `Until #${BLOCKER} merges`,
    `do not resume until #${BLOCKER} merges and the owner re-reads it`,
  ])('a hold whose reason names until a card merges without --until-merged is refused: %j', (reason) => {
    const db = bus()
    const [outcome] = requested(db, '--reason', reason)
    expect(outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`--until-merged #${BLOCKER}`) })
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_HELD}'`).get()).toEqual({ n: 0 })
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${REQUEST_REFUSED}'`).get()).toEqual({ n: 1 })
    expect(cardHoldOf(db, CARD)).toBeNull()
  })

  it('a release whose reason names until a card merges is done: the refusal belongs to card.held alone', () => {
    const db = bus()
    expect(requested(db, '--reason', 'the owner holds it')).toEqual([expect.objectContaining({ kind: 'done' })])
    expect(requestedAs(db, 'release', '--reason', `until #${BLOCKER} merges`)).toEqual([expect.objectContaining({ kind: 'done' })])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${REQUEST_REFUSED}'`).get()).toEqual({ n: 0 })
    expect(cardHoldOf(db, CARD)).toBeNull()
  })

  it('a hold whose reason names no merge is still placed without a lift', () => {
    const db = bus()
    expect(requested(db, '--reason', 'the owner holds it')).toEqual([expect.objectContaining({ kind: 'done' })])
    expect(liftableHolds(db)).toEqual([])
    expect(cardHoldOf(db, CARD)).not.toBeNull()
  })
})

describe('a window hold with an end time reaches the bus with its end as a lift', () => {
  const END = '2026-11-30T22:00+07:00'
  const END_UTC = '2026-11-30T15:00:00.000Z'

  it('requestOf parses hold --until into the UTC end, and refuses an --until that is not an ISO time with its zone', () => {
    expect(requestOf(['hold', '--card', String(CARD), '--reason', 'the owner holds it', '--until', END])).toEqual({ kind: 'hold', card: CARD, reason: 'the owner holds it', until: END_UTC })
    for (const until of ['2026-11-30 22:00', '2026-11-30T22:00', 'tomorrow', '2026-02-30T22:00Z'])
      expect(requestOf(['hold', '--card', String(CARD), '--reason', 'the owner holds it', '--until', until]), until).toBeNull()
  })

  it('bus:request hold --until writes a card.held whose lift carries the end time in UTC', () => {
    const db = bus()
    expect(requested(db, '--reason', 'the owner holds it for the night', '--until', END)).toEqual([expect.objectContaining({ kind: 'done' })])
    const payload = JSON.parse((db.prepare(`SELECT payload FROM events WHERE type = '${CARD_HELD}'`).get() as { payload: string }).payload) as unknown
    expect(payload).toMatchObject({ lift: { until: END_UTC } })
    expect(liftableHoldsOn(cardBusOfTheBus(db), new Date(END_UTC))).toEqual([expect.objectContaining({ card: CARD, ended: END_UTC })])
  })

  it('bus:request hold whose reason names an end time without --until is refused with the flag to hold again with', () => {
    const db = bus()
    const [outcome] = requested(db, '--reason', 'until 2026-11-30 22:00')
    expect(outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining('hold again with --until ') })
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_HELD}'`).get()).toEqual({ n: 0 })
  })
})
