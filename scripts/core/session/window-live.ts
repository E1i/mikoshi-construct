import type { DatabaseSync } from 'node:sqlite'
import type { EitherJournal } from '../card/card-reads.js'
import { PROCESS_ENDED, WINDOW_HEARTBEAT } from '../events/events.js'
import { beatsLive } from './cadence.js'

export const LOOP_PROCESS = 'miko:'
const EITHER_JOURNAL: EitherJournal = 'either'

export interface WindowSignQuery {
  types: readonly string[]
  from: string
  valid?: boolean
  legacy?: EitherJournal
  mentions?: string
  newestFirst?: boolean
  limit?: number
}

export interface WindowSign {
  ts: string
  data: Record<string, unknown> | null
}

export interface WindowSigns {
  events: (db: DatabaseSync, query: WindowSignQuery) => WindowSign[]
  processBeats: (db: DatabaseSync, prefix: string) => { process: string, ts: string }[]
}

export function jsonText(text: string): string {
  return JSON.stringify(text).slice(1, -1)
}

export function newestFirst(a: { ts: string }, b: { ts: string }): number {
  return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0
}

function endedSince(db: DatabaseSync, signs: WindowSigns, name: string, ts: string): boolean {
  return signs.events(db, { types: [PROCESS_ENDED], valid: true, legacy: EITHER_JOURNAL, from: ts, mentions: jsonText(name) }).some(ended => ended.data?.process === name)
}

export function lastLoopBeats(db: DatabaseSync, signs: WindowSigns): { name: string, ts: string }[] {
  return signs.processBeats(db, LOOP_PROCESS).filter(beat => !endedSince(db, signs, beat.process, beat.ts)).map(beat => ({ name: beat.process, ts: beat.ts })).sort(newestFirst)
}

export function windowLive(db: DatabaseSync, nowMs: number, windowEnded: string | null, signs: WindowSigns): boolean {
  const after = windowEnded ?? ''
  const lastBeat = signs.events(db, { types: [WINDOW_HEARTBEAT], from: after, newestFirst: true, limit: 2 }).find(beat => beat.ts > after)?.ts ?? null
  return (lastBeat !== null && beatsLive(lastBeat, nowMs)) || lastLoopBeats(db, signs).some(beat => beatsLive(beat.ts, nowMs))
}
