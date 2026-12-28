import path from 'node:path'
import { riskOf } from '../../src/card/risk.js'
import { CARD_STARTED, PR_OBSERVED } from '../core/events/events.js'
import { FACTORY_LISTS, FACTORY_NAMED, FACTORY_WORKERS, GENERATED_FILES, RATCHET_FILE } from '../core/layout/factory-paths.js'
import { KNOWN_VIOLATIONS, under } from '../policy/touch-scope.js'

export const STARTER_ACTOR = 'worker:start:'

export interface PrOnAHead {
  card_id: number
  pr: number | null
  head: string | null
}

export interface RecordedEvent {
  actor: string | null
  data: Readonly<Record<string, unknown>> | null
}

export interface LatestQuery {
  types: readonly string[]
  card?: number
  pr?: number
  head?: string
}

export interface LatestEvents {
  latest: (query: LatestQuery) => RecordedEvent | null
}

export type LowRiskDiff = (files: readonly string[]) => boolean

export type FastLane = { fast: true } | { fast: false, why: string }

export const FAST_LANE_FILES = 10
const BUS_CORE_ROOTS: readonly string[] = [path.posix.dirname(FACTORY_NAMED.busQueue), path.posix.dirname(path.posix.dirname(FACTORY_WORKERS.merge)), path.posix.dirname(FACTORY_NAMED.busComposition), ...FACTORY_LISTS.busShared]
const REGISTRIES: readonly string[] = ['declarations', KNOWN_VIOLATIONS, RATCHET_FILE.path, ...Object.values(GENERATED_FILES).map(row => row.path)]
const BUS_CORE_REASON = 'the bus core'
const REGISTRY_REASON = 'a registry the bus or the gate reads'
const NO_DIFF = 'no recorded diff to read the risk from'

function ordinaryReasonOf(file: string): string | null {
  const risk = riskOf(file)
  if (risk.level === 'R1' || risk.level === 'R2')
    return `${risk.level}, ${risk.why}`
  if (BUS_CORE_ROOTS.some(root => under(file, root)))
    return BUS_CORE_REASON
  return REGISTRIES.some(root => under(file, root)) ? REGISTRY_REASON : null
}

export function fastLaneOf(files: readonly string[]): FastLane {
  if (files.length === 0)
    return { fast: false, why: NO_DIFF }
  if (files.length > FAST_LANE_FILES)
    return { fast: false, why: `${files.length} files, past the bounded scope of ${FAST_LANE_FILES}` }
  const reached = files.flatMap((file) => {
    const why = ordinaryReasonOf(file)
    return why === null ? [] : [`${file}: ${why}`]
  })
  return reached.length === 0 ? { fast: true } : { fast: false, why: reached.join('; ') }
}

export function startedByTheWindow(started: RecordedEvent | null): boolean {
  return started !== null && (started.actor ?? '').startsWith(STARTER_ACTOR) && (started.data?.shift ?? null) === null
}

export function aWindowEdit(events: LatestEvents, cardId: number): boolean {
  return startedByTheWindow(events.latest({ card: cardId, types: [CARD_STARTED] }))
}

export function observedDiffOn(events: LatestEvents, pr: number, head: string): string[] | null {
  const data = events.latest({ types: [PR_OBSERVED], pr, head })?.data
  const paths = data?.paths
  if (!Array.isArray(paths) || data?.pathsTruncated === true)
    return null
  return paths.filter((path): path is string => typeof path === 'string')
}

export function windowFastLane<Bus>(eventsOf: (bus: Bus) => LatestEvents, lowRisk: LowRiskDiff): (bus: Bus, row: PrOnAHead) => boolean {
  return (bus, row) => {
    const events = eventsOf(bus)
    if (row.pr === null || row.head === null || !aWindowEdit(events, row.card_id))
      return false
    const diff = observedDiffOn(events, row.pr, row.head)
    return diff !== null && lowRisk(diff)
  }
}
