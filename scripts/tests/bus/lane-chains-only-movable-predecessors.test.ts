import type { ChainCard } from '../../nodes/launch/lane-chain.js'
import { describe, expect, it } from 'vitest'
import { mayPrecede, releaseAfter } from '../../nodes/launch/lane-chain.js'

const LANE = 'lane-1'
const HELD = 1791
const UNPLANNED = 2326
const MOVABLE = 2695
const LATE = 2512
const SHARED_TOUCH = 'scripts/shared.ts'

interface Card extends ChainCard {
  touches: readonly string[]
}

function card(cardId: number, shape: Partial<Card> = {}): Card {
  return { cardId, depends: [], lane: LANE, planned: true, touches: [SHARED_TOUCH], ...shape }
}

function chainedTo(late: Card): (other: Card) => boolean {
  return other => late.depends.includes(other.cardId) || other.touches.some(touch => late.touches.includes(touch))
}

function afterList(late: Card, after: readonly number[], ahead: readonly Card[]): readonly number[] {
  const live = [...ahead, late]
  const precedes = (first: Card, then: Card): boolean => then.started !== true && live.indexOf(first) < live.indexOf(then)
  return releaseAfter(late, after, live, chainedTo(late), precedes) ?? after
}

describe('a held or unplanned card is never in the after list of a chained card', () => {
  it('a planned card overlapping a held planned card is not chained behind it', () => {
    expect(afterList(card(LATE), [], [card(HELD, { held: true })])).toEqual([])
  })

  it('a planned card depending on a card outside the plan does not wait behind it in its lane', () => {
    expect(afterList(card(LATE, { depends: [UNPLANNED] }), [UNPLANNED], [card(UNPLANNED, { planned: false, touches: ['scripts/other.ts'] })])).toEqual([])
  })

  it('a card already chained behind a card that is then held leaves that chain on the next lay', () => {
    expect(afterList(card(LATE), [HELD], [card(HELD, { held: true })])).toEqual([])
  })

  it('the incident lane: held, unplanned and movable cards ahead leave only the movable one in the after list', () => {
    const ahead = [card(HELD, { held: true }), card(UNPLANNED, { planned: false, touches: ['scripts/other.ts'] }), card(MOVABLE, { touches: ['scripts/third.ts'] })]
    const late = card(LATE, { depends: [UNPLANNED, MOVABLE], touches: [SHARED_TOUCH, 'scripts/third.ts'] })
    expect(afterList(late, [HELD, UNPLANNED, MOVABLE], ahead)).toEqual([MOVABLE])
  })

  it('a planned card still chains behind a planned card that can move', () => {
    expect(afterList(card(LATE), [], [card(MOVABLE)])).toEqual([MOVABLE])
  })

  it('a released card chains its followers again', () => {
    expect(afterList(card(LATE), [], [card(HELD, { held: false })])).toEqual([HELD])
  })

  it('a started card outside the plan still precedes, because it is moving', () => {
    expect(mayPrecede(card(UNPLANNED, { planned: false, started: true }), card(LATE))).toBe(true)
  })
})
