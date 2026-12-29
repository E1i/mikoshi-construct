import type { MutationsRun } from '../../presets/index.js'
import type { Lore } from '../../ui/lore/index.js'
import type { BusDb } from '../cost/bus.js'
import type { BoardPort, EventRow } from './index.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CARD_ADMITTED, MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED } from '../../../scripts/core/events/events.js'
import { ATTACH_RECORD_FILE, MANIFEST_FILE, mutationsOf } from '../../manifest.js'
import { readOnlyBus } from '../cost/bus.js'

export type { MutationsRun }

export const FILLER_CARD_SOURCE = 'filler'
export const ENDED_PACK_STATES: readonly string[] = ['merged', 'closed', 'dropped']
const WEEK_MS = 7 * 24 * 60 * 60_000
const MODULE_OF_THE_PACK = /^creates: scripts\/tests\/mutations\/([^,\n]+)-\d+\.test\.ts(?:,|$)/m
const MUTATION_EVENTS = [MUTATION_SURVIVED, MUTATION_UNCHECKED, MUTATION_KILLED, MUTATION_GONE]
const CLOSING_EVENTS: readonly string[] = [MUTATION_KILLED, MUTATION_GONE]
const RUN_BEFORE_EVERY_OTHER = 0

export interface PackInWork {
  card: number
  module: string | null
}

export interface BoardFiller {
  pack: PackInWork | null
  open: number
  openAWeekAgo: number
  opened: number
  closed: number
}

interface Standing {
  open: boolean
  run: number
}

export type FillerReads = Pick<BoardPort, 'busReads' | 'cardsWithTheirLines'>

function mutationIdOfEvent({ type, dedupe_key: key, data }: EventRow): string | null {
  const id = CLOSING_EVENTS.includes(type) ? data?.id : key.split(':').at(-1)
  return typeof id === 'string' ? id : null
}

function standingAfter({ type, data }: EventRow, before: Standing | undefined): Standing | undefined {
  const run = typeof data?.run === 'number' ? data.run : RUN_BEFORE_EVERY_OTHER
  const closes = CLOSING_EVENTS.includes(type)
  const saysNothingNew = before === undefined ? closes : run < before.run || (type === MUTATION_UNCHECKED && before.open)
  return saysNothingNew ? before : { open: type === MUTATION_SURVIVED, run }
}

function trendOf(events: readonly EventRow[], weekAgo: number): Omit<BoardFiller, 'pack'> {
  const standings = new Map<string, Standing>()
  const trend = { open: 0, openAWeekAgo: 0, opened: 0, closed: 0 }
  for (const event of events) {
    const id = mutationIdOfEvent(event)
    const before = id === null ? undefined : standings.get(id)
    const after = id === null ? undefined : standingAfter(event, before)
    if (id === null || after === undefined)
      continue
    standings.set(id, after)
    const moved = Number(after.open) - Number(before?.open ?? false)
    const inTheWeek = Date.parse(event.ts) > weekAgo
    trend.open += moved
    trend.openAWeekAgo += inTheWeek ? 0 : moved
    trend.opened += inTheWeek && moved > 0 ? 1 : 0
    trend.closed += inTheWeek && moved < 0 ? 1 : 0
  }
  return trend
}

function packInWork(db: BusDb, reads: FillerReads): PackInWork | null {
  const last = reads.busReads(db).events({ types: [CARD_ADMITTED], withCard: true }).filter(({ data }) => data?.source === FILLER_CARD_SOURCE).at(-1)
  if (last === undefined)
    return null
  const state = reads.cardsWithTheirLines(db).find(({ id }) => id === last.card_id)?.state ?? null
  return state !== null && ENDED_PACK_STATES.includes(state) ? null : { card: last.card_id!, module: MODULE_OF_THE_PACK.exec(String(last.data?.text ?? ''))?.[1] ?? null }
}

export function fillerOf(db: BusDb, now: Date, reads: FillerReads): BoardFiller | null {
  const events = reads.busReads(db).events({ types: MUTATION_EVENTS, valid: true })
  const pack = packInWork(db, reads)
  return events.length === 0 && pack === null ? null : { pack, ...trendOf(events, now.getTime() - WEEK_MS) }
}

export function fillerAt(file: string, now: Date, reads: FillerReads): BoardFiller | null {
  try {
    return readOnlyBus(file, db => fillerOf(db, now, reads))
  }
  catch {
    return null
  }
}

function recordWithMutations(dir: string, file: string): { mutations?: unknown } | null {
  try {
    const record = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { mutations?: unknown } | null
    return record?.mutations === undefined ? null : record
  }
  catch {
    return null
  }
}

export function mutationsRunAt(dir: string): MutationsRun {
  return mutationsOf(recordWithMutations(dir, MANIFEST_FILE) ?? recordWithMutations(dir, ATTACH_RECORD_FILE)).run
}

export function fillerLines(lore: Lore, filler: BoardFiller | null): string[] {
  return filler === null ? [] : [lore.boardFillerLine(filler.pack, filler)]
}
