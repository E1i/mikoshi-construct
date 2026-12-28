import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from '../events/stored-event.js'
import { CLOSED_WAIT, OPEN_WAIT, OWNER_WAITS } from '../events/stored-event.js'
import { DROPPED_CARD } from './card-automaton.js'

export interface StandingWaitAsk {
  id: string
  card: number | null
  need: string
  text: string
  prefix: string
}

export interface StandingWait {
  id: string
  sameId: boolean
}

export interface OpenedWaitRow {
  id: string
  need: string
  text: string
  command: string | null
  card: number | null
  pr: number | null
}

export interface OpenWaitRow {
  id: string
  card: number | null
  pr: number | null
  openedAt: string
  event: number
}

export interface WaitClosing {
  answer: string
  event: number
}

export interface WaitsAnswered {
  scope: string
  named: readonly string[]
  openedBy: readonly number[]
}

export interface WaitRows {
  standingBeside: (ask: StandingWaitAsk) => StandingWait | null
  open: (wait: OpenedWaitRow, event: Pick<StoredEvent, 'id' | 'ts'>) => void
  stateOf: (id: string) => string | null
  openNow: () => OpenWaitRow[]
  close: (id: string, closing: WaitClosing) => void
  closeAnswered: (answered: WaitsAnswered, closing: WaitClosing) => void
  closeOnPrsOfTheDroppedCard: (cardId: number, prs: readonly number[], closing: WaitClosing) => void
  closeNamedBefore: (cardId: number | null, prefix: string, closing: WaitClosing) => void
  closeCommandsBefore: (cardId: number | null, start: string, closing: WaitClosing) => void
  closeDecisionsBefore: (cardId: number, closing: WaitClosing) => void
  closeMergesOfPr: (pr: number, closing: WaitClosing) => void
}

export type OnAConnection<Bound> = (db: DatabaseSync) => Bound

export type FoldOver<Parts> = (parts: Parts, event: StoredEvent) => void

export function foldsOver<Parts>(folds: Readonly<Record<string, FoldOver<Parts>>>, partsOf: OnAConnection<Parts>): Record<string, Fold> {
  return Object.fromEntries(Object.entries(folds).map(([type, fold]): [string, Fold] => [type, (db, event) => fold(partsOf(db), event)]))
}

function sequenced(first: Fold, second: Fold): Fold {
  return (db, event) => {
    first(db, event)
    second(db, event)
  }
}

export function followedBy(first: Readonly<Record<string, Fold>>, second: Readonly<Record<string, Fold>>): Record<string, Fold> {
  return {
    ...first,
    ...Object.fromEntries(Object.entries(second).map(([type, fold]) => {
      const before = first[type]
      return [type, before === undefined ? fold : sequenced(before, fold)]
    })),
  }
}

const STANDING_WAIT = `SELECT id, id = ? AS same_id FROM owner_waits WHERE id = ? OR (? IS NOT NULL AND state = '${OPEN_WAIT}' AND card_id = ? AND need = ? AND text = ? AND id LIKE ? || '%') ORDER BY same_id DESC LIMIT 1`
const OPENED = `INSERT INTO owner_waits (id, need, text, command, card_id, pr, state, answer, opened_at, event_id) VALUES (?, ?, ?, ?, ?, ?, '${OPEN_WAIT}', NULL, ?, ?)`
const OPEN_NOW = `SELECT id, card_id AS card, pr, opened_at AS openedAt, event_id AS event FROM owner_waits WHERE state = '${OPEN_WAIT}' ORDER BY event_id, id`
const CLOSED = `UPDATE owner_waits SET state = '${CLOSED_WAIT}', answer = ?, event_id = ?`
const CLOSED_WHERE_OPEN = `${CLOSED} WHERE state = '${OPEN_WAIT}'`
const ANSWERED = `${CLOSED_WHERE_OPEN} AND (event_id IN (SELECT value FROM json_each(?)) OR (need IN ('decision', 'command') AND card_id IN (SELECT value FROM json_each(?)) AND (json_array_length(?) = 0 OR id IN (SELECT value FROM json_each(?)))))`
const ON_PRS_OF_THE_DROPPED_CARD = `${CLOSED_WHERE_OPEN} AND pr IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM cards WHERE card_id = ? AND state = '${DROPPED_CARD}')`
const A_WAIT_CLOSED_BEFORE = `SELECT 1 FROM ${OWNER_WAITS} WHERE id = ? AND state = '${CLOSED_WAIT}' AND event_id < ? LIMIT 1`
const OPEN_WAITS_OF_A_CARD_CLOSED = `UPDATE ${OWNER_WAITS} SET state = '${CLOSED_WAIT}', answer = ?, event_id = ? WHERE state = '${OPEN_WAIT}' AND card_id = ?`

export function waitClosedBefore(db: DatabaseSync, id: string, eventId: number): boolean {
  return db.prepare(A_WAIT_CLOSED_BEFORE).get(id, eventId) !== undefined
}

export function closeOpenWaitsOfCard(db: DatabaseSync, cardId: number, answer: string, eventId: number): void {
  db.prepare(OPEN_WAITS_OF_A_CARD_CLOSED).run(answer, eventId, cardId)
}

function standingBeside(db: DatabaseSync, { id, card, need, text, prefix }: StandingWaitAsk): StandingWait | null {
  const standing = db.prepare(STANDING_WAIT).get(id, id, card, card, need, text, prefix) as { id: string, same_id: number } | undefined
  return standing === undefined ? null : { id: standing.id, sameId: Number(standing.same_id) === 1 }
}

export function waitRowsOf(db: DatabaseSync): WaitRows {
  return {
    standingBeside: ask => standingBeside(db, ask),
    open: ({ id, need, text, command, card, pr }, event) => void db.prepare(OPENED).run(id, need, text, command, card, pr, event.ts, event.id),
    stateOf: id => (db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(id) as { state: string } | undefined)?.state ?? null,
    openNow: () => db.prepare(OPEN_NOW).all() as unknown as OpenWaitRow[],
    close: (id, { answer, event }) => void db.prepare(`${CLOSED} WHERE id = ?`).run(answer, event, id),
    closeAnswered: ({ scope, named, openedBy }, { answer, event }) => {
      const names = JSON.stringify(named)
      db.prepare(ANSWERED).run(answer, event, JSON.stringify(openedBy), scope, names, names)
    },
    closeOnPrsOfTheDroppedCard: (cardId, prs, { answer, event }) => void db.prepare(ON_PRS_OF_THE_DROPPED_CARD).run(answer, event, JSON.stringify(prs), cardId),
    closeNamedBefore: (cardId, prefix, { answer, event }) => void db.prepare(`${CLOSED_WHERE_OPEN} AND card_id = ? AND id LIKE ? || '%' AND event_id < ?`).run(answer, event, cardId, prefix, event),
    closeCommandsBefore: (cardId, start, { answer, event }) => void db.prepare(`${CLOSED_WHERE_OPEN} AND card_id = ? AND need = 'command' AND substr(command, 1, ?) = ? AND event_id < ?`).run(answer, event, cardId, start.length, start, event),
    closeDecisionsBefore: (cardId, { answer, event }) => void db.prepare(`${CLOSED_WHERE_OPEN} AND card_id = ? AND need = 'decision' AND event_id < ?`).run(answer, event, cardId, event),
    closeMergesOfPr: (pr, { answer, event }) => void db.prepare(`${CLOSED_WHERE_OPEN} AND need = 'merge' AND pr = ?`).run(answer, event, pr),
  }
}
