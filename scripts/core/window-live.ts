import type { DatabaseSync } from 'node:sqlite'
import { beatsLive } from './cadence.js'
import { EITHER_JOURNAL, events, processBeats } from './events-query.js'
import { PROCESS_ENDED, WINDOW_HEARTBEAT } from './events.js'

export const LOOP_PROCESS = 'miko:'

export function jsonText(text: string): string {
  return JSON.stringify(text).slice(1, -1)
}

export function newestFirst(a: { ts: string }, b: { ts: string }): number {
  return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0
}

function endedSince(db: DatabaseSync, name: string, ts: string): boolean {
  return events(db, { types: [PROCESS_ENDED], valid: true, legacy: EITHER_JOURNAL, from: ts, mentions: jsonText(name) }).some(ended => ended.data?.process === name)
}

export function lastLoopBeats(db: DatabaseSync): { name: string, ts: string }[] {
  return processBeats(db, LOOP_PROCESS).filter(beat => !endedSince(db, beat.process, beat.ts)).map(beat => ({ name: beat.process, ts: beat.ts })).sort(newestFirst)
}

export function windowLive(db: DatabaseSync, nowMs: number, windowEnded: string | null): boolean {
  const after = windowEnded ?? ''
  const lastBeat = events(db, { types: [WINDOW_HEARTBEAT], from: after, newestFirst: true, limit: 2 }).find(beat => beat.ts > after)?.ts ?? null
  return (lastBeat !== null && beatsLive(lastBeat, nowMs)) || lastLoopBeats(db).some(beat => beatsLive(beat.ts, nowMs))
}
