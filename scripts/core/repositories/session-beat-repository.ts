import type { DatabaseSync } from 'node:sqlite'
import type { CardEventReads, LastHeartbeat } from '../card/card-reads.js'
import type { BusEventDraft, BusEventRow, BusEventsOf, BusEventsWhere, BusFold, BusInTransaction, BusStoredEvent } from '../ports/bus-contract.js'
import { cardReadsOf } from '../card/card-reads.js'
import { SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../events/events.js'

export const CARD_PROCESS = 'card:'
export const WINDOW_PROCESS = 'window:'

const WINDOW_SESSION_KEY = '$.session'

export interface ProcessBeat {
  process: string
  ts: string
  completedPass?: string
}

export interface StoredProcessBeat {
  process: string
  ts: string
  completed_pass?: string | null
}

export interface RecordedBeat {
  process: string
  ts: string
  type: string
  payload: unknown
}

export interface BeatWrites {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  recordBeat: (db: DatabaseSync, beat: RecordedBeat) => boolean
}

export interface SessionBeatPort extends BeatWrites {
  inTransaction: BusInTransaction
  storedByKey: (db: DatabaseSync, dedupeKey: string) => BusStoredEvent
  busCardReads: (db: DatabaseSync) => CardEventReads
  BY_CARD: 'card_id'
  events: BusEventsOf
  lastPer: (db: DatabaseSync, key: 'card_id' | `$.${string}`, query?: BusEventsWhere & { withCard?: boolean }) => BusEventRow[]
  processBeats: (db: DatabaseSync) => readonly StoredProcessBeat[]
  LEASE_FOLDS: Readonly<Record<string, BusFold>>
}

export interface SessionBeatBus extends SessionBeatPort {
  openBus: (busPath: string) => DatabaseSync
}

export interface BeatRecorder {
  append: (event: BusEventDraft) => boolean
  recordBeat: (beat: RecordedBeat) => boolean
}

export interface SessionBeatRepository extends BeatRecorder {
  recordSessionBeat: (event: BusEventDraft) => void
  lastHeartbeat: (card: number) => LastHeartbeat | null
  lastProcessBeats: () => ProcessBeat[]
  events: (query: BusEventsWhere) => BusEventRow[]
}

export type OpenSessionBeats = (busPath: string) => SessionBeatRepository & { close: () => void }

function latestOfEachProcess(beats: readonly ProcessBeat[]): ProcessBeat[] {
  const latest = new Map<string, ProcessBeat>()
  for (const beat of beats) {
    const held = latest.get(beat.process)
    if (held === undefined || beat.ts > held.ts)
      latest.set(beat.process, beat)
  }
  return [...latest.keys()].sort().map(name => latest.get(name)!)
}

function nodeBeats(db: DatabaseSync, port: SessionBeatPort): ProcessBeat[] {
  return port.processBeats(db).map(({ process, ts, completed_pass: completedPass }) => ({ process, ts, ...(typeof completedPass === 'string' ? { completedPass } : {}) }))
}

function cardBeats(db: DatabaseSync, port: SessionBeatPort): ProcessBeat[] {
  return port.lastPer(db, port.BY_CARD, { types: [SESSION_HEARTBEAT], withCard: true }).map(row => ({ process: `${CARD_PROCESS}${row.card_id}`, ts: row.ts }))
}

function windowBeats(db: DatabaseSync, port: SessionBeatPort): ProcessBeat[] {
  return port.lastPer(db, WINDOW_SESSION_KEY, { types: [WINDOW_HEARTBEAT] }).flatMap((row) => {
    const session = row.data?.session
    return session === undefined || session === null ? [] : [{ process: `${WINDOW_PROCESS}${String(session)}`, ts: row.ts }]
  })
}

function recordSessionBeat(db: DatabaseSync, port: SessionBeatPort, event: BusEventDraft): void {
  port.inTransaction(db, () => {
    if (port.appendEvent(db, event))
      port.LEASE_FOLDS[SESSION_HEARTBEAT]!(db, port.storedByKey(db, event.dedupeKey))
  })
}

export function beatRecorderOf(db: DatabaseSync, port: BeatWrites): BeatRecorder {
  return {
    append: event => port.appendEvent(db, event),
    recordBeat: beat => port.recordBeat(db, beat),
  }
}

export function sessionBeatRepositoryOf(db: DatabaseSync, port: SessionBeatPort): SessionBeatRepository {
  return {
    ...beatRecorderOf(db, port),
    recordSessionBeat: event => recordSessionBeat(db, port, event),
    lastHeartbeat: card => cardReadsOf(db, port.busCardReads(db)).lastHeartbeat(card),
    lastProcessBeats: () => latestOfEachProcess([...nodeBeats(db, port), ...cardBeats(db, port), ...windowBeats(db, port)]),
    events: query => port.events(db, query),
  }
}

export function sessionBeatsAt(bus: SessionBeatBus): OpenSessionBeats {
  return (busPath) => {
    const db = bus.openBus(busPath)
    return { ...sessionBeatRepositoryOf(db, bus), close: () => db.close() }
  }
}
