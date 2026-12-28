import type { BusEventRow } from '../../../core/ports/bus-contract.js'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { INTAKE_ACTOR_PREFIX } from '../../../../src/card/grammar.js'
import { WEIGHTS_DRIFT_ACTOR } from '../../../ci/weights-law.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../../core/card/card-automaton.js'
import { CARD_ADMITTED } from '../../../core/events/events.js'
import { FILLER_ACTOR } from '../../../nodes/launch/filler-card.js'
import { launchReads, releaseScopeOf, scopeAround } from '../../../nodes/launch/release-scope.js'
import { LAUNCH_BUS } from '../../bus/merge-bench.js'
import { launchesInMemory } from './launches-in-memory.js'

const RELEASE = 'factory-scope'
const OTHER = 'factory-later'
const BLOCKER_OF_BLOCKER = 3100
const BLOCKER = 3101
const RELEASE_CARD = 3102
const BACKLOG = 3103
const LATER_CARD = 3105

const LIVES = new Map<number, { depends: number[] }>([
  [BLOCKER_OF_BLOCKER, { depends: [] }],
  [BLOCKER, { depends: [BLOCKER_OF_BLOCKER] }],
  [RELEASE_CARD, { depends: [BLOCKER] }],
  [BACKLOG, { depends: [] }],
  [LATER_CARD, { depends: [] }],
])

function planBus(plans: ReadonlyArray<{ id: string, state: string, cards: readonly number[] }>): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE plans (plan_id TEXT, title TEXT, goal TEXT, gate TEXT, state TEXT)')
  db.exec('CREATE TABLE card_releases (card_id INTEGER, release TEXT)')
  for (const plan of plans) {
    db.prepare('INSERT INTO plans VALUES (?, ?, ?, NULL, ?)').run(plan.id, plan.id, 'ship', plan.state)
    for (const card of plan.cards)
      db.prepare('INSERT INTO card_releases VALUES (?, ?)').run(card, plan.id)
  }
  return db
}

function admittedBy(actor: string, cardId: number): BusEventRow {
  const data = { source: 'filler', text: `card: #${cardId}\n` }
  return { id: cardId, ts: '2026-12-26T10:00:00.000Z', type: CARD_ADMITTED, actor, card_id: cardId, pr: null, head: null, dedupe_key: `admit-${cardId}`, payload: JSON.stringify(data), legacy: false, data }
}

function inScopeOf(db: DatabaseSync, admitted: readonly BusEventRow[] = [], merged: readonly number[] = []): number[] {
  const { launches } = launchesInMemory(admitted, { cardsOfOpenReleases: () => LAUNCH_BUS.launches(db).cardsOfOpenReleases(), mergedCards: () => [...merged] })
  const inScope = releaseScopeOf(launches, LIVES)
  return [...LIVES.keys()].filter(cardId => inScope({ cardId }))
}

describe('the release scope launch reads', () => {
  it('is the cards of the open plan and every card they depend on, through the chain', () => {
    const db = planBus([{ id: RELEASE, state: 'open', cards: [RELEASE_CARD] }, { id: OTHER, state: 'closed', cards: [LATER_CARD] }])
    expect(inScopeOf(db)).toEqual([BLOCKER_OF_BLOCKER, BLOCKER, RELEASE_CARD])
  })

  it('reads no card of a plan that is not open', () => {
    const db = planBus([{ id: OTHER, state: 'closed', cards: [LATER_CARD] }, { id: RELEASE, state: 'open', cards: [RELEASE_CARD] }])
    expect(inScopeOf(db)).not.toContain(LATER_CARD)
  })

  it('is every card when no plan is open', () => {
    const db = planBus([{ id: OTHER, state: 'closed', cards: [LATER_CARD] }])
    expect(inScopeOf(db)).toEqual([...LIVES.keys()])
  })

  it('the open pack is in scope beside the cards of the open plan', () => {
    const db = planBus([{ id: RELEASE, state: 'open', cards: [RELEASE_CARD] }])
    const packed = [admittedBy(FILLER_ACTOR, BACKLOG), admittedBy('worker:intake:window', LATER_CARD)]
    expect(inScopeOf(db, packed)).toEqual([BLOCKER_OF_BLOCKER, BLOCKER, RELEASE_CARD, BACKLOG])
    expect(inScopeOf(db, packed, [BACKLOG])).toEqual([BLOCKER_OF_BLOCKER, BLOCKER, RELEASE_CARD])
  })

  it('the open recompute card of the weights table is in scope beside the cards of the open plan', () => {
    const db = planBus([{ id: RELEASE, state: 'open', cards: [RELEASE_CARD] }])
    const planned = [BLOCKER_OF_BLOCKER, BLOCKER, RELEASE_CARD]
    const recompute = [admittedBy('worker:intake:window', LATER_CARD), admittedBy(WEIGHTS_DRIFT_ACTOR, BACKLOG)]
    expect(inScopeOf(db, recompute)).toEqual([...planned, BACKLOG])
    expect(inScopeOf(db, recompute, [BACKLOG])).toEqual(planned)
    expect(inScopeOf(db, [admittedBy(WEIGHTS_DRIFT_ACTOR, LATER_CARD), admittedBy(WEIGHTS_DRIFT_ACTOR, BACKLOG)])).toEqual([...planned, BACKLOG])
    expect(inScopeOf(db, [admittedBy(FILLER_ACTOR, LATER_CARD), admittedBy(WEIGHTS_DRIFT_ACTOR, BACKLOG)])).toEqual([...planned, BACKLOG, LATER_CARD])
  })

  it.each([CLOSED_CARD, DROPPED_CARD, MERGED_CARD])('a recompute card in the state %s leaves the scope', (state) => {
    const { launches } = launchesInMemory([admittedBy(WEIGHTS_DRIFT_ACTOR, BACKLOG)], { cardsOfOpenReleases: () => [RELEASE_CARD] })
    const ended = { ...launches, cards: () => ({ ...launches.cards(), cardsWithAState: () => new Map([[BACKLOG, state]]) }) }
    expect(releaseScopeOf(launches, LIVES)({ cardId: BACKLOG })).toBe(true)
    expect(releaseScopeOf(ended, LIVES)({ cardId: BACKLOG })).toBe(false)
  })

  it('the actor of the recompute card is an intake actor', () => {
    expect(WEIGHTS_DRIFT_ACTOR.startsWith(INTAKE_ACTOR_PREFIX)).toBe(true)
  })

  it('the open cards of the bus narrow nothing when no plan is open', () => {
    expect(inScopeOf(planBus([]), [admittedBy(FILLER_ACTOR, BACKLOG), admittedBy(WEIGHTS_DRIFT_ACTOR, LATER_CARD)])).toEqual([...LIVES.keys()])
  })

  it('keeps a started backlog card that holds a lane, and drops only the unstarted one', () => {
    const inScope = scopeAround([RELEASE_CARD], cardId => LIVES.get(cardId)?.depends ?? [])
    expect(launchReads(inScope, { cardId: BACKLOG, started: true })).toBe(true)
    expect(launchReads(inScope, { cardId: BACKLOG, started: false })).toBe(false)
    expect(launchReads(inScope, { cardId: RELEASE_CARD, started: false })).toBe(true)
  })
})
