import type { CardWithItsLine, EitherJournal } from '../../../scripts/core/card/card-reads.js'
import type { BusDb } from '../../../scripts/core/ports/read-only-bus.js'
import { existsSync } from 'node:fs'
import { CARD_ANSWERED, CARD_CLOSED, CARD_STARTED, LADDER_RUN, PR_CLOSED } from '../../../scripts/core/events/events.js'
import { openReadOnlyBus } from '../../../scripts/core/ports/read-only-bus.js'
import { prsByCard } from '../../../scripts/core/pr/merge-event.js'
import { parseCard } from '../../card/grammar.js'
import { projectKey } from './source.js'

export type { BusDb }
export { openReadOnlyBus }

export type BusOpener = (busPath: string) => BusDb

export type ReadOnlyBus = <T>(busPath: string, read: (db: BusDb) => T) => T

export const readOnlyBus: ReadOnlyBus = (busPath, read) => {
  const db = openReadOnlyBus(busPath)
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

export interface CostEventQuery {
  types?: readonly string[]
  withCard?: boolean
  legacy?: boolean | EitherJournal
}

export interface CostEventRow {
  type: string
  ts: string | null
  card_id: number | null
  pr: number | null
  payload: string
  data: Record<string, unknown> | null
}

export interface CostEventReads {
  eitherJournal: EitherJournal
  events: (query?: CostEventQuery) => CostEventRow[]
}

export interface CostCardReads {
  cardsWithTheirLines: () => CardWithItsLine[]
}

export interface CostBus {
  readOnly: ReadOnlyBus
  busReads: (db: BusDb) => CostEventReads
  cardReads: (db: BusDb) => CostCardReads
}

export interface CardEnd {
  card_id: number
  card_line: string | null
  ended: string
  end_type: string
  end_payload: string
}

export interface CardTurn {
  card_id: number
  type: string
  ts: string
  payload: string
}

interface CostReads {
  events: CostEventReads
  cards: CostCardReads
}

const MERGED_FLAGS: readonly unknown[] = [true, 1]

function lastWhere(rows: readonly CostEventRow[], matches: (row: CostEventRow) => boolean): CostEventRow | undefined {
  let found: CostEventRow | undefined
  for (const row of rows) {
    if (matches(row))
      found = row
  }
  return found
}

function cardEnds(reads: CostReads, prsOf: (card: number) => ReadonlySet<number>): CardEnd[] {
  const merges = reads.events.events({ types: [PR_CLOSED] }).filter(row => MERGED_FLAGS.includes(row.data?.merged))
  const closes = reads.events.events({ types: [CARD_CLOSED], withCard: true, legacy: reads.events.eitherJournal })
  return reads.cards.cardsWithTheirLines().filter(card => card.body).flatMap(({ id: card, line }) => {
    const prs = prsOf(card)
    const end = lastWhere(merges, row => row.card_id === card || (row.pr !== null && prs.has(row.pr))) ?? lastWhere(closes, row => row.card_id === card)
    return end === undefined || end.ts === null ? [] : [{ card_id: card, card_line: line, ended: end.ts, end_type: end.type, end_payload: end.payload }]
  })
}

export function cardTurnsOf(reads: CostEventReads, types: readonly string[]): CardTurn[] {
  return reads.events({ types, withCard: true }).flatMap(row =>
    row.card_id === null || row.ts === null ? [] : [{ card_id: row.card_id, type: row.type, ts: row.ts, payload: row.payload }])
}

export function ladderRunPayloads(reads: CostEventReads): string[] {
  return reads.events({ types: [LADDER_RUN], legacy: reads.eitherJournal }).map(row => row.payload)
}

export function legacyLinePayloads(reads: CostEventReads): string[] {
  return reads.events({ legacy: true }).map(row => row.payload)
}

const CHEAP_CONTOUR = 'cheap'
const MS_PER_MINUTE = 60_000

interface BusSession {
  id: string
  project: string
}

interface BusTask {
  task: string
  taskClass: string
  sessions: BusSession[]
  minutes: number
}

const SPEND_TURNS = [CARD_STARTED, CARD_ANSWERED]
const NO_PRS: ReadonlySet<number> = new Set()

function payloadOf(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown
    return value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

function sessionsOf(spend: readonly CardTurn[]): BusSession[] {
  const sessions = new Map<string, BusSession>()
  let worktree: string | undefined
  for (const row of spend) {
    const payload = payloadOf(row.payload)
    if (row.type === CARD_STARTED && typeof payload.worktree === 'string')
      worktree = payload.worktree
    const tree = typeof payload.worktree === 'string' ? payload.worktree : worktree
    if (typeof payload.session === 'string' && payload.session !== '' && tree !== undefined && !sessions.has(payload.session))
      sessions.set(payload.session, { id: payload.session, project: projectKey(tree) })
  }
  return [...sessions.values()]
}

function taskOf(row: CardEnd, spend: readonly CardTurn[]): BusTask | null {
  if (row.card_line === null)
    return null
  const parsed = parseCard(row.card_line)
  if (parsed.kind !== 'card' || parsed.card.contour !== CHEAP_CONTOUR)
    return null
  if (row.end_type !== PR_CLOSED && typeof payloadOf(row.end_payload).verification !== 'string')
    return null
  const started = spend.find(event => event.type === CARD_STARTED)
  const sessions = sessionsOf(spend)
  if (started === undefined || sessions.length === 0)
    return null
  const minutes = (Date.parse(row.ended) - Date.parse(started.ts)) / MS_PER_MINUTE
  if (!Number.isFinite(minutes) || minutes < 0)
    return null
  return {
    task: String(row.card_id),
    taskClass: `${parsed.card.kind}/${parsed.card.size}`,
    sessions,
    minutes,
  }
}

function spendByCard(rows: readonly CardTurn[]): Map<number, CardTurn[]> {
  const byCard = new Map<number, CardTurn[]>()
  for (const row of rows)
    byCard.set(row.card_id, [...byCard.get(row.card_id) ?? [], row])
  return byCard
}

export function endedCards(bus: CostBus, db: BusDb): CardEnd[] {
  const prsOf = prsByCard(db)
  return cardEnds({ events: bus.busReads(db), cards: bus.cardReads(db) }, card => prsOf.get(card) ?? NO_PRS)
}

export function readBusTasks(bus: CostBus, busPath: string): BusTask[] {
  if (!existsSync(busPath))
    return []
  try {
    return bus.readOnly(busPath, (db) => {
      const spend = spendByCard(cardTurnsOf(bus.busReads(db), SPEND_TURNS))
      return endedCards(bus, db).flatMap((row) => {
        const task = taskOf(row, spend.get(row.card_id) ?? [])
        return task === null ? [] : [task]
      })
    })
  }
  catch {
    return []
  }
}

export function readLegacyLines<Line>(bus: CostBus, busPath: string): Line[] {
  if (!existsSync(busPath))
    return []
  try {
    return bus.readOnly(busPath, db => legacyLinePayloads(bus.busReads(db)).flatMap((text) => {
      const payload = payloadOf(text)
      return Object.keys(payload).length === 0 ? [] : [payload as Line]
    }))
  }
  catch {
    return []
  }
}
