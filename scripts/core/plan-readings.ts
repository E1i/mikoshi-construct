import type { DatabaseSync } from 'node:sqlite'
import type { CardBodyReads } from './card-body-reads.js'
import type { CardReads } from './card-reads.js'

export interface PlanOfCard {
  plan: string
  state: string
}

export interface PlanRow {
  id: string
  title: string
  goal: string
  gate: string | null
}

export interface PlanToOpen extends PlanRow {
  planFile: string
  state: string
}

export interface PlanMember {
  card: number
  release: string
}

export type NewPlan = Omit<PlanToOpen, 'state'>

export interface PlanRepository {
  actorOf: (eventId: number) => string | null
  isKnown: (planId: string) => boolean
  isOpen: (planId: string) => boolean
  open: (plan: NewPlan, eventId: number) => void
  setGate: (planId: string, gate: string, eventId: number) => void
  close: (planId: string, eventId: number) => void
  cardsOfItem: (planId: string, itemId: string) => number[] | null
  addItem: (planId: string, itemId: string, title: string, eventId: number) => void
  linkCards: (planId: string, itemId: string, cards: readonly number[], eventId: number) => void
  removeItem: (planId: string, itemId: string) => void
  releaseOf: (cardId: number) => string | null
  putIntoRelease: (cardId: number, release: string, eventId: number) => void
  takeOutOfRelease: (cardId: number) => void
}

export interface PlanCardReads {
  bodies: Pick<CardBodyReads, 'currentBodyOf'>
  cards: Pick<CardReads, 'lastHeartbeat'>
}

const RELEASE_OF_CARD = 'SELECT release FROM card_releases WHERE card_id = ?'
const PLAN_STATE = 'SELECT state FROM plans WHERE plan_id = ?'
const PLANS_IN_STATE = 'SELECT plan_id AS id, title, goal, gate FROM plans WHERE state = ? ORDER BY plan_id'
const MEMBERS_OF_PLANS_IN_STATE = `
  SELECT card_releases.card_id AS card, card_releases.release FROM card_releases
  JOIN plans ON plans.plan_id = card_releases.release
  WHERE plans.state = ? ORDER BY card_releases.card_id
`
const CARDS_OF_PLAN_ITEMS = 'SELECT cards FROM plan_items WHERE plan_id = ? ORDER BY item_id'
const PUT_INTO_RELEASE = 'INSERT INTO card_releases (card_id, release, event_id) VALUES (?, ?, ?) ON CONFLICT (card_id) DO UPDATE SET release = excluded.release, event_id = excluded.event_id'
const TAKE_OUT_OF_RELEASE = 'DELETE FROM card_releases WHERE card_id = ?'
const OPEN_THE_PLAN = 'INSERT INTO plans (plan_id, title, goal, plan_file, state, event_id, gate) VALUES (?, ?, ?, ?, ?, ?, ?)'
const MOVE_THE_PLAN = 'UPDATE plans SET state = ?, event_id = ? WHERE plan_id = ?'
const GATE_THE_PLAN = 'UPDATE plans SET gate = ?, event_id = ? WHERE plan_id = ?'
const CARDS_OF_ITEM = 'SELECT cards FROM plan_items WHERE plan_id = ? AND item_id = ?'
const ADD_ITEM = 'INSERT INTO plan_items (plan_id, item_id, title, cards, event_id) VALUES (?, ?, ?, ?, ?)'
const LINK_CARDS = 'UPDATE plan_items SET cards = ?, event_id = ? WHERE plan_id = ? AND item_id = ?'
const REMOVE_ITEM = 'DELETE FROM plan_items WHERE plan_id = ? AND item_id = ?'
const PLAN_TABLES = ['plans', 'card_releases']
const TABLES_PRESENT = `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?))`

export function holdsPlans(db: DatabaseSync): boolean {
  return db.prepare(TABLES_PRESENT).all(JSON.stringify(PLAN_TABLES)).length === PLAN_TABLES.length
}

export const releases = {
  ofCard(db: DatabaseSync, cardId: number): string | null {
    const release = (db.prepare(RELEASE_OF_CARD).get(cardId) as { release: string } | undefined)?.release
    return release === undefined ? null : String(release)
  },
  ofPlansIn(db: DatabaseSync, state: string): PlanMember[] {
    const rows = db.prepare(MEMBERS_OF_PLANS_IN_STATE).all(state) as { card: number, release: string }[]
    return rows.map(row => ({ card: Number(row.card), release: String(row.release) }))
  },
  put(db: DatabaseSync, cardId: number, release: string, eventId: number): void {
    db.prepare(PUT_INTO_RELEASE).run(cardId, release, eventId)
  },
  takeOut(db: DatabaseSync, cardId: number): void {
    db.prepare(TAKE_OUT_OF_RELEASE).run(cardId)
  },
}

export const planItems = {
  cardsOf(db: DatabaseSync, planId: string, itemId: string): number[] | null {
    const item = db.prepare(CARDS_OF_ITEM).get(planId, itemId) as { cards: string } | undefined
    return item === undefined ? null : JSON.parse(item.cards) as number[]
  },
  add(db: DatabaseSync, planId: string, itemId: string, title: string, eventId: number): void {
    db.prepare(ADD_ITEM).run(planId, itemId, title, '[]', eventId)
  },
  link(db: DatabaseSync, planId: string, itemId: string, cards: readonly number[], eventId: number): void {
    db.prepare(LINK_CARDS).run(JSON.stringify(cards), eventId, planId, itemId)
  },
  remove(db: DatabaseSync, planId: string, itemId: string): void {
    db.prepare(REMOVE_ITEM).run(planId, itemId)
  },
}

function stateOfPlan(db: DatabaseSync, planId: string): string | null {
  const row = db.prepare(PLAN_STATE).get(planId) as { state: string } | undefined
  return row === undefined ? null : String(row.state)
}

export const plans = {
  ofCard(db: DatabaseSync, cardId: number): PlanOfCard | null {
    const plan = releases.ofCard(db, cardId)
    if (plan === null)
      return null
    const state = stateOfPlan(db, plan)
    return state === null ? null : { plan, state }
  },
  stateOf: stateOfPlan,
  open(db: DatabaseSync, plan: PlanToOpen, eventId: number): void {
    db.prepare(OPEN_THE_PLAN).run(plan.id, plan.title, plan.goal, plan.planFile, plan.state, eventId, plan.gate)
  },
  move(db: DatabaseSync, planId: string, state: string, eventId: number): void {
    db.prepare(MOVE_THE_PLAN).run(state, eventId, planId)
  },
  setGate(db: DatabaseSync, planId: string, gate: string, eventId: number): void {
    db.prepare(GATE_THE_PLAN).run(gate, eventId, planId)
  },
  inState(db: DatabaseSync, state: string): PlanRow[] {
    return db.prepare(PLANS_IN_STATE).all(state) as unknown as PlanRow[]
  },
  linkedCards(db: DatabaseSync, plan: string): number[] {
    const items = db.prepare(CARDS_OF_PLAN_ITEMS).all(plan) as { cards: string }[]
    return [...new Set(items.flatMap(item => JSON.parse(item.cards) as number[]))].sort((a, b) => a - b)
  },
}
