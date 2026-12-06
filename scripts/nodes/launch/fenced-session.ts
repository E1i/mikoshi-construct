import type { BusEventDraft, BusEventRow } from '../../core/bus-contract.js'
import { isBackfill } from '../../core/backfill-source.js'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED } from '../../core/events.js'

export const FENCED_SESSION = 'fenced-session'

const SESSION_STARTS = [CARD_STARTED, CARD_CONTINUED]
const SESSION_CLOSES = [CARD_STOPPED, CARD_SESSION_ENDED]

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

export interface FencedLaunch {
  ts: string
  actor: string
  cardId: number
  taskKey: string
}

export interface StoppedSession {
  session: string
  pid: number
  pgid: number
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

function openStartOf(reader: CardEventReader, cardId: number, session: string): BusEventRow | null {
  const start = reader.events({ card: cardId, types: SESSION_STARTS, newestFirst: true, limit: 1 })[0]
  if (start === undefined || start.data?.session !== session)
    return null
  return reader.events({ card: cardId, types: SESSION_CLOSES, since: start.id, limit: 1 }).length > 0 ? null : start
}

export function fencedSessionEnd(reader: CardEventReader, launch: FencedLaunch, stopped: StoppedSession): BusEventDraft[] {
  const start = openStartOf(reader, launch.cardId, stopped.session)
  if (start === null)
    return []
  const { ts, actor, cardId } = launch
  const detail = `${FENCED_SESSION}: card #${cardId} session ${stopped.session} is recorded as started, but its launch ${launch.taskKey} ended fenced and stopped it (pid ${stopped.pid})`
  const ended: BusEventDraft = { ts, type: CARD_SESSION_ENDED, actor, cardId, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: stopped.session, pgid: stopped.pgid, stopped: true, detail }, legacy: false }
  const stop: BusEventDraft = { ts, type: CARD_STOPPED, actor, cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${FENCED_SESSION}:${start.dedupe_key}`, payload: { reason: 'fault', detail }, legacy: false }
  const again = readmission(reader, ts, actor, cardId, `${FENCED_SESSION}:${start.dedupe_key}`)
  return again === null ? [ended, stop] : [ended, stop, again]
}
