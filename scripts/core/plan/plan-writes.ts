import type { DatabaseSync } from 'node:sqlite'
import type { PlanToOpen } from './plan-readings.js'

export function putCardIntoRelease(db: DatabaseSync, cardId: number, release: string, eventId: number): void {
  db.prepare('INSERT INTO card_releases (card_id, release, event_id) VALUES (?, ?, ?) ON CONFLICT (card_id) DO UPDATE SET release = excluded.release, event_id = excluded.event_id')
    .run(cardId, release, eventId)
}

export function takeCardOutOfRelease(db: DatabaseSync, cardId: number): void {
  db.prepare('DELETE FROM card_releases WHERE card_id = ?').run(cardId)
}

export function openPlan(db: DatabaseSync, plan: PlanToOpen, eventId: number): void {
  db.prepare('INSERT INTO plans (plan_id, title, goal, plan_file, state, event_id, gate) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(plan.id, plan.title, plan.goal, plan.planFile, plan.state, eventId, plan.gate)
}

export function movePlan(db: DatabaseSync, planId: string, state: string, eventId: number): void {
  db.prepare('UPDATE plans SET state = ?, event_id = ? WHERE plan_id = ?').run(state, eventId, planId)
}

export function gatePlan(db: DatabaseSync, planId: string, gate: string, eventId: number): void {
  db.prepare('UPDATE plans SET gate = ?, event_id = ? WHERE plan_id = ?').run(gate, eventId, planId)
}

export function addPlanItem(db: DatabaseSync, planId: string, itemId: string, title: string, eventId: number): void {
  db.prepare('INSERT INTO plan_items (plan_id, item_id, title, cards, event_id) VALUES (?, ?, ?, ?, ?)').run(planId, itemId, title, '[]', eventId)
}

export function linkCardsToItem(db: DatabaseSync, planId: string, itemId: string, cards: readonly number[], eventId: number): void {
  db.prepare('UPDATE plan_items SET cards = ?, event_id = ? WHERE plan_id = ? AND item_id = ?').run(JSON.stringify(cards), eventId, planId, itemId)
}

export function removePlanItem(db: DatabaseSync, planId: string, itemId: string): void {
  db.prepare('DELETE FROM plan_items WHERE plan_id = ? AND item_id = ?').run(planId, itemId)
}
