import type { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { EITHER_JOURNAL, events } from './events-query.js'
import { BUS_PULSE, CARD_PULSE, NETWATCH_SKIPPED, NODE_DETECTED, NODE_EQUIVALENCE, PROCESS_HEARTBEAT, REDUCED, SESSION_HEARTBEAT, TASK_RENEWED, WINDOW_HEARTBEAT } from './events.js'

export function parseEverySeconds(raw: string): number {
  if (!/^\d+$/.test(raw) || Number(raw) < 1)
    throw new Error(`--every must be a whole number of seconds of at least 1, got '${raw}'`)
  return Number(raw)
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export type EventsMark = () => string | null

export const EVENTS_STAMP_FILE = 'bus-events.stamp'

export const SERVICE_EVENTS: ReadonlySet<string> = new Set([SESSION_HEARTBEAT, CARD_PULSE, WINDOW_HEARTBEAT, PROCESS_HEARTBEAT, BUS_PULSE, NETWATCH_SKIPPED, REDUCED, NODE_DETECTED, NODE_EQUIVALENCE, TASK_RENEWED])

export function eventsStampOf(busPath: string): string {
  return path.join(path.dirname(busPath), EVENTS_STAMP_FILE)
}

export function readEventsStamp(busPath: string): EventsMark {
  const file = eventsStampOf(busPath)
  return () => {
    try {
      const text = readFileSync(file, 'utf8').trim()
      return text === '' ? null : text
    }
    catch {
      return null
    }
  }
}

export function writeEventsStamp(busPath: string, through: number): void {
  writeFileSync(eventsStampOf(busPath), `${through}\n`)
}

export function wakingEventsNotifier(db: DatabaseSync, notify: (through: number) => void): (through: number) => void {
  let scanned: number | null = null
  return (through) => {
    const since = scanned
    scanned = through
    if (since !== null && events(db, { since, before: through + 1, legacy: EITHER_JOURNAL }).every(event => SERVICE_EVENTS.has(event.type)))
      return
    notify(through)
  }
}
