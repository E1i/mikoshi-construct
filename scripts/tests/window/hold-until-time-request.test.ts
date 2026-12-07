import type { DatabaseSync } from 'node:sqlite'
import type { RequestTools } from '../../window/window-requests.js'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cardHoldOn, liftableHoldsOn } from '../../core/card-hold.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, CARD_HELD, REQUEST_REFUSED } from '../../core/events.js'
import { queueTask } from '../../core/queue.js'
import { reduce } from '../../core/reducer.js'
import { busProjections, cardBusOfTheBus, openComposedBus, windowRequestBus } from '../../supervisor/composition.js'
import { requestOf, runRequest, WindowRequests } from '../../window/window-requests.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const TS = '2026-12-06T08:00:00.000Z'
const END = '2026-12-06T22:00+07:00'
const END_UTC = '2026-12-06T15:00:00.000Z'
const CARD = 2664

const buses: DatabaseSync[] = []

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function bus(): DatabaseSync {
  const db = openComposedBus(':memory:')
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

function requestedAs(db: DatabaseSync, kind: 'hold' | 'release', ...argv: string[]): ReturnType<WindowRequests['run']> {
  const lines: string[] = []
  expect(runRequest([kind, '--card', String(CARD), ...argv], db, new Date(TS), 'test-session', line => lines.push(line)), lines.join('\n')).toBe(0)
  const outcomes = new WindowRequests(db, () => new Date(TS), TOOLS, path.join(REPO_ROOT, 'no-owner-channel'), () => null, REPO_ROOT, {} as never, windowRequestBus()).run()
  reduce(db, 'pending', busProjections())
  return outcomes
}

function heldCount(db: DatabaseSync): unknown {
  return db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_HELD}'`).get()
}

describe('a window hold with an end time reaches the bus with its end as data', () => {
  it('bus:request hold --until writes a card.held whose end time is a lift the sweep reports once it has passed', () => {
    const db = bus()
    expect(requestedAs(db, 'hold', '--reason', 'the owner holds it for the night', '--until', END)).toEqual([expect.objectContaining({ kind: 'done' })])
    const payload = JSON.parse((db.prepare(`SELECT payload FROM events WHERE type = '${CARD_HELD}'`).get() as { payload: string }).payload) as unknown
    expect(payload).toMatchObject({ lift: { until: END_UTC } })
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).not.toBeNull()
    expect(liftableHoldsOn(cardBusOfTheBus(db), new Date(TS))).toEqual([])
    expect(liftableHoldsOn(cardBusOfTheBus(db), new Date(END_UTC))).toEqual([expect.objectContaining({ card: CARD, ended: END_UTC })])
  })

  it('a hold with --until and --until-merged carries both in one lift', () => {
    const db = bus()
    expect(requestedAs(db, 'hold', '--reason', 'the owner waits for the cut or the morning', '--until', END, '--until-merged', '#2665')).toEqual([expect.objectContaining({ kind: 'done' })])
    const payload = JSON.parse((db.prepare(`SELECT payload FROM events WHERE type = '${CARD_HELD}'`).get() as { payload: string }).payload) as unknown
    expect(payload).toMatchObject({ lift: { on: ['card-merged'], card: 2665, until: END_UTC } })
  })

  it.each([
    'until 2026-12-06 22:00',
    'held until 2026-12-06T22:00',
    'Until 2026-12-07',
    'do not resume until 22:00 tonight',
  ])('a hold whose reason names an end time without --until is refused with the flag to hold again with: %j', (reason) => {
    const db = bus()
    const [outcome] = requestedAs(db, 'hold', '--reason', reason)
    expect(outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining('hold again with --until ') })
    expect(heldCount(db)).toEqual({ n: 0 })
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${REQUEST_REFUSED}'`).get()).toEqual({ n: 1 })
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).toBeNull()
  })

  it('a hold whose reason names an end time beside --until is placed', () => {
    const db = bus()
    expect(requestedAs(db, 'hold', '--reason', 'until 2026-12-06 22:00 local', '--until', END)).toEqual([expect.objectContaining({ kind: 'done' })])
    expect(heldCount(db)).toEqual({ n: 1 })
  })

  it('a release whose reason names an end time is done: the refusal belongs to card.held alone', () => {
    const db = bus()
    requestedAs(db, 'hold', '--reason', 'the owner holds it')
    expect(requestedAs(db, 'release', '--reason', 'until 2026-12-06 22:00 passed')).toEqual([expect.objectContaining({ kind: 'done' })])
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).toBeNull()
  })

  it.each(['2026-12-06 22:00', '2026-12-06T22:00', 'tomorrow', '2026-13-40T22:00Z'])('--until that is not an ISO time with its zone is no request: %j', (until) => {
    expect(requestOf(['hold', '--card', String(CARD), '--reason', 'the owner holds it', '--until', until])).toBeNull()
  })

  it('a hold with no end time has nothing to lift at any time', () => {
    const db = bus()
    requestedAs(db, 'hold', '--reason', 'the owner holds it')
    expect(liftableHoldsOn(cardBusOfTheBus(db), new Date('2030-01-01T00:00:00.000Z'))).toEqual([])
  })
})
