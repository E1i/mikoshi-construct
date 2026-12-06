import type { BusEventDraft } from '../core/bus-contract.js'
import type { CardEventReader } from '../nodes/launch/fenced-session.js'
import { CARD_STOPPED } from '../core/events.js'
import { readmission } from '../nodes/launch/fenced-session.js'

export const UNDRIVEN_SESSION = 'undriven-session'

export type SessionEndKind = 'pushed' | 'released' | 'undriven'

export interface RecordedSessionEnd {
  ts: string
  actor: string
  cardId: number
  startId: number
  kind: SessionEndKind
  tree: string | null
}

export function undrivenStop(reader: CardEventReader, end: RecordedSessionEnd): BusEventDraft[] {
  if (end.kind !== 'undriven')
    return []
  const { ts, actor, cardId, startId, tree } = end
  const mark = `${UNDRIVEN_SESSION}:${startId}`
  const detail = `${UNDRIVEN_SESSION}: card #${cardId} is recorded as started at event ${startId}, but its session pushed nothing, was not released and no live process runs in its tree ${tree ?? 'not recorded'}, so the bus stops the card on a fault and queues it again`
  const stop: BusEventDraft = { ts, type: CARD_STOPPED, actor, cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${mark}`, payload: { reason: 'fault', detail }, legacy: false }
  const again = readmission(reader, ts, actor, cardId, mark)
  return again === null ? [stop] : [stop, again]
}
