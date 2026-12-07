import type { CardStage, CardStanding, LiveViewCard } from '../../src/commands/board/live-view.js'
import { describe, expect, it } from 'vitest'
import { flowColumn, heldLine, inLiveView } from '../../src/commands/board/live-view.js'
import { PLAIN_LORE } from '../../src/ui/lore.js'

const RELEASE = 'factory-0.47'
const HOLD = 'D-325 keeps it for factory-0.48'
const PLANNED = [2655, 2664, 2665, 2674]
const RUNNING = 2680
const STOPPED = 2681

function card(id: number, state: string, stage: CardStage = 'planned'): LiveViewCard {
  return { id, state, stage, body: true, closed: false }
}

const cards: LiveViewCard[] = [...PLANNED.map(id => card(id, 'queued')), card(RUNNING, 'running', 'in work'), card(STOPPED, 'stopped', 'stopped')]

function standing(held: ReadonlyMap<number, string>): CardStanding {
  return { releases: new Map(PLANNED.map(id => [id, RELEASE] as const)), held }
}

const PLANNED_COLUMN = 0

describe('a held card stays in the LIVE view', () => {
  it('every planned card the flow column counts is in LIVE, the held ones too', () => {
    const view = standing(new Map([[2664, HOLD], [2674, HOLD]]))
    const counted = flowColumn(cards, PLANNED_COLUMN).map(each => each.id)
    expect(counted).toEqual(PLANNED)
    expect(cards.filter(each => each.stage === 'planned' && inLiveView(each, view)).map(each => each.id)).toEqual(counted)
    expect(cards.filter(each => inLiveView(each, view)).map(each => each.id)).toEqual([...PLANNED, RUNNING])
  })

  it('a held card carries its hold reason, and a card with no hold carries none', () => {
    const view = standing(new Map([[2664, HOLD], [2674, HOLD]]))
    expect(heldLine(card(2664, 'queued'), view, PLAIN_LORE)).toBe(`held: ${HOLD}`)
    expect(heldLine(card(2674, 'queued'), view, PLAIN_LORE)).toBe(`held: ${HOLD}`)
    expect(heldLine(card(2655, 'queued'), view, PLAIN_LORE)).toBeNull()
  })

  it('a held running card stays in LIVE and names its hold', () => {
    const running = card(RUNNING, 'running', 'in work')
    const view = standing(new Map([[RUNNING, HOLD]]))
    expect(inLiveView(running, view)).toBe(true)
    expect(heldLine(running, view, PLAIN_LORE)).toBe(`held: ${HOLD}`)
  })
})
