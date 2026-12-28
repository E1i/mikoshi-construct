import type { DatabaseSync } from 'node:sqlite'
import { CLOSED_CARD, DROPPED_CARD } from './card-automaton.js'
import { admittedCardRow, cardBodyText, cardBodyTexts, cardDependsOutside } from './card-bodies.js'

const FINISHED_CARD = [CLOSED_CARD, DROPPED_CARD]

export interface CardText {
  card: number
  text: string
}

export interface CurrentCardBody {
  admissionEventId: number
  text: string
  textSha: string
  lane: string | null
  state: string | null
}

export interface CardBodyReads {
  currentBodyOf: (cardId: number) => CurrentCardBody | null
  textOf: (cardId: number) => string | null
  texts: () => CardText[]
  parkedDepends: () => Map<number, number[]>
}

export type CardBodiesFile = <T>(absent: T, read: (bodies: CardBodyReads) => T) => T

function currentBodyOf(db: DatabaseSync, cardId: number): CurrentCardBody | null {
  const row = admittedCardRow(db, cardId)
  return row === null ? null : { admissionEventId: row.admission_event_id, text: row.text, textSha: row.text_sha, lane: row.lane, state: row.state }
}

function dependsOf(column: string | null): number[] {
  try {
    const depends = JSON.parse(column ?? '[]') as unknown
    return Array.isArray(depends) ? depends.filter((id): id is number => typeof id === 'number') : []
  }
  catch {
    return []
  }
}

function parkedDepends(db: DatabaseSync): Map<number, number[]> {
  return new Map(cardDependsOutside(db, FINISHED_CARD).map(row => [Number(row.card_id), dependsOf(row.depends)]))
}

export function cardBodyReadsOf(db: DatabaseSync): CardBodyReads {
  return {
    currentBodyOf: cardId => currentBodyOf(db, cardId),
    textOf: cardId => cardBodyText(db, cardId),
    texts: () => cardBodyTexts(db).map(row => ({ card: Number(row.card_id), text: row.text })),
    parkedDepends: () => parkedDepends(db),
  }
}

export function cardBodiesOn(bus: <T>(absent: T, read: (db: DatabaseSync) => T) => T): CardBodiesFile {
  return (absent, read) => bus(absent, db => read(cardBodyReadsOf(db)))
}
