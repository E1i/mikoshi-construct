import type { DatabaseSync } from 'node:sqlite'
import type { PlanRepository } from '../plan/plan-readings.js'
import { CLOSED_PLAN, OPEN_PLAN } from '../events/events.js'
import { planItems, plans, releases } from '../plan/plan-readings.js'
import { addPlanItem, gatePlan, linkCardsToItem, movePlan, openPlan, putCardIntoRelease, removePlanItem, takeCardOutOfRelease } from '../plan/plan-writes.js'

export type { NewPlan, PlanRepository } from '../plan/plan-readings.js'

export interface PlanPort {
  byId: (db: DatabaseSync, id: number) => { actor: string | null } | null
}

export function planRepositoryOf(db: DatabaseSync, port: PlanPort): PlanRepository {
  return {
    actorOf: eventId => port.byId(db, eventId)?.actor ?? null,
    isKnown: planId => plans.stateOf(db, planId) !== null,
    isOpen: planId => plans.stateOf(db, planId) === OPEN_PLAN,
    open: (plan, eventId) => openPlan(db, { ...plan, state: OPEN_PLAN }, eventId),
    setGate: (planId, gate, eventId) => gatePlan(db, planId, gate, eventId),
    close: (planId, eventId) => movePlan(db, planId, CLOSED_PLAN, eventId),
    cardsOfItem: (planId, itemId) => planItems.cardsOf(db, planId, itemId),
    addItem: (planId, itemId, title, eventId) => addPlanItem(db, planId, itemId, title, eventId),
    linkCards: (planId, itemId, cards, eventId) => linkCardsToItem(db, planId, itemId, cards, eventId),
    removeItem: (planId, itemId) => removePlanItem(db, planId, itemId),
    releaseOf: cardId => releases.ofCard(db, cardId),
    putIntoRelease: (cardId, release, eventId) => putCardIntoRelease(db, cardId, release, eventId),
    takeOutOfRelease: cardId => takeCardOutOfRelease(db, cardId),
  }
}
