import type { BusEventDraft, BusEventRow } from '../core/ports/bus-contract.js'
import { isBackfill } from '../core/card/backfill-source.js'
import { CARD_ADMITTED } from '../core/events/events.js'

export interface CardEventsQuery {
  card: number
  types: readonly string[]
  since?: number
  newestFirst?: boolean
  limit?: number
}

export interface CardEventReader {
  events: (query: CardEventsQuery) => readonly BusEventRow[]
}

export function latestAdmission(reader: CardEventReader, cardId: number): Record<string, unknown> | undefined {
  return reader.events({ card: cardId, types: [CARD_ADMITTED], newestFirst: true }).map(row => row.data ?? {}).find(admitted => !isBackfill(admitted))
}

export function readmission(reader: CardEventReader, ts: string, actor: string, cardId: number, admission: string): BusEventDraft | null {
  const admitted = latestAdmission(reader, cardId)
  if (admitted === undefined)
    return null
  const { lane, decision, contour, depends } = admitted
  return { ts, type: CARD_ADMITTED, actor, cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload: { lane, decision, contour, depends, admission }, legacy: false }
}
