import type { HoldReads } from '../../core/card/card-hold.js'
import { describe, expect, it } from 'vitest'
import { heldLiftOf, holdEndOf, holdRefusalOf, liftableHoldsOn } from '../../core/card/card-hold.js'
import { CARD_HELD, CARD_RELEASED } from '../../core/events/events.js'
import { QUEUE_ACTOR } from '../../core/events/stored-event.js'
import { BusFake } from '../bus/bus-fake.js'

const TS = '2026-12-06T08:00:00.000Z'
const END = '2026-12-06T22:00+07:00'
const END_UTC = '2026-12-06T15:00:00.000Z'
const CARD = 2664
const BLOCKER = 2665

function asked(reason: string | null, until?: unknown, untilMerged: number | null = null, type: string = CARD_HELD): string | null {
  return holdRefusalOf({ type, cardId: CARD, reason, untilMerged, until })
}

function heldOn(fake: BusFake, until: unknown, untilMerged: number | null = null): Record<string, unknown> {
  const payload = { request: 1, reason: 'the owner holds it', ...heldLiftOf(untilMerged, holdEndOf(until)) }
  fake.append({ ts: TS, type: CARD_HELD, actor: QUEUE_ACTOR, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_HELD}:request-1`, payload, legacy: false })
  return payload
}

function readsOf(fake: BusFake): HoldReads {
  return { events: query => fake.events(query) } as HoldReads
}

describe('a window hold with an end time reaches the bus with its end as data', () => {
  it('hold --until writes a card.held whose end time, in UTC, is a lift the sweep reports once it has passed', () => {
    const fake = new BusFake()
    expect(asked('the owner holds it for the night', END)).toBeNull()
    expect(heldOn(fake, END)).toMatchObject({ lift: { until: END_UTC } })
    expect(liftableHoldsOn(readsOf(fake), new Date(TS))).toEqual([])
    expect(liftableHoldsOn(readsOf(fake), new Date(END_UTC))).toEqual([expect.objectContaining({ card: CARD, ended: END_UTC })])
  })

  it('a hold with --until and --until-merged carries both in one lift', () => {
    expect(heldOn(new BusFake(), END, BLOCKER)).toMatchObject({ lift: { on: ['card-merged'], card: BLOCKER, until: END_UTC } })
  })

  it.each([
    'until 2026-12-06 22:00',
    'held until 2026-12-06T22:00',
    'Until 2026-12-07',
    'do not resume until 22:00 tonight',
  ])('a hold whose reason names an end time without --until is refused with the flag to hold again with: %j', (reason) => {
    expect(asked(reason)).toEqual(expect.stringContaining('hold again with --until '))
  })

  it('a hold whose reason names an end time beside --until is placed', () => {
    expect(asked('until 2026-12-06 22:00 local', END)).toBeNull()
  })

  it('a hold whose reason names a merge without --until-merged is still refused with that flag', () => {
    expect(asked(`until #${BLOCKER} merges`)).toEqual(expect.stringContaining(`hold again with --until-merged #${BLOCKER}`))
  })

  it('a release whose reason names an end time is not refused: the refusal belongs to card.held alone', () => {
    expect(asked('until 2026-12-06 22:00 passed', undefined, null, CARD_RELEASED)).toBeNull()
  })

  it.each(['2026-12-06 22:00', '2026-12-06T22:00', 'tomorrow', '2026-13-40T22:00Z', '2026-02-30T22:00Z', '2026-12-06T24:00Z'])('--until that is not an ISO time with its zone is no end time, and a hold carrying it is refused: %j', (until) => {
    expect(holdEndOf(until)).toBeNull()
    expect(asked('the owner holds it', until)).toEqual(expect.stringContaining('hold again with --until '))
  })

  it('a hold with no end time has nothing to lift at any time', () => {
    const fake = new BusFake()
    heldOn(fake, undefined)
    expect(liftableHoldsOn(readsOf(fake), new Date('2030-01-01T00:00:00.000Z'))).toEqual([])
  })
})
