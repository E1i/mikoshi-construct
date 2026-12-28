import type { HoldBus, LiftableHold } from '../../core/card/card-hold.js'
import type { CardBusTask } from '../../core/card/card-reads.js'
import { describe, expect, it } from 'vitest'
import { cardHoldOn, heldLiftOf, holdEndOf, liftableHoldsOn, liftHoldsOn, withdrawQueuedTasksOfHeldCardOn } from '../../core/card/card-hold.js'
import { CARD_HELD, MERGE_DONE, TASK_ENQUEUED, TASK_REQUEUED, TASK_WITHDRAWN } from '../../core/events/events.js'
import { QUEUE_ACTOR, QUEUED, WITHDRAWN } from '../../core/events/stored-event.js'
import { BusFake } from '../bus/bus-fake.js'

const HELD_AT = '2026-12-06T08:00:00.000Z'
const END = '2026-12-06T22:00:00+07:00'
const END_UTC = '2026-12-06T15:00:00.000Z'
const BEFORE_THE_END = new Date('2026-12-06T14:59:59.000Z')
const AFTER_THE_END = new Date('2026-12-07T05:17:00.000Z')
const CARD = 2664
const BLOCKER = 2665
const LAUNCH_TASK = `launch:${CARD}`
const TASK_STATES: Readonly<Record<string, string>> = { [TASK_ENQUEUED]: QUEUED, [TASK_REQUEUED]: QUEUED, [TASK_WITHDRAWN]: WITHDRAWN }

function tasksOn(fake: BusFake): CardBusTask[] {
  const latest = new Map<string, CardBusTask>()
  for (const row of fake.events({ types: Object.keys(TASK_STATES) })) {
    const key = String(row.data?.task_key)
    latest.set(key, { task_key: key, queue: String(row.data?.queue), card_id: row.card_id!, pr: row.pr, head: row.head, state: TASK_STATES[row.type]!, lease_gen: 0, lease_until: null, failures: 0, event_id: row.id })
  }
  return [...latest.values()]
}

function holdBusOf(fake: BusFake): HoldBus {
  return {
    events: query => fake.events(query),
    closedWaitsOfCard: () => [],
    pathsOutsideTheBody: () => [],
    tasksOfCard: (cardId, filter) => tasksOn(fake).filter(task => task.card_id === cardId && (filter.queue === undefined || task.queue === filter.queue) && (filter.state === undefined || task.state === filter.state) && (filter.after === undefined || task.event_id > filter.after)),
    tasksOfQueue: queue => tasksOn(fake).filter(task => task.queue === queue),
    append: event => fake.append(event),
    appendTask: event => fake.append(event),
    generationOfKey: () => undefined,
  } as HoldBus
}

function bus(): { fake: BusFake, holds: HoldBus } {
  const fake = new BusFake()
  fake.append({ ts: HELD_AT, type: TASK_ENQUEUED, actor: QUEUE_ACTOR, cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${LAUNCH_TASK}`, payload: { task_key: LAUNCH_TASK, queue: 'launch' }, legacy: false })
  return { fake, holds: holdBusOf(fake) }
}

let request = 0

function held(holds: HoldBus, reason: string, until: string | null, untilMerged: number | null = null): void {
  request += 1
  holds.append({ ts: HELD_AT, type: CARD_HELD, actor: QUEUE_ACTOR, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_HELD}:request-${request}`, payload: { request, reason, ...heldLiftOf(untilMerged, holdEndOf(until)) }, legacy: false })
  withdrawQueuedTasksOfHeldCardOn(holds, HELD_AT, CARD, request)
}

function mergedLiftOf(fake: BusFake): (hold: LiftableHold) => string | null {
  return hold => hold.lift?.card !== undefined && fake.events({ types: [MERGE_DONE], card: hold.lift.card }).length > 0 ? `lifted: card #${hold.lift.card} merged` : null
}

function tickAt(fake: BusFake, holds: HoldBus, now: Date): string[] {
  return liftHoldsOn(holds, now.toISOString(), now, mergedLiftOf(fake), run => run())
}

function launchState(fake: BusFake): string | undefined {
  return tasksOn(fake).find(task => task.task_key === LAUNCH_TASK)?.state
}

function releases(fake: BusFake): number {
  return fake.events({ types: ['card.released'] }).length
}

describe('a hold with an end time releases itself at that time', () => {
  it('stays held before its end, and the lift tick after it releases the hold and queues the card again with no window request', () => {
    const { fake, holds } = bus()
    held(holds, 'the owner holds it for the night', END)
    expect(launchState(fake)).toBe(WITHDRAWN)
    expect(liftableHoldsOn(holds, BEFORE_THE_END)).toEqual([])

    expect(tickAt(fake, holds, BEFORE_THE_END)).toEqual([])
    expect(cardHoldOn(holds, CARD)).not.toBeNull()
    expect(launchState(fake)).toBe(WITHDRAWN)

    expect(liftableHoldsOn(holds, AFTER_THE_END)).toEqual([expect.objectContaining({ card: CARD, ended: END_UTC })])
    expect(tickAt(fake, holds, AFTER_THE_END)).toEqual([expect.stringMatching(new RegExp(`^hold \\d+ #${CARD} lifted: its end time ${END_UTC} has passed; queued again: ${LAUNCH_TASK}$`))])
    expect(cardHoldOn(holds, CARD)).toBeNull()
    expect(launchState(fake)).toBe(QUEUED)
    expect(releases(fake)).toBe(1)

    expect(tickAt(fake, holds, AFTER_THE_END)).toEqual([])
    expect(releases(fake)).toBe(1)
  })

  it('a hold with both an end time and a card to wait for lifts on whichever comes first', () => {
    const { fake, holds } = bus()
    held(holds, 'the owner waits for the cut or the morning', END, BLOCKER)
    expect(tickAt(fake, holds, BEFORE_THE_END)).toEqual([])
    fake.append({ ts: HELD_AT, type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: BLOCKER, pr: null, head: null, dedupeKey: `fixture:${MERGE_DONE}:${BLOCKER}`, payload: {}, legacy: false })
    expect(tickAt(fake, holds, BEFORE_THE_END)).toEqual([expect.stringMatching(new RegExp(`^hold \\d+ #${CARD} lifted: card #${BLOCKER} merged`))])
    expect(cardHoldOn(holds, CARD)).toBeNull()
  })

  it('a hold placed again after the end with no end time stays with the owner', () => {
    const { fake, holds } = bus()
    held(holds, 'the owner holds it for the night', END)
    tickAt(fake, holds, AFTER_THE_END)
    held(holds, 'the owner holds it again', null)
    expect(tickAt(fake, holds, AFTER_THE_END)).toEqual([])
    expect(cardHoldOn(holds, CARD)).not.toBeNull()
  })

  it('a takeover that carries an end time is not lifted by it', () => {
    const { fake, holds } = bus()
    fake.append({ ts: HELD_AT, type: CARD_HELD, actor: 'owner', cardId: CARD, pr: null, head: null, dedupeKey: `fixture:${CARD_HELD}:takeover`, payload: { reason: 'the window takes it over', takeover: 'window', lift: { until: END_UTC } }, legacy: false })
    expect(liftableHoldsOn(holds, AFTER_THE_END)).toEqual([])
    expect(tickAt(fake, holds, AFTER_THE_END)).toEqual([])
  })
})
