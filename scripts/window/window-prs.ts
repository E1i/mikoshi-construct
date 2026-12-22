import type { DatabaseSync } from 'node:sqlite'
import type { LatestQuery, PrOnAHead, RecordedEvent } from './fast-lane.js'
import { cardBodyLanes, cardsWithTheirLines } from '../core/card-reads.js'
import { CARD_STARTED } from '../core/events.js'
import { open } from '../core/pr-readings.js'
import { ciWord } from '../ports/ci-reading.js'
import { fastLaneOf, startedByTheWindow, windowFastLane } from './fast-lane.js'

export { startedByTheWindow, STARTER_ACTOR } from './fast-lane.js'

export interface WindowPr {
  pr: number
  cardId: number
  head: string | null
  ci: string | null
  cardState: string | null
  priority: string | null
}

export type LatestOnTheBus = (db: DatabaseSync, query: LatestQuery) => RecordedEvent | null

export function fastLaneOnTheBus(latest: LatestOnTheBus): (db: DatabaseSync, row: PrOnAHead) => boolean {
  return windowFastLane((db: DatabaseSync) => ({ latest: query => latest(db, query) }), files => fastLaneOf(files).fast)
}

export function windowOpenPrs(latest: LatestOnTheBus, db: DatabaseSync): WindowPr[] {
  const prs = open(db).flatMap(pr => pr.card_id !== null && startedByTheWindow(latest(db, { card: pr.card_id, types: [CARD_STARTED] })) ? [{ ...pr, card_id: pr.card_id }] : [])
  const states = new Map(cardsWithTheirLines(db).map(card => [card.id, card.state] as const))
  const priorities = new Map(cardBodyLanes(db).map(body => [body.card_id, body.priority] as const))
  return prs.map(pr => ({ pr: pr.pr, cardId: pr.card_id, head: pr.head, ci: ciWord(pr.ci), cardState: states.get(pr.card_id) ?? null, priority: priorities.get(pr.card_id) ?? null }))
}
