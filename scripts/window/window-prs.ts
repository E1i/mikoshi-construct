import type { DatabaseSync } from 'node:sqlite'
import type { EventRow } from '../core/events-query.js'
import path from 'node:path'
import { riskOf } from '../../src/card/risk.js'
import { cardStatesAmong, prioritiesAmong } from '../core/card-readings.js'
import { latest } from '../core/events-query.js'
import { CARD_STARTED, PR_OBSERVED } from '../core/events.js'
import { FACTORY_LISTS, FACTORY_NAMED, FACTORY_WORKERS, GENERATED_FILES, RATCHET_FILE } from '../core/factory-paths.js'
import { open } from '../core/pr-readings.js'
import { KNOWN_VIOLATIONS, under } from '../policy/touch-scope.js'
import { ciWord } from '../ports/ci-reading.js'

export const STARTER_ACTOR = 'worker:start:'

export interface PrOnAHead {
  card_id: number
  pr: number | null
  head: string | null
}

export type LowRiskDiff = (files: readonly string[]) => boolean

export const FAST_LANE_FILES = 10
const BUS_CORE_ROOTS: readonly string[] = [path.posix.dirname(FACTORY_NAMED.busQueue), path.posix.dirname(path.posix.dirname(FACTORY_WORKERS.merge)), path.posix.dirname(FACTORY_NAMED.busComposition), ...FACTORY_LISTS.busShared]
const REGISTRIES: readonly string[] = ['declarations', KNOWN_VIOLATIONS, RATCHET_FILE.path, ...Object.values(GENERATED_FILES).map(row => row.path)]
const BUS_CORE_REASON = 'the bus core'
const REGISTRY_REASON = 'a registry the bus or the gate reads'
const NO_DIFF = 'no recorded diff to read the risk from'

export type FastLane = { fast: true } | { fast: false, why: string }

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

export interface WindowPr {
  pr: number
  cardId: number
  head: string | null
  ci: string | null
  cardState: string | null
  priority: string | null
}

export function startedByTheWindow(started: EventRow | null): boolean {
  return started !== null && (started.actor ?? '').startsWith(STARTER_ACTOR) && (started.data?.shift ?? null) === null
}

export function aWindowEdit(db: DatabaseSync, cardId: number): boolean {
  return startedByTheWindow(latest(db, { card: cardId, types: [CARD_STARTED] }))
}

export function observedDiffOn(db: DatabaseSync, pr: number, head: string): string[] | null {
  const data = latest(db, { types: [PR_OBSERVED], pr, head })?.data
  const paths = data?.paths
  if (!Array.isArray(paths) || data?.pathsTruncated === true)
    return null
  return paths.filter((path): path is string => typeof path === 'string')
}

export function windowFastLane(lowRisk: LowRiskDiff): (db: DatabaseSync, row: PrOnAHead) => boolean {
  return (db, row) => {
    if (row.pr === null || row.head === null || !aWindowEdit(db, row.card_id))
      return false
    const diff = observedDiffOn(db, row.pr, row.head)
    return diff !== null && lowRisk(diff)
  }
}

export function windowOpenPrs(db: DatabaseSync): WindowPr[] {
  const prs = open(db).flatMap(pr => pr.card_id !== null && startedByTheWindow(latest(db, { card: pr.card_id, types: [CARD_STARTED] })) ? [{ ...pr, card_id: pr.card_id }] : [])
  const cards = prs.map(pr => pr.card_id)
  const states = cardStatesAmong(db, cards)
  const priorities = prioritiesAmong(db, cards)
  return prs.map(pr => ({ pr: pr.pr, cardId: pr.card_id, head: pr.head, ci: ciWord(pr.ci), cardState: states.get(pr.card_id) ?? null, priority: priorities.get(pr.card_id) ?? null }))
}
