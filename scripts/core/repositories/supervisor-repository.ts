import type { DatabaseSync } from 'node:sqlite'
import type { EventPayload } from '../events/events.js'
import type { BusEventDraft, BusEventRow, BusIdentityReader, BusJournal, BusReduceCount, BusReduceScope, BusSupervisorDb, BusWaitAsk, BusWatermarkRow } from '../ports/bus-contract.js'
import type { OpenSessionBeats, SessionBeatBus } from './session-beat-repository.js'
import type { OpenWorkers, WorkerBus } from './worker-repository.js'
import { renameSync } from 'node:fs'
import { BUS_HEAL_HELD, BUS_HEALED, MAIN_ADVANCED, MERGE_DONE, RESTARTED } from '../events/events.js'
import { sessionBeatsAt } from './session-beat-repository.js'
import { workersAt } from './worker-repository.js'

const SUPERVISOR_ACTOR = 'policy'
const BROKEN_SHOWN = 20
const EVERY_EVENT = Number.MAX_SAFE_INTEGER

export interface MainAdvance {
  id: number
  sha: string
}

export interface HeldRepair {
  failure: string
  backup: string | null
}

export interface SupervisorPort extends Pick<BusSupervisorDb<unknown>, 'appendEvent' | 'lastIdOfEither' | 'openOwnerWait' | 'ownerAnswerLift'> {
  EITHER_JOURNAL: BusJournal
  latest: (db: DatabaseSync, query: { types: readonly string[], legacy: BusJournal }) => { id: number } | null
  events: (db: DatabaseSync, query: { types: readonly string[], since: number, legacy: BusJournal }) => readonly BusEventRow[]
  retiringPids: (db: DatabaseSync) => ReadonlySet<number>
  openDrain: (db: DatabaseSync, ts: string, sha: string, until: string, node: string, from?: string | null) => void
  closeDrain: (db: DatabaseSync, ts: string, sha: string, node: string) => void
  queueHeldByGeneration: (db: DatabaseSync, kind: string, generation: string, identityOf: BusIdentityReader) => boolean
  reduceProjections: (db: DatabaseSync, scope: BusReduceScope) => BusReduceCount
  shadowProblems: (db: DatabaseSync) => string[]
}

export interface SupervisorRepository {
  append: (event: BusEventDraft) => boolean
  shadowProblems: () => string[]
  lastMainAdvance: () => number
  mainAdvancedSince: (afterId: number) => MainAdvance[]
  lastMerge: () => number
  retiringPids: () => ReadonlySet<number>
  queueHeldByGeneration: (kind: string, generation: string, identityOf: BusIdentityReader) => boolean
  openDrain: (ts: string, sha: string, until: string, node: string, from: string) => void
  closeDrain: (ts: string, sha: string, node: string) => void
  reduce: (scope: BusReduceScope) => BusReduceCount
  recordStart: (ts: string, sha: string) => void
  recordRepair: (ts: string, repair: EventPayload<typeof BUS_HEALED>) => void
  recordHeldRepair: (ts: string, held: HeldRepair, ask: BusWaitAsk) => void
}

export interface Closing {
  close: () => void
}

export type OpenSupervisor = (busPath: string) => SupervisorRepository & Closing

export interface SupervisorOpeners {
  openSupervisor: OpenSupervisor
  openWorkers: OpenWorkers
  openBeats: OpenSessionBeats
}

export type BusFilePort = Pick<BusSupervisorDb<unknown>, 'openReadOnly' | 'openExisting' | 'eventRowsUnindexed' | 'duplicateKeyUnindexed' | 'lastEventIdUnindexed' | 'watermarkRows'>

export interface BusFileCopying {
  copy: (source: string, target: string) => Promise<void>
  unreadableReason: (copy: string) => Promise<string | null>
}

export interface BusFileCheck extends Closing {
  integrity: () => string[]
  eventRows: (throughId?: number) => Iterable<Readonly<Record<string, unknown>>>
  duplicateKey: () => string | null
  lastEventId: () => number
  reducedThrough: () => number
  watermarks: () => BusWatermarkRow[]
}

export interface LiveBusFile extends BusFileCheck {
  records: SupervisorRepository
  reindexEvents: () => void
  vacuum: () => void
}

export interface BusFile {
  busPath: string
  open: () => LiveBusFile
  check: (copy: string) => BusFileCheck
  copyInto: (target: string) => Promise<void>
  unreadableReason: (copy: string) => Promise<string | null>
  putInPlace: (copy: string, target: string) => void
}

function mainAdvancedSince(db: DatabaseSync, port: SupervisorPort, afterId: number): MainAdvance[] {
  return port.events(db, { types: [MAIN_ADVANCED], since: afterId, legacy: port.EITHER_JOURNAL }).flatMap(row => typeof row.data?.sha === 'string' ? [{ id: row.id, sha: row.data.sha }] : [])
}

export function supervisorRepositoryOf(db: DatabaseSync, port: SupervisorPort): SupervisorRepository {
  const record = (ts: string, type: string, key: string, payload: unknown): boolean =>
    port.appendEvent(db, { ts, type, actor: SUPERVISOR_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false })
  return {
    append: event => port.appendEvent(db, event),
    shadowProblems: () => port.shadowProblems(db),
    lastMainAdvance: () => port.latest(db, { types: [MAIN_ADVANCED], legacy: port.EITHER_JOURNAL })?.id ?? 0,
    mainAdvancedSince: afterId => mainAdvancedSince(db, port, afterId),
    lastMerge: () => port.lastIdOfEither(db, [MERGE_DONE]),
    retiringPids: () => port.retiringPids(db),
    queueHeldByGeneration: (kind, generation, identityOf) => port.queueHeldByGeneration(db, kind, generation, identityOf),
    openDrain: (ts, sha, until, node, from) => port.openDrain(db, ts, sha, until, node, from),
    closeDrain: (ts, sha, node) => port.closeDrain(db, ts, sha, node),
    reduce: scope => port.reduceProjections(db, scope),
    recordStart: (ts, sha) => void record(ts, RESTARTED, sha, { sha }),
    recordRepair: (ts, repair) => {
      record(ts, BUS_HEALED, ts, repair)
      port.reduceProjections(db, 'pending')
    },
    recordHeldRepair: (ts, { failure, backup }, ask) => {
      record(ts, BUS_HEAL_HELD, ts, { failure, backup })
      port.openOwnerWait(db, ts, SUPERVISOR_ACTOR, { ...ask, lift: port.ownerAnswerLift })
    },
  }
}

export function supervisorAt(bus: SupervisorPort & Pick<WorkerBus, 'openBus'>): OpenSupervisor {
  return (busPath) => {
    const db = bus.openBus(busPath)
    return { ...supervisorRepositoryOf(db, bus), close: () => db.close() }
  }
}

export function supervisorOpenersOf(bus: SupervisorPort & WorkerBus & { heartbeats: SessionBeatBus }): SupervisorOpeners {
  return { openSupervisor: supervisorAt(bus), openWorkers: workersAt(bus), openBeats: sessionBeatsAt(bus.heartbeats) }
}

export function withOpened<Opened extends Closing, Answer>(open: (busPath: string) => Opened, busPath: string, read: (opened: Opened) => Answer): Answer {
  const opened = open(busPath)
  try {
    return read(opened)
  }
  finally {
    opened.close()
  }
}

function busFileCheckOf(db: DatabaseSync, port: BusFilePort): BusFileCheck {
  return {
    integrity: () => (db.prepare(`PRAGMA integrity_check(${BROKEN_SHOWN})`).all() as { integrity_check: string }[]).map(row => row.integrity_check),
    eventRows: (throughId = EVERY_EVENT) => port.eventRowsUnindexed(db, throughId),
    duplicateKey: () => port.duplicateKeyUnindexed(db),
    lastEventId: () => port.lastEventIdUnindexed(db),
    reducedThrough: () => Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version),
    watermarks: () => port.watermarkRows(db),
    close: () => {
      if (db.isOpen)
        db.close()
    },
  }
}

export function busFileOf(busPath: string, port: BusFilePort & SupervisorPort, copying: BusFileCopying): BusFile {
  return {
    busPath,
    open: () => {
      const db = port.openExisting(busPath)
      return { ...busFileCheckOf(db, port), records: supervisorRepositoryOf(db, port), reindexEvents: () => db.exec('REINDEX events'), vacuum: () => db.exec('VACUUM') }
    },
    check: copy => busFileCheckOf(port.openReadOnly(copy), port),
    copyInto: target => copying.copy(busPath, target),
    unreadableReason: copy => copying.unreadableReason(copy),
    putInPlace: (copy, target) => renameSync(copy, target),
  }
}
