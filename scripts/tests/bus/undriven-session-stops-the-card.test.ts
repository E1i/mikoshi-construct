import type { RecordedSessionEnd, SessionEndKind } from '../../supervisor/undriven-stop.js'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED } from '../../core/events/events.js'
import { UNDRIVEN_SESSION, undrivenStop } from '../../supervisor/undriven-stop.js'
import { BusFake } from './bus-fake.js'

const CARD = 2741
const TS = '2026-12-06T10:00:00.000Z'
const ACTOR = 'worker:supervisor:stalled-sessions'
const TREE = '/trees/2741'

function record(bus: BusFake, type: string, key: string, payload: Record<string, unknown>): number {
  bus.append({ ts: TS, type, actor: ACTOR, cardId: CARD, pr: null, head: null, dedupeKey: key, payload, legacy: false })
  return bus.all([type]).at(-1)!.id
}

function started(bus: BusFake): number {
  record(bus, CARD_ADMITTED, `${CARD_ADMITTED}:first`, { lane: 'lane-a', decision: 'cheap', contour: 'cheap', depends: [] })
  return record(bus, CARD_STARTED, `${CARD_STARTED}:own`, { session: 's-own', worktree: TREE })
}

function endOf(startId: number, kind: SessionEndKind): RecordedSessionEnd {
  return { ts: TS, actor: ACTOR, cardId: CARD, startId, kind, tree: TREE }
}

function settle(bus: BusFake, end: RecordedSessionEnd): void {
  for (const event of undrivenStop(bus, end))
    bus.append(event)
}

describe('an undriven session stops the card', () => {
  it('an undriven end stops the card on a fault naming the start and the dead tree, and readmits its latest admission', () => {
    const bus = new BusFake()
    const start = started(bus)

    settle(bus, endOf(start, 'undriven'))

    const stops = bus.all([CARD_STOPPED]).map(row => row.data)
    expect(stops).toEqual([{ reason: 'fault', detail: expect.stringContaining(UNDRIVEN_SESSION) }])
    expect(stops[0]?.detail).toEqual(expect.stringContaining(`event ${start}`))
    expect(stops[0]?.detail).toEqual(expect.stringContaining(TREE))
    expect(bus.latest({ types: [CARD_ADMITTED] })?.data).toEqual({ lane: 'lane-a', decision: 'cheap', contour: 'cheap', depends: [], admission: `${UNDRIVEN_SESSION}:${start}` })
  })

  it('the readmission carries the latest of several admissions, not the first', () => {
    const bus = new BusFake()
    record(bus, CARD_ADMITTED, `${CARD_ADMITTED}:older`, { lane: 'lane-old', decision: 'cheap', contour: 'cheap', depends: [] })
    record(bus, CARD_ADMITTED, `${CARD_ADMITTED}:newer`, { lane: 'lane-new', decision: 'ladder', contour: 'ladder', depends: [7] })
    const start = record(bus, CARD_STARTED, `${CARD_STARTED}:own`, { session: 's-own', worktree: TREE })

    const again = undrivenStop(bus, endOf(start, 'undriven')).find(event => event.type === CARD_ADMITTED)

    expect(again?.payload).toEqual({ lane: 'lane-new', decision: 'ladder', contour: 'ladder', depends: [7], admission: `${UNDRIVEN_SESSION}:${start}` })
  })

  it('the stop and the readmission are written once for one start', () => {
    const bus = new BusFake()
    const start = started(bus)

    settle(bus, endOf(start, 'undriven'))
    settle(bus, endOf(start, 'undriven'))

    expect(bus.all([CARD_STOPPED])).toHaveLength(1)
    expect(bus.all([CARD_ADMITTED])).toHaveLength(2)
  })

  it.each(['pushed', 'released'] as const)('a %s end writes no stop and no readmission', (kind) => {
    const bus = new BusFake()
    const start = started(bus)

    expect(undrivenStop(bus, endOf(start, kind))).toEqual([])
  })

  it('a card with no admission of its own is stopped but not queued again', () => {
    const bus = new BusFake()
    record(bus, CARD_ADMITTED, `${CARD_ADMITTED}:backfill`, { lane: 'lane-a', source: 'backfill' })
    const start = record(bus, CARD_STARTED, `${CARD_STARTED}:own`, { session: 's-own', worktree: TREE })

    expect(undrivenStop(bus, endOf(start, 'undriven')).map(event => event.type)).toEqual([CARD_STOPPED])
  })
})
