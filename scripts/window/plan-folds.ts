import type { StoredEvent } from '../core/events/stored-event.js'
import type { PlanRepository } from '../core/plan/plan-readings.js'
import { CARD_PLANNED, CARD_UNPLANNED, PLAN_BACKFILLED, PLAN_CLOSED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_OPENED } from '../core/events/events.js'
import { reject } from '../core/events/stored-event.js'
import { cardIdOf } from '../ports/identifier-shapes.js'

export interface PlanParts {
  owner: string
  recut: string
  payloadOf: (event: StoredEvent) => Record<string, unknown>
}

function planText(payload: Record<string, unknown>, field: string): string {
  const value = payload[field]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : reject(`${field} is empty`)
}

function ownersPayload(plan: PlanRepository, event: StoredEvent, parts: PlanParts): Record<string, unknown> {
  const actor = plan.actorOf(event.id)
  return actor === parts.owner ? parts.payloadOf(event) : reject(`${event.type} is the owner's, not ${actor}'s`)
}

function recutLinkPayload(plan: PlanRepository, event: StoredEvent, parts: PlanParts): Record<string, unknown> | null {
  if (plan.actorOf(event.id) !== parts.recut)
    return null
  const payload = parts.payloadOf(event)
  return cardIdOf(payload.recut_of) === null ? reject(`${event.type} by ${parts.recut} names no recut_of card`) : payload
}

function openPlanId(plan: PlanRepository, payload: Record<string, unknown>, field = 'plan'): string {
  const planId = planText(payload, field)
  return plan.isOpen(planId) ? planId : reject(`plan ${planId} is not open`)
}

function itemCards(plan: PlanRepository, planId: string, itemId: string): number[] {
  return plan.cardsOfItem(planId, itemId) ?? reject(`plan ${planId} has no item ${itemId}`)
}

function backfilledCards(payload: Record<string, unknown>): number[] {
  const cards = Array.isArray(payload.cards) ? payload.cards.map(cardIdOf) : []
  return cards.length > 0 && cards.every(card => card !== null) ? cards as number[] : reject('cards is not a list of card numbers')
}

function planOpened(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  const payload = ownersPayload(plan, event, parts)
  const planId = planText(payload, 'id')
  if (plan.isKnown(planId))
    reject(`plan ${planId} was opened before`)
  const gate = payload.gate === undefined ? null : planText(payload, 'gate')
  plan.open({ id: planId, title: planText(payload, 'title'), goal: planText(payload, 'goal'), planFile: planText(payload, 'plan_file'), gate }, event.id)
}

function cardPlanned(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  const payload = recutLinkPayload(plan, event, parts) ?? ownersPayload(plan, event, parts)
  const release = openPlanId(plan, payload, 'release')
  const cardId = event.card_id ?? reject(`${event.type} needs a card_id`)
  if (plan.releaseOf(cardId) === release)
    reject(`card ${cardId} is already in release ${release}`)
  plan.putIntoRelease(cardId, release, event.id)
}

function cardUnplanned(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  ownersPayload(plan, event, parts)
  const cardId = event.card_id ?? reject(`${event.type} needs a card_id`)
  if (plan.releaseOf(cardId) === null)
    reject(`card ${cardId} is in no release`)
  plan.takeOutOfRelease(cardId)
}

function planBackfilled(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  const payload = ownersPayload(plan, event, parts)
  const planId = openPlanId(plan, payload)
  const gate = planText(payload, 'gate')
  const cards = backfilledCards(payload)
  plan.setGate(planId, gate, event.id)
  for (const cardId of cards)
    plan.putIntoRelease(cardId, planId, event.id)
}

function planItemAdded(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  const payload = ownersPayload(plan, event, parts)
  const planId = openPlanId(plan, payload)
  const itemId = planText(payload, 'item')
  if (plan.cardsOfItem(planId, itemId) !== null)
    reject(`plan ${planId} already has item ${itemId}`)
  plan.addItem(planId, itemId, planText(payload, 'title'), event.id)
}

function planItemLinked(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  const payload = recutLinkPayload(plan, event, parts) ?? ownersPayload(plan, event, parts)
  const planId = openPlanId(plan, payload)
  const itemId = planText(payload, 'item')
  const cardId = cardIdOf(payload.card) ?? reject('card is not a card number')
  const cards = itemCards(plan, planId, itemId)
  if (cards.includes(cardId))
    reject(`card ${cardId} is already linked to item ${itemId}`)
  plan.linkCards(planId, itemId, [...cards, cardId], event.id)
}

function planItemRemoved(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  const payload = ownersPayload(plan, event, parts)
  const planId = openPlanId(plan, payload)
  const itemId = planText(payload, 'item')
  itemCards(plan, planId, itemId)
  plan.removeItem(planId, itemId)
}

function planClosed(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  plan.close(openPlanId(plan, ownersPayload(plan, event, parts)), event.id)
}

export function foldPlanEvent(plan: PlanRepository, event: StoredEvent, parts: PlanParts): void {
  switch (event.type) {
    case PLAN_OPENED: return planOpened(plan, event, parts)
    case PLAN_ITEM_ADDED: return planItemAdded(plan, event, parts)
    case PLAN_ITEM_LINKED: return planItemLinked(plan, event, parts)
    case PLAN_ITEM_REMOVED: return planItemRemoved(plan, event, parts)
    case PLAN_CLOSED: return planClosed(plan, event, parts)
    case CARD_PLANNED: return cardPlanned(plan, event, parts)
    case CARD_UNPLANNED: return cardUnplanned(plan, event, parts)
    case PLAN_BACKFILLED: return planBackfilled(plan, event, parts)
    default: reject(`${event.type} is no plan event`)
  }
}
