import type { RouteEvent, RouteState, RouteTable } from '../../supervisor/route-table.js'
import { describe, expect, it } from 'vitest'
import { CLOSED_CARD, DROPPED_CARD, IN_REVIEW_CARD, QUEUED_CARD, READY_CARD, RUNNING_CARD, STOPPED_CARD } from '../../core/card/card-automaton.js'
import { BOARD_ALARM, CARD_ADMITTED, PR_OBSERVED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_RECORDED, TASK_COMPLETED, TASK_FAILED } from '../../core/events/events.js'
import { deadEndMoveOf, missingRoutes, OWNER_NODE, ROUTE_EVENTS, ROUTE_NODES, ROUTE_STATES, ROUTE_TABLE, routedAwayFromTheOwner, routeEventOf, routeOf } from '../../supervisor/route-table.js'

function withoutThePair(state: RouteState, event: RouteEvent): RouteTable {
  const copy = structuredClone(ROUTE_TABLE)
  delete (copy[state] as Partial<Record<RouteEvent, unknown>>)[event]
  return copy
}

const NAMED_PAIRS: readonly { state: RouteState, event: RouteEvent, auto: string, owner: string, why: string }[] = [
  { state: IN_REVIEW_CARD, event: 'witness-green', auto: 'review', owner: 'review', why: 'green witness → review' },
  { state: IN_REVIEW_CARD, event: 'ci-red', auto: 'answer', owner: 'answer', why: 'red CI → answer' },
  { state: IN_REVIEW_CARD, event: 'pr-dirty', auto: 'update', owner: 'update', why: 'dirty PR → update' },
  { state: STOPPED_CARD, event: 'usage-limit', auto: 'launch', owner: 'launch', why: 'stopped on the account usage limit → pause and relaunch' },
  { state: STOPPED_CARD, event: 'question-answered', auto: 'answer', owner: 'answer', why: 'answered question → resume' },
  { state: QUEUED_CARD, event: 'no-head-of-line', auto: 'launch', owner: 'launch', why: 'launch queue without a head of line → launch' },
  { state: IN_REVIEW_CARD, event: 'fast-lane-witness-green', auto: 'merge', owner: 'owner', why: 'a cheap card in_review whose witness completed on a green head → the merge node, or an owner merge wait for an owner card' },
  { state: READY_CARD, event: 'review-pass', auto: 'merge', owner: 'owner', why: 'review pass → merge, or the owner merges an owner card' },
]

describe('the route table is total over card state × event', () => {
  it('names a next node for every pair of a state in work and an event', () => {
    expect(missingRoutes(ROUTE_TABLE)).toEqual([])
    for (const state of ROUTE_STATES) {
      for (const event of ROUTE_EVENTS)
        expect(ROUTE_NODES, `${state} × ${event}`).toContain(routeOf(state, event))
    }
  })

  it('covers no end state of the card automaton', () => {
    expect(ROUTE_STATES).not.toContain(CLOSED_CARD)
    expect(ROUTE_STATES).not.toContain(DROPPED_CARD)
  })

  it('turns red on any pair removed from the table', () => {
    for (const state of ROUTE_STATES) {
      for (const event of ROUTE_EVENTS)
        expect(missingRoutes(withoutThePair(state, event))).toEqual([`${state} × ${event}`])
    }
  })

  it('turns red on a pair whose next node is not a node', () => {
    const copy = structuredClone(ROUTE_TABLE)
    copy[RUNNING_CARD]['session-ended'] = { node: 'nobody' as never }
    expect(missingRoutes(copy)).toEqual([`${RUNNING_CARD} × session-ended`])
  })

  it.each(NAMED_PAIRS)('routes $why', ({ state, event, auto, owner }) => {
    expect(routeOf(state, event, 'auto')).toBe(auto)
    expect(routeOf(state, event, 'owner')).toBe(owner)
  })

  it('names no route for a state outside the table', () => {
    expect(routeOf(CLOSED_CARD, 'admitted')).toBeNull()
    expect(routedAwayFromTheOwner(CLOSED_CARD, 'admitted')).toBeNull()
  })
})

describe('a judged dead end reads its route event from its condition, else its last event', () => {
  it.each([
    [STOPPED_CARD, QUESTION_AGENT, PR_OBSERVED, 'agent-question'],
    [STOPPED_CARD, QUESTION_OWNER, PR_OBSERVED, 'owner-question'],
    [STOPPED_CARD, 'fault', BOARD_ALARM, 'fault'],
    [IN_REVIEW_CARD, null, TASK_COMPLETED, 'witness-green'],
    [RUNNING_CARD, null, TASK_COMPLETED, 'session-ended'],
    [IN_REVIEW_CARD, null, PR_OBSERVED, 'pr-observed'],
    [IN_REVIEW_CARD, null, TASK_FAILED, 'task-failed'],
    [QUEUED_CARD, null, CARD_ADMITTED, 'admitted'],
    [STOPPED_CARD, 'something.else', 'card.unknown', 'session-ended'],
  ] as const)('%s (%s) after %s is %s', (state, condition, type, event) => {
    expect(routeEventOf({ state, condition, lastEvent: { type } })).toBe(event)
  })

  it.each([
    ['pass', 'review-pass'],
    ['changes', 'review-changes'],
    [null, 'review-changes'],
  ] as const)('a last review whose verdict is %s is %s', (verdict, event) => {
    expect(routeEventOf({ state: READY_CARD, condition: null, lastEvent: { type: REVIEW_RECORDED, verdict } })).toBe(event)
  })

  it('sends only an owner question and a deferred card to the owner', () => {
    expect(routedAwayFromTheOwner(STOPPED_CARD, 'owner-question')).toBeNull()
    expect(routedAwayFromTheOwner(STOPPED_CARD, 'agent-question')).toBe('answer')
    expect(routedAwayFromTheOwner(IN_REVIEW_CARD, 'fast-lane-witness-green', 'owner')).toBeNull()
    expect(routedAwayFromTheOwner(IN_REVIEW_CARD, 'fast-lane-witness-green', 'auto')).toBe('merge')
    const toTheOwner = ROUTE_STATES.flatMap(state => ROUTE_EVENTS.filter(event => routeOf(state, event, 'auto') === OWNER_NODE).map(event => `${state} × ${event}`))
    expect(toTheOwner.every(pair => pair.endsWith('owner-question') || pair.startsWith('deferred'))).toBe(true)
  })
})

describe('the move of a judged dead end, the one the dead-end judge takes', () => {
  const lastReview = (verdict: string) => ({ state: READY_CARD, condition: null, lastEvent: { type: REVIEW_RECORDED, verdict } })

  it('asks the owner for an owner card whose last review passed, and sends an auto card to merge', () => {
    expect(deadEndMoveOf(lastReview('pass'), 'owner')).toEqual({ routed: null, asksTheOwner: true })
    expect(deadEndMoveOf(lastReview('pass'), 'auto')).toEqual({ routed: 'merge', asksTheOwner: false })
  })

  it('sends a card whose last review asked for changes to the answer node, owner or auto, and asks the owner nothing', () => {
    expect(deadEndMoveOf(lastReview('changes'), 'owner')).toEqual({ routed: 'answer', asksTheOwner: false })
    expect(deadEndMoveOf(lastReview('changes'), 'auto')).toEqual({ routed: 'answer', asksTheOwner: false })
  })

  it('asks the owner on an owner question', () => {
    expect(deadEndMoveOf({ state: STOPPED_CARD, condition: QUESTION_OWNER, lastEvent: { type: PR_OBSERVED } }, 'auto')).toEqual({ routed: null, asksTheOwner: true })
  })
})
