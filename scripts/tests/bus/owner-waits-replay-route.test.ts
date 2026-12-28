import type { CardDecision, JudgedEnd, RouteNode } from '../../supervisor/route-table.js'
import type { RecordedEvent, RecordedWait } from './owner-waits-replay.js'
import { describe, expect, it } from 'vitest'
import { QUEUED_CARD } from '../../core/card/card-automaton.js'
import { BOARD_ALARM } from '../../core/events/events.js'
import { DEAD_END, deadEndMoveOf, routedAwayFromTheOwner } from '../../supervisor/route-table.js'
import { recordedWaits, replayOwnerWaits, todaysRoute } from './owner-waits-replay.js'

const JUDGED = /card #\d+ is (?<state>[a-z_]+)(?: \((?<condition>[a-z._]+)\))?, last event (?<type>[a-z.]+) #\d+/
const DROPPED_DEPENDENCY = /card #\d+ depends on #\d+, which is dropped/

const DECISIONS: readonly CardDecision[] = ['auto', 'owner']

type RecordedEnd = { judged: JudgedEnd } | { droppedDependency: true }

function endOf(wait: RecordedWait): RecordedEnd | null {
  const text = String(wait.event.payload.text ?? '')
  if (DROPPED_DEPENDENCY.test(text))
    return { droppedDependency: true }
  const judged = JUDGED.exec(text)?.groups
  if (judged === undefined)
    return null
  return { judged: { state: judged.state!, condition: judged.condition ?? null, lastEvent: { type: judged.type! } } }
}

function routedNodeOf(end: RecordedEnd, decision: CardDecision): RouteNode | null {
  if ('droppedDependency' in end)
    return routedAwayFromTheOwner(QUEUED_CARD, 'dependency-dropped', decision)
  const move = deadEndMoveOf(end.judged, decision)
  return move.asksTheOwner ? null : move.routed
}

function routedAlarm(wait: RecordedWait, node: string): RecordedEvent {
  return { ...wait.event, type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${DEAD_END}:${wait.wait}`, payload: { reason: DEAD_END, detail: `routed to ${node}` } }
}

function throughTheRouteTable(decision: CardDecision) {
  return (wait: RecordedWait): readonly RecordedEvent[] => {
    if (wait.class !== 'dead-end-route')
      return [wait.event]
    const end = endOf(wait)
    const node = end === null ? null : routedNodeOf(end, decision)
    return node === null ? [wait.event] : [routedAlarm(wait, node)]
  }
}

describe('the owner waits since 2026-12-05 17:00Z, replayed through the route table', () => {
  const waits = recordedWaits()
  const deadEnds = waits.filter(wait => wait.class === 'dead-end-route')

  it('reads a route pair off every recorded dead-end route wait', () => {
    expect(deadEnds).toHaveLength(14)
    expect(deadEnds.filter(wait => endOf(wait) === null).map(wait => wait.wait)).toEqual([])
  })

  it.each(DECISIONS)('routes every one of them to a node other than the owner for an %s card', (decision) => {
    expect(deadEnds.filter(wait => routedNodeOf(endOf(wait)!, decision) === null).map(wait => wait.wait)).toEqual([])
  })

  it.each(DECISIONS)('opens no dead-end route wait for an %s card: 14 → 0, and every other class as recorded', (decision) => {
    const before = replayOwnerWaits(waits, todaysRoute)
    const after = replayOwnerWaits(waits, throughTheRouteTable(decision))

    expect(before.classes['dead-end-route']).toEqual({ recorded: 14, open: 14 })
    expect(after.classes['dead-end-route']).toEqual({ recorded: 14, open: 0 })
    expect(after.total).toEqual({ recorded: 120, open: 106 })
    expect(after.mechanical).toEqual({ recorded: 101, open: 87 })
    expect(after.stillOpen.filter(id => deadEnds.some(wait => wait.wait === id))).toEqual([])
  })
})
