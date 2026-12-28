import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED } from '../../core/events/events.js'
import { FENCED_SESSION, fencedSessionEnd } from '../../nodes/launch/fenced-session.js'
import { BusFake } from './bus-fake.js'

const CARD = 2726
const TS = '2026-12-06T10:00:00.000Z'
const ACTOR = 'worker:launch:s1'
const LAUNCH = { ts: TS, actor: ACTOR, cardId: CARD, taskKey: `launch:card:${CARD}` }
const STOPPED = { session: 's-own', pid: 7, pgid: 7 }

function record(bus: BusFake, type: string, key: string, payload: Record<string, unknown>): void {
  bus.append({ ts: TS, type, actor: ACTOR, cardId: CARD, pr: null, head: null, dedupeKey: key, payload, legacy: false })
}

function admitted(bus: BusFake): void {
  record(bus, CARD_ADMITTED, `${CARD_ADMITTED}:first`, { lane: 'lane-a', decision: 'cheap', contour: 'cheap', depends: [] })
}

function settle(bus: BusFake): void {
  for (const event of fencedSessionEnd(bus, LAUNCH, STOPPED))
    bus.append(event)
}

describe('a fenced launch leaves no session', () => {
  it('a fenced launch leaves the card with no live session holding its touches', () => {
    const bus = new BusFake()
    admitted(bus)
    record(bus, CARD_STARTED, `${CARD_STARTED}:racing`, { session: 's-own', pid: 7, pgid: 7 })

    settle(bus)

    expect(bus.all([CARD_SESSION_ENDED]).map(row => row.data)).toEqual([expect.objectContaining({ session: 's-own', pgid: 7, stopped: true })])
    expect(bus.all([CARD_STOPPED]).map(row => row.data)).toEqual([expect.objectContaining({ reason: 'fault', detail: expect.stringContaining(FENCED_SESSION) })])
    expect(bus.latest({ types: [CARD_ADMITTED] })?.data).toEqual({ lane: 'lane-a', decision: 'cheap', contour: 'cheap', depends: [], admission: `${FENCED_SESSION}:${CARD_STARTED}:racing` })
  })

  it('a continuation recorded under the stopped session is ended the same way', () => {
    const bus = new BusFake()
    admitted(bus)
    record(bus, CARD_STARTED, `${CARD_STARTED}:earlier`, { session: 's-earlier' })
    record(bus, CARD_SESSION_ENDED, `${CARD_SESSION_ENDED}:earlier`, { session: 's-earlier' })
    record(bus, CARD_CONTINUED, `${CARD_CONTINUED}:racing`, { session: 's-own' })

    expect(fencedSessionEnd(bus, LAUNCH, STOPPED).map(event => event.dedupeKey)).toEqual([
      `${CARD_SESSION_ENDED}:${CARD_CONTINUED}:racing`,
      `${CARD_STOPPED}:${FENCED_SESSION}:${CARD_CONTINUED}:racing`,
      `${CARD_ADMITTED}:${FENCED_SESSION}:${CARD_CONTINUED}:racing`,
    ])
  })

  it('a newest start under another session id is a live session of someone else and is left alone', () => {
    const bus = new BusFake()
    admitted(bus)
    record(bus, CARD_STARTED, `${CARD_STARTED}:own`, { session: 's-own' })
    record(bus, CARD_CONTINUED, `${CARD_CONTINUED}:other`, { session: 's-other' })

    expect(fencedSessionEnd(bus, LAUNCH, STOPPED)).toEqual([])
  })

  it('a start that is already closed is not ended twice', () => {
    const bus = new BusFake()
    admitted(bus)
    record(bus, CARD_STARTED, `${CARD_STARTED}:racing`, { session: 's-own' })
    settle(bus)

    expect(fencedSessionEnd(bus, LAUNCH, STOPPED)).toEqual([])
    expect(bus.all([CARD_SESSION_ENDED])).toHaveLength(1)
  })

  it('a stop recorded after the start closes it as well', () => {
    const bus = new BusFake()
    admitted(bus)
    record(bus, CARD_STARTED, `${CARD_STARTED}:racing`, { session: 's-own' })
    record(bus, CARD_STOPPED, `${CARD_STOPPED}:racing`, { reason: 'fault' })

    expect(fencedSessionEnd(bus, LAUNCH, STOPPED)).toEqual([])
  })

  it('no start at all leaves nothing to end', () => {
    const bus = new BusFake()
    admitted(bus)

    expect(fencedSessionEnd(bus, LAUNCH, STOPPED)).toEqual([])
  })

  it('a card with no admission of its own is ended and stopped but not queued again', () => {
    const bus = new BusFake()
    record(bus, CARD_ADMITTED, `${CARD_ADMITTED}:backfill`, { lane: 'lane-a', source: 'backfill' })
    record(bus, CARD_STARTED, `${CARD_STARTED}:racing`, { session: 's-own' })

    expect(fencedSessionEnd(bus, LAUNCH, STOPPED).map(event => event.type)).toEqual([CARD_SESSION_ENDED, CARD_STOPPED])
  })
})
