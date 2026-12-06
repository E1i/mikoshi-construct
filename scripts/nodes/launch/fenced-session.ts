import type { BusEventDraft, BusEventRow } from '../../core/bus-contract.js'
import type { CardEventReader } from '../../supervisor/readmission.js'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED } from '../../core/events.js'
import { readmission } from '../../supervisor/readmission.js'

export const FENCED_SESSION = 'fenced-session'

const SESSION_STARTS = [CARD_STARTED, CARD_CONTINUED]
const SESSION_CLOSES = [CARD_STOPPED, CARD_SESSION_ENDED]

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

function admissionOfRow(row: Pick<BusEventRow, 'dedupe_key' | 'data'>): string {
  const admission = row.data?.admission
  return typeof admission === 'string' && admission !== '' ? admission : row.dedupe_key
}

function ofTheAdmission(generation: string, admission: string): boolean {
  return generation === admission || generation.startsWith(`${admission}:`)
}

export function replacingAdmission(reader: CardEventReader, cardId: number, generation: string | undefined): string | null {
  if (generation === undefined)
    return null
  const admissions = reader.events({ card: cardId, types: [CARD_ADMITTED] }).map(admissionOfRow)
  const current = admissions.at(-1)
  return current !== undefined && !ofTheAdmission(generation, current) && admissions.some(admission => ofTheAdmission(generation, admission)) ? current : null
}
