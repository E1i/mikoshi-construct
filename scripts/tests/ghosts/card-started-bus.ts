import type { BusEvent } from '../../ports/bus-shapes.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CARD_STARTED } from '../../core/events/events.js'
import { legacyEventOf } from '../../intake/import.js'
import { BusFake } from '../bus/bus-fake.js'

export interface BusFileWriter<Db extends { close: () => void }> {
  readonly open: (busPath: string) => Db
  readonly appendEvent: (db: Db, event: BusEvent) => unknown
}

export interface CardStart {
  cardId: number
  ts: string
  payload: Record<string, unknown>
}

export interface StartedBus {
  file: string
  remove: () => void
}

export function appendToBusFile<Db extends { close: () => void }>(busPath: string, events: readonly BusEvent[], bus: BusFileWriter<Db>): void {
  const db = bus.open(busPath)
  try {
    for (const event of events)
      bus.appendEvent(db, event)
  }
  finally {
    db.close()
  }
}

export function journalInBus<Db extends { close: () => void }>(busPath: string, journal: readonly string[], bus: BusFileWriter<Db>): void {
  appendToBusFile(busPath, journal.map((line, index) => legacyEventOf(line, index + 1)).filter(event => event !== null), bus)
}

function cardStartedEvent(start: CardStart, index: number): BusEvent {
  return { ts: start.ts, type: CARD_STARTED, actor: 'worker:start:window', cardId: start.cardId, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${start.cardId}:${index}`, payload: start.payload, legacy: false }
}

export function busFakeWithCardStarted(starts: readonly CardStart[]): BusFake {
  const bus = new BusFake()
  for (const event of starts.map(cardStartedEvent))
    bus.append(event)
  return bus
}

export function busWithCardStarted(starts: readonly []): StartedBus
export function busWithCardStarted<Db extends { close: () => void }>(starts: readonly CardStart[], bus: BusFileWriter<Db>): StartedBus
export function busWithCardStarted<Db extends { close: () => void }>(starts: readonly CardStart[], bus?: BusFileWriter<Db>): StartedBus {
  const dir = mkdtempSync(path.join(tmpdir(), 'card-started-bus-'))
  const file = path.join(dir, 'bus.db')
  if (bus !== undefined)
    appendToBusFile(file, starts.map(cardStartedEvent), bus)
  return { file, remove: () => rmSync(dir, { recursive: true, force: true }) }
}
