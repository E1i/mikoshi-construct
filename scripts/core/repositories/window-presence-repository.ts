import type { DatabaseSync } from 'node:sqlite'
import type { BusInTransaction } from '../ports/bus-contract.js'
import type { RolePort, RoleRepository } from '../session/roles.js'
import type { WindowSign, WindowSignQuery, WindowSigns } from '../session/window-live.js'
import type { BeatRecorder, BeatWrites } from './session-beat-repository.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../card/card-automaton.js'
import { cardBodyLanes, cardsWithTheirLines } from '../card/card-reads.js'
import { WINDOW_HEARTBEAT } from '../events/events.js'
import { roleRepositoryOf } from '../session/roles.js'
import { jsonText, lastLoopBeats, newestFirst } from '../session/window-live.js'
import { beatRecorderOf } from './session-beat-repository.js'

export interface LoopBeat {
  name: string
  ts: string
}

export interface WindowBeat {
  session: string
  ts: string
}

export interface ActivitySince {
  events: number
  cards: number
}

export type WindowBeatQuery = Omit<WindowSignQuery, 'from'> & Partial<Pick<WindowSignQuery, 'from'>>

export interface WindowPresencePort extends BeatWrites {
  inTransaction: BusInTransaction
  events: (db: DatabaseSync, query: WindowBeatQuery) => WindowSign[]
  processBeats: WindowSigns['processBeats']
  eventsSince: (db: DatabaseSync, ts: string) => ActivitySince
  windowActor: string
}

export interface WindowPresenceBus extends WindowPresencePort {
  openBus: (busPath: string) => DatabaseSync
}

export interface WindowPresenceFile extends WindowPresencePort {
  portAt: (busPath: string) => <T>(absent: T, read: (db: DatabaseSync) => T) => T
}

export interface WindowPresenceRepository extends BeatRecorder {
  windowActor: string
  inTransaction: <T>(work: () => T) => T
  loopBeats: () => LoopBeat[]
  windowBeats: (root: string) => WindowBeat[]
  openCardsOf: (who: string) => number[]
  activitySince: (ts: string) => ActivitySince
}

export type OpenWindowPresence = (busPath: string) => WindowPresenceRepository & { close: () => void }

export type ReadWindowPresence = (busPath: string) => <T>(absent: T, read: (presence: WindowPresenceRepository) => T) => T

export type OpenWindowRoles = (busPath: string) => RoleRepository & { close: () => void }

const ENDED_CARDS: ReadonlySet<string> = new Set([MERGED_CARD, CLOSED_CARD, DROPPED_CARD])

function windowBeats(db: DatabaseSync, port: WindowPresencePort, root: string): WindowBeat[] {
  const latest = new Map<string, string>()
  for (const beat of port.events(db, { types: [WINDOW_HEARTBEAT], valid: true, mentions: jsonText(root) })) {
    const session = beat.data?.session
    if (beat.data?.root !== root || session === undefined || session === null)
      continue
    const held = latest.get(String(session))
    if (held === undefined || beat.ts > held)
      latest.set(String(session), beat.ts)
  }
  return [...latest].map(([session, ts]) => ({ session, ts })).sort(newestFirst)
}

function openCardsOf(db: DatabaseSync, who: string): number[] {
  const theirs = new Set(cardBodyLanes(db).filter(body => body.who === who).map(body => body.card_id))
  return cardsWithTheirLines(db).filter(card => theirs.has(card.id) && card.state !== null && !ENDED_CARDS.has(card.state)).map(card => card.id)
}

export function windowPresenceRepositoryOf(db: DatabaseSync, port: WindowPresencePort): WindowPresenceRepository {
  return {
    ...beatRecorderOf(db, port),
    windowActor: port.windowActor,
    inTransaction: work => port.inTransaction(db, work),
    loopBeats: () => lastLoopBeats(db, port),
    windowBeats: root => windowBeats(db, port, root),
    openCardsOf: who => openCardsOf(db, who),
    activitySince: ts => port.eventsSince(db, ts),
  }
}

export function windowPresenceAt(bus: WindowPresenceBus): OpenWindowPresence {
  return (busPath) => {
    const db = bus.openBus(busPath)
    return { ...windowPresenceRepositoryOf(db, bus), close: () => db.close() }
  }
}

export function windowPresenceReadAt(bus: WindowPresenceFile): ReadWindowPresence {
  return busPath => (absent, read) => bus.portAt(busPath)(absent, db => read(windowPresenceRepositoryOf(db, bus)))
}

export function windowRolesAt(bus: RolePort & { open: (busPath: string) => DatabaseSync }): OpenWindowRoles {
  return (busPath) => {
    const db = bus.open(busPath)
    return { ...roleRepositoryOf(db, bus), close: () => db.close() }
  }
}
