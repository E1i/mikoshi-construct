import type { DatabaseSync } from 'node:sqlite'
import type { BusEventRow, BusLease } from '../core/bus-contract.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { Heartbeat, HeldLease, Judged, LastHeartbeat, LeaseBeat, ProcessBeat, QueueCapacity, SessionMeasure, VitalsReading } from './heartbeat.js'
import { SESSION_BUS } from './composition.js'
import { beatsOfLeaseOn, busSessionPulseOn, heartbeatsOfLeaseOn, lastHeartbeatOn, lastProcessBeatsOn, recordHeartbeatOn, recordProcessHeartbeatOn, runHeartbeatOn, stillSilent as stillSilentOn } from './heartbeat.js'

export * from './heartbeat.js'

export function lastHeartbeat(db: DatabaseSync, card: number): LastHeartbeat | null {
  return lastHeartbeatOn(SESSION_BUS, db, card)
}

export function recordProcessHeartbeat(db: DatabaseSync, ts: string, name: string, capacity?: QueueCapacity, vitalsOf: VitalsReading | null = null): boolean {
  return recordProcessHeartbeatOn(SESSION_BUS, db, ts, name, capacity, vitalsOf)
}

export function lastProcessBeats(db: DatabaseSync): ProcessBeat[] {
  return lastProcessBeatsOn(SESSION_BUS, db)
}

export function stillSilent(db: DatabaseSync): Judged[] {
  return stillSilentOn(SESSION_BUS, db)
}

export function recordHeartbeat(db: DatabaseSync, ts: string, beat: Heartbeat, measure: SessionMeasure): void {
  recordHeartbeatOn(SESSION_BUS, db, ts, beat, measure)
}

export function heartbeatsOfLease(db: DatabaseSync, lease: HeldLease): BusEventRow[] {
  return heartbeatsOfLeaseOn(SESSION_BUS, db, lease)
}

export function beatsOfLease(db: DatabaseSync, lease: HeldLease): LeaseBeat[] {
  return beatsOfLeaseOn(SESSION_BUS, db, lease)
}

export function busSessionPulse(busPath: string, clock: () => Date, measure: SessionMeasure): (lease: BusLease, session: string) => string {
  return busSessionPulseOn(SESSION_BUS, busPath, clock, measure)
}

export function runHeartbeat(client: ClientAdapter, env: NodeJS.ProcessEnv, session: string | undefined, busPath: string, now: () => Date, home?: string, root?: string): number {
  return runHeartbeatOn(SESSION_BUS, client, env, session, busPath, now, home, root)
}
