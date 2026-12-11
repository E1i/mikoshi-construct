import type { RouteEvent } from '../../supervisor/route-table.js'
import type { RecordedEvent, RecordedWait } from './owner-waits-replay.js'
import { describe, expect, it } from 'vitest'
import { QUEUED_CARD } from '../../core/card-automaton.js'
import { BOARD_ALARM } from '../../core/events.js'
import { DEAD_END } from '../../supervisor/dead-ends.js'
import { routedAwayFromTheOwner, routeEventOf } from '../../supervisor/route-table.js'
import { recordedWaits, replayOwnerWaits, todaysRoute } from './owner-waits-replay.js'

const JUDGED = /card #\d+ is (?<state>[a-z_]+)(?: \((?<condition>[a-z._]+)\))?, last event (?<type>[a-z.]+) #\d+/
const DROPPED_DEPENDENCY = /card #\d+ depends on #\d+, which is dropped/

interface RoutedPair {
  state: string
  event: RouteEvent
}

function pairOf(wait: RecordedWait): RoutedPair | null {
  const text = String(wait.event.payload.text ?? '')
  if (DROPPED_DEPENDENCY.test(text))
    return { state: QUEUED_CARD, event: 'dependency-dropped' }
  const judged = JUDGED.exec(text)?.groups
  if (judged === undefined)
    return null
  const end = { state: judged.state!, condition: judged.condition ?? null, lastEvent: { type: judged.type! } }
  return { state: end.state, event: routeEventOf(end) }
}

function routedAlarm(wait: RecordedWait, node: string): RecordedEvent {
  return { ...wait.event, type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${DEAD_END}:${wait.wait}`, payload: { reason: DEAD_END, detail: `routed to ${node}` } }
}

function throughTheRouteTable(wait: RecordedWait): readonly RecordedEvent[] {
  if (wait.class !== 'dead-end-route')
    return [wait.event]
  const pair = pairOf(wait)
  const node = pair === null ? null : routedAwayFromTheOwner(pair.state, pair.event)
  return node === null ? [wait.event] : [routedAlarm(wait, node)]
}

describe('the owner waits since 2026-12-05 17:00Z, replayed through the route table', () => {
  const waits = recordedWaits()
  const deadEnds = waits.filter(wait => wait.class === 'dead-end-route')

  it('reads a route pair off every recorded dead-end route wait', () => {
    expect(deadEnds).toHaveLength(14)
    expect(deadEnds.filter(wait => pairOf(wait) === null).map(wait => wait.wait)).toEqual([])
  })

  it('routes every one of them to a node other than the owner', () => {
    expect(deadEnds.filter(wait => routedAwayFromTheOwner(pairOf(wait)!.state, pairOf(wait)!.event) === null).map(wait => wait.wait)).toEqual([])
  })

  it('opens no dead-end route wait: 14 → 0, and every other class as recorded', () => {
    const before = replayOwnerWaits(waits, todaysRoute)
    const after = replayOwnerWaits(waits, throughTheRouteTable)

    expect(before.classes['dead-end-route']).toEqual({ recorded: 14, open: 14 })
    expect(after.classes['dead-end-route']).toEqual({ recorded: 14, open: 0 })
    expect(after.total).toEqual({ recorded: 120, open: 106 })
    expect(after.mechanical).toEqual({ recorded: 101, open: 87 })
    expect(after.stillOpen.filter(id => deadEnds.some(wait => wait.wait === id))).toEqual([])
  })
})
