import type { DatabaseSync } from 'node:sqlite'
import type { RequestContext } from '../../window/requests/context.js'
import { afterEach, describe, expect, it } from 'vitest'
import { cardHoldOn, liftableHoldsOn } from '../../core/card-hold.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, CARD_HELD, CARD_RELEASED, MERGE_DONE } from '../../core/events.js'
import { queueTask } from '../../core/queue.js'
import { reduce } from '../../core/reducer.js'
import { busProjections, cardBusOfTheBus, openComposedBus, waitLiftParts } from '../../supervisor/composition.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { holdFor } from '../../window/requests/hold.js'
import { requestOf } from '../../window/window-requests.js'

const HELD_AT = '2026-12-06T08:00:00.000Z'
const END = '2026-12-06T22:00:00+07:00'
const END_UTC = '2026-12-06T15:00:00.000Z'
const BEFORE_THE_END = new Date('2026-12-06T14:59:59.000Z')
const AFTER_THE_END = new Date('2026-12-07T05:17:00.000Z')
const CARD = 2664
const BLOCKER = 2665

const buses: DatabaseSync[] = []
let sequence = 0

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function bus(): DatabaseSync {
  const db = openComposedBus(':memory:')
  buses.push(db)
  appendEvent(db, { ts: HELD_AT, type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD}:admitted`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
  queueTask(db, HELD_AT, { queue: 'launch', cardId: CARD })
  reduce(db, 'pending', busProjections())
  return db
}

function held(db: DatabaseSync, argv: readonly string[]): void {
  sequence += 1
  const payload = requestOf(['hold', '--card', String(CARD), ...argv])
  expect(payload).not.toBeNull()
  const context = { db, now: () => HELD_AT, holds: () => cardBusOfTheBus(db) } as unknown as RequestContext
  expect(holdFor(context, sequence, payload!, CARD_HELD)).toMatchObject({ done: true })
  reduce(db, 'pending', busProjections())
}

function tickAt(db: DatabaseSync, now: Date): string[] {
  const lines = new WaitLifts(db, () => now, waitLiftParts(db, () => now)).step()
  reduce(db, 'pending', busProjections())
  return lines.filter(line => line.includes('hold '))
}

function launchState(db: DatabaseSync): unknown {
  return (db.prepare(`SELECT state FROM tasks WHERE card_id = ? AND queue = 'launch'`).get(CARD) as { state: unknown } | undefined)?.state
}

function releases(db: DatabaseSync): unknown {
  return db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_RELEASED}'`).get()
}

describe('a hold with an end time releases itself at that time', () => {
  it('stays held before its end, and the lift tick after it releases the hold and queues the card again with no window request', () => {
    const db = bus()
    held(db, ['--reason', 'the owner holds it for the night', '--until', END])
    expect(launchState(db)).toBe('withdrawn')
    expect(liftableHoldsOn(cardBusOfTheBus(db), BEFORE_THE_END)).toEqual([])

    expect(tickAt(db, BEFORE_THE_END)).toEqual([])
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).not.toBeNull()
    expect(launchState(db)).toBe('withdrawn')

    expect(liftableHoldsOn(cardBusOfTheBus(db), AFTER_THE_END)).toEqual([expect.objectContaining({ card: CARD, ended: END_UTC })])
    expect(tickAt(db, AFTER_THE_END)).toEqual([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: its end time ${END_UTC} has passed; queued again: `))])
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).toBeNull()
    expect(launchState(db)).toBe('queued')
    expect(releases(db)).toEqual({ n: 1 })

    expect(tickAt(db, AFTER_THE_END)).toEqual([])
    expect(releases(db)).toEqual({ n: 1 })
  })

  it('a hold with both an end time and a card to wait for lifts on whichever comes first', () => {
    const db = bus()
    held(db, ['--reason', 'the owner waits for the cut or the morning', '--until', END, '--until-merged', `#${BLOCKER}`])
    appendEvent(db, { ts: HELD_AT, type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: BLOCKER, pr: null, head: null, dedupeKey: `fixture:${MERGE_DONE}:${BLOCKER}`, payload: {}, legacy: false })
    reduce(db, 'pending', busProjections())
    expect(tickAt(db, BEFORE_THE_END)).toEqual([expect.stringMatching(new RegExp(`hold \\d+ #${CARD} lifted: card #${BLOCKER} merged`))])
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).toBeNull()
  })

  it('a hold placed again after the end with no end time stays with the owner', () => {
    const db = bus()
    held(db, ['--reason', 'the owner holds it for the night', '--until', END])
    tickAt(db, AFTER_THE_END)
    held(db, ['--reason', 'the owner holds it again'])
    expect(tickAt(db, AFTER_THE_END)).toEqual([])
    expect(cardHoldOn(cardBusOfTheBus(db), CARD)).not.toBeNull()
  })

  it('a takeover that carries an end time is not lifted by it', () => {
    const db = bus()
    appendEvent(db, { ts: HELD_AT, type: CARD_HELD, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD_HELD}:takeover`, payload: { reason: 'the window takes it over', takeover: 'window', lift: { until: END_UTC } }, legacy: false })
    reduce(db, 'pending', busProjections())
    expect(liftableHoldsOn(cardBusOfTheBus(db), AFTER_THE_END)).toEqual([])
  })
})
