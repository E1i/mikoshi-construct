import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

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
