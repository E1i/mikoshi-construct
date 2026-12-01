import type { Priority } from '../../../../src/card/parking.js'
import { describe, expect, it } from 'vitest'
import { PRIORITIES } from '../../../../src/card/parking.js'
import { StartPick } from '../../../nodes/launch/start-pick.js'

interface Waiting {
  cardId: number
  priority: Priority | null
  lane: string | null
  laneHeld: boolean
}

const PICK = new StartPick(PRIORITIES[0])
const P0_CARD = 2564

const QUEUE: readonly Waiting[] = [
  { cardId: 2401, priority: 'p1', lane: 'lane-a', laneHeld: false },
  { cardId: 2402, priority: 'p2', lane: 'lane-b', laneHeld: false },
  { cardId: 2403, priority: null, lane: null, laneHeld: false },
  { cardId: P0_CARD, priority: 'p0', lane: 'lane-a', laneHeld: true },
]

function picked(waiting: readonly Waiting[], freeSlots: number): number[] {
  return PICK.firstToStart(waiting).filter(each => PICK.startsFirst(each.priority) || !each.laneHeld).slice(0, freeSlots).map(each => each.cardId)
}

describe('the launch queue takes a p0 card before any other', () => {
  it('a queued p0 starts on the first free slot', () => {
    expect(picked(QUEUE, 0)).toEqual([])
    expect(picked(QUEUE, 1)).toEqual([P0_CARD])
    expect(picked(QUEUE, 2)).toEqual([P0_CARD, 2401])

    const olderTasksFirst = QUEUE.map(each => each.cardId)
    const priorityOf = (cardId: number): Priority | null => QUEUE.find(each => each.cardId === cardId)?.priority ?? null
    expect(PICK.firstLeases(olderTasksFirst, priorityOf)).toEqual([P0_CARD])
  })

  it('keeps the given order among the cards that are not p0', () => {
    expect(PICK.firstToStart(QUEUE).map(each => each.cardId)).toEqual([P0_CARD, 2401, 2402, 2403])
  })

  it('a lane hold keeps a non-p0 card back and never a p0', () => {
    expect(picked(QUEUE.map(each => ({ ...each, laneHeld: true })), QUEUE.length)).toEqual([P0_CARD])
  })

  it('names only the top priority as the one that starts first', () => {
    expect([...PRIORITIES, null].map(priority => PICK.startsFirst(priority))).toEqual([true, false, false, false])
  })
})
