import type { BusCard, BusFacts, CardStage } from '../../src/commands/board/bus.js'
import type { PlanProgress } from '../../src/commands/board/goal.js'
import { describe, expect, it } from 'vitest'
import { flowLines, inLiveView, screenLines, standingLine, standingOf } from '../../src/commands/board/screens.js'
import { PLAIN_LORE } from '../../src/ui/lore.js'

const AT = '2026-12-07T05:20:00.000Z'
const RELEASE = 'factory-0.47'
const HOLD = 'D-325 keeps it for factory-0.48'
const PLANNED = [2655, 2664, 2665, 2674]
const HELD = new Map([[2664, HOLD], [2674, HOLD]])

function card(id: number, state: string, stage: CardStage = 'planned'): BusCard {
  return { id, state, stage, lane: null, line: `#${id} task-${id} [implement/construct/S/cheap/auto] · depends — · blocks —`, since: null, body: true, closed: false, closedAt: null }
}

const release: PlanProgress = {
  id: RELEASE,
  title: RELEASE,
  goal: 'ship it',
  delivered: 0,
  total: PLANNED.length,
  remainder: PLANNED.length,
  stages: { queued: PLANNED.length, in_progress: 0, review: 0, delivered: 0 },
  cards: PLANNED.map(id => ({ card: id, mark: 'queued' })),
  gate: { word: 'VEDETIRUN', status: 'open' },
  deliveredRecently: 0,
}

const facts: BusFacts = {
  at: AT,
  goal: { plans: [release], backlog: 0 },
  waits: [],
  pulse: null,
  slots: [],
  cards: [...PLANNED.map(id => card(id, 'queued')), card(2680, 'running', 'in work'), card(2681, 'stopped', 'stopped')],
  services: [],
  matrices: [],
  failure: null,
  reviewQueue: 0,
}

describe('a held card stays in the LIVE view', () => {
  it('every planned card the flow column counts is in LIVE, the held ones too', () => {
    const standing = standingOf(facts, HELD)
    expect(flowLines(facts.cards, PLAIN_LORE)[0]).toBe(`planned (4): ${PLANNED.map(id => `#${id}`).join(' · ')}`)
    expect(facts.cards.filter(each => each.stage === 'planned' && inLiveView(each, standing)).map(each => each.id)).toEqual(PLANNED)
    expect(facts.cards.filter(each => inLiveView(each, standing)).map(each => each.id)).toEqual([...PLANNED, 2680])
  })

  it('a held card carries its hold reason on its row, in the text board as on the page', () => {
    const standing = standingOf(facts, HELD)
    expect(standingLine(card(2664, 'queued'), facts, standing, PLAIN_LORE)).toBe(`release ${RELEASE} · held: ${HOLD}`)
    expect(standingLine(card(2655, 'queued'), facts, standing, PLAIN_LORE)).toBe(`release ${RELEASE} · no blocker recorded`)
    const lines = screenLines(facts, PLAIN_LORE, false, HELD)
    expect(lines).toContain(`  #2664 task-2664 [implement/construct/S/cheap/auto] · depends — · blocks — · planned · release ${RELEASE} · held: ${HOLD}`)
    expect(lines).toContain(`  #2674 task-2674 [implement/construct/S/cheap/auto] · depends — · blocks — · planned · release ${RELEASE} · held: ${HOLD}`)
  })

  it('a held running card stays in LIVE and names its hold', () => {
    const running = card(2680, 'running', 'in work')
    const standing = standingOf(facts, new Map([[running.id, HOLD]]))
    expect(inLiveView(running, standing)).toBe(true)
    expect(standingLine(running, facts, standing, PLAIN_LORE)).toBe(`held: ${HOLD}`)
    expect(standingLine(running, facts, standingOf(facts), PLAIN_LORE)).toBeNull()
  })
})
