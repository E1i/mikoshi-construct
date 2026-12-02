import type { DatabaseSync } from 'node:sqlite'
import type { PrOnAHead } from './fast-lane.js'
import { busCardReads } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card-reads.js'
import { latest } from '../core/events-query.js'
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

export const fastLaneOnTheBus: (db: DatabaseSync, row: PrOnAHead) => boolean = windowFastLane((db: DatabaseSync) => ({ latest: query => latest(db, query) }), files => fastLaneOf(files).fast)

export function windowOpenPrs(db: DatabaseSync): WindowPr[] {
  const prs = open(db).flatMap(pr => pr.card_id !== null && startedByTheWindow(latest(db, { card: pr.card_id, types: [CARD_STARTED] })) ? [{ ...pr, card_id: pr.card_id }] : [])
  const reads = cardReadsOf(db, busCardReads(db))
  const cards = reads.cardsAmong(prs.map(pr => pr.card_id))
  const priorities = new Map(reads.cardBodyLanes().map(body => [body.card_id, body.priority] as const))
  return prs.map(pr => ({ pr: pr.pr, cardId: pr.card_id, head: pr.head, ci: ciWord(pr.ci), cardState: cards.get(pr.card_id)?.state ?? null, priority: priorities.get(pr.card_id) ?? null }))
}
