import type { PlanRepository } from '../../core/repositories/plan-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PLAN_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { plans } from '../../core/plan/plan-readings.js'
import { planRepositoryOf } from '../../core/repositories/plan-repository.js'
import { busOnFakeStore, sessionBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT } from '../bus/merge-bench.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { storedByKey } = sessionBusOnFakeStore(DatabaseSync, Rejection, {})
const PLAN = 'factory-0.53.0'
const ITEM = 'repositories'
const CARD = 3170
const OTHER = 3171
const EVENTS_THE_PLAN_POINTS_AT = [1, 2, 3, 4]
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

function append(db: DatabaseSync, dedupeKey: string): number {
  appendEvent(db, { ts: '2026-12-25T10:00:00.000Z', type: PLAN_OPENED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey, payload: { id: PLAN }, legacy: false })
  return storedByKey(db, dedupeKey).id
}

function planned(): { db: DatabaseSync, plan: PlanRepository } {
  const db = openBus(':memory:')
  opened.push(db)
  expect(EVENTS_THE_PLAN_POINTS_AT.map(id => append(db, `seeded:${id}`))).toEqual(EVENTS_THE_PLAN_POINTS_AT)
  return { db, plan: planRepositoryOf(db, BUS_CONTRACT) }
}

function openedPlan(): { db: DatabaseSync, plan: PlanRepository } {
  const bench = planned()
  bench.plan.open({ id: PLAN, title: 'Factory 0.53', goal: 'a repository, not a connection', planFile: '/plans/0.53.md', gate: null }, 1)
  return bench
}

function rowOf(db: DatabaseSync, table: string): Record<string, unknown>[] {
  return db.prepare(`SELECT * FROM ${table}`).all().map(row => ({ ...row }))
}

describe('the tables of the plan are reached only through the repository', () => {
  it('the plan repository adds a card to an open plan without handing out the connection', () => {
    const { db, plan } = openedPlan()
    expect(plan.isOpen(PLAN)).toBe(true)
    expect(plan.releaseOf(CARD)).toBeNull()

    plan.putIntoRelease(CARD, PLAN, 2)

    expect(plan.releaseOf(CARD)).toBe(PLAN)
    expect(rowOf(db, 'card_releases')).toEqual([{ card_id: CARD, release: PLAN, event_id: 2 }])
    expect(Object.values(plan).filter(value => typeof value !== 'function')).toEqual([])
  })

  it('a card moves to the release of the later event and is taken out alone', () => {
    const { db, plan } = openedPlan()
    plan.putIntoRelease(CARD, PLAN, 2)
    plan.putIntoRelease(OTHER, PLAN, 3)
    plan.putIntoRelease(CARD, 'factory-0.54.0', 4)
    expect(rowOf(db, 'card_releases')).toEqual([{ card_id: CARD, release: 'factory-0.54.0', event_id: 4 }, { card_id: OTHER, release: PLAN, event_id: 3 }])

    plan.takeOutOfRelease(CARD)

    expect(plan.releaseOf(CARD)).toBeNull()
    expect(plan.releaseOf(OTHER)).toBe(PLAN)
  })

  it('a plan is unknown, then open under its gate, then closed and still known', () => {
    const { db, plan } = planned()
    expect([plan.isKnown(PLAN), plan.isOpen(PLAN)]).toEqual([false, false])

    plan.open({ id: PLAN, title: 'Factory 0.53', goal: 'a goal', planFile: '/plans/0.53.md', gate: null }, 1)
    plan.setGate(PLAN, 'VEDETIRUN', 2)
    expect(rowOf(db, 'plans')).toEqual([{ plan_id: PLAN, title: 'Factory 0.53', goal: 'a goal', plan_file: '/plans/0.53.md', state: 'open', event_id: 2, gate: 'VEDETIRUN' }])

    plan.close(PLAN, 3)
    expect([plan.isKnown(PLAN), plan.isOpen(PLAN)]).toEqual([true, false])
    expect(rowOf(db, 'plans')).toMatchObject([{ state: 'closed', event_id: 3, gate: 'VEDETIRUN' }])
  })

  it('an item starts with no cards, keeps the linked ones in order and is removed', () => {
    const { db, plan } = openedPlan()
    expect(plan.cardsOfItem(PLAN, ITEM)).toBeNull()

    plan.addItem(PLAN, ITEM, 'Repositories', 2)
    plan.addItem(PLAN, 'other', 'Other', 3)
    expect(plan.cardsOfItem(PLAN, ITEM)).toEqual([])

    plan.linkCards(PLAN, ITEM, [OTHER, CARD], 4)
    expect(plan.cardsOfItem(PLAN, ITEM)).toEqual([OTHER, CARD])
    expect(plan.cardsOfItem(PLAN, 'other')).toEqual([])
    expect(plans.linkedCards(db, PLAN)).toEqual([CARD, OTHER])

    plan.removeItem(PLAN, ITEM)
    expect(plan.cardsOfItem(PLAN, ITEM)).toBeNull()
    expect(plan.cardsOfItem(PLAN, 'other')).toEqual([])
  })

  it('the actor of an event is read by its id, and an unknown event has none', () => {
    const { db, plan } = planned()
    const id = append(db, 'opened')

    expect(plan.actorOf(id)).toBe('owner')
    expect(plan.actorOf(id + 1)).toBeNull()
  })
})
