import type { BusEventDraft } from '../core/bus-contract.js'
import { isBackfill } from '../core/backfill-source.js'
import { CARD_ADMITTED, CARD_STOPPED } from '../core/events.js'

export const UNDRIVEN_SESSION = 'undriven-session'

export type SessionEndKind = 'pushed' | 'released' | 'undriven'

export interface AdmissionQuery {
  card: number
  types: readonly string[]
  newestFirst: boolean
}

export interface AdmissionReader {
  events: (query: AdmissionQuery) => readonly { data?: Record<string, unknown> | null }[]
}

export interface RecordedSessionEnd {
  ts: string
  actor: string
  cardId: number
  startId: number
  kind: SessionEndKind
  tree: string | null
}

function readmission(reader: AdmissionReader, end: RecordedSessionEnd, admission: string): BusEventDraft | null {
  const admitted = reader.events({ card: end.cardId, types: [CARD_ADMITTED], newestFirst: true }).map(row => row.data ?? {}).find(data => !isBackfill(data))
  if (admitted === undefined)
    return null
  const { lane, decision, contour, depends } = admitted
  return { ts: end.ts, type: CARD_ADMITTED, actor: end.actor, cardId: end.cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload: { lane, decision, contour, depends, admission }, legacy: false }
}

export function undrivenStop(reader: AdmissionReader, end: RecordedSessionEnd): BusEventDraft[] {
  if (end.kind !== 'undriven')
    return []
  const { ts, actor, cardId, startId, tree } = end
  const mark = `${UNDRIVEN_SESSION}:${startId}`
  const detail = `${UNDRIVEN_SESSION}: card #${cardId} is recorded as started at event ${startId}, but its session pushed nothing, was not released and no live process runs in its tree ${tree ?? 'not recorded'}, so the bus stops the card on a fault and queues it again`
  const stop: BusEventDraft = { ts, type: CARD_STOPPED, actor, cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${mark}`, payload: { reason: 'fault', detail }, legacy: false }
  const again = readmission(reader, end, mark)
  return again === null ? [stop] : [stop, again]
}
