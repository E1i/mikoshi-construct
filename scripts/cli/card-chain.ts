import type { DatabaseSync } from 'node:sqlite'
import type { BusContract, BusEventRow } from '../core/bus-contract.js'
import { admittedCardRow } from '../core/card-bodies.js'
import { CARD_VERIFIED, PR_CLOSED, REVIEW_RECORDED } from '../core/events.js'

const DECISION = /\bD-[1-9]\d*\b/g
const MERGED_FLAGS: readonly unknown[] = [true, 1]

export interface CardChainBus extends Pick<BusContract, 'byId' | 'latest' | 'ofCard'> {
  ofPr: (db: DatabaseSync, pr: number, query: { types: readonly string[] }) => BusEventRow[]
}

export interface CardChain {
  card: number
  versions: number[]
  decisions: string[]
  verdict: { event: number, verdict: unknown } | null
  proof: number | null
}

function versionsFrom(bus: CardChainBus, db: DatabaseSync, latestAdmission: number): number[] {
  const versions: number[] = []
  let current: number | null = latestAdmission
  while (current !== null && !versions.includes(current)) {
    versions.push(current)
    const previous: unknown = bus.byId(db, current)?.data?.prevAdmissionId
    current = typeof previous === 'number' ? previous : null
  }
  return versions
}

function isMerge(event: BusEventRow): boolean {
  return MERGED_FLAGS.includes(event.data?.merged)
}

function latestMerge(bus: CardChainBus, db: DatabaseSync, card: number, prs: readonly number[]): number | null {
  const closings = [...bus.ofCard(db, card, { types: [PR_CLOSED] }), ...prs.flatMap(pr => bus.ofPr(db, pr, { types: [PR_CLOSED] }))]
  const merges = closings.filter(isMerge).map(event => event.id)
  return merges.length === 0 ? null : Math.max(...merges)
}

export function cardChain(bus: CardChainBus, db: DatabaseSync, card: number, prs: readonly number[]): CardChain | null {
  const body = admittedCardRow(db, card)
  if (body === null)
    return null
  const review = bus.latest(db, { types: [REVIEW_RECORDED], card })
  return {
    card,
    versions: versionsFrom(bus, db, body.admission_event_id),
    decisions: [...new Set(body.text.match(DECISION) ?? [])],
    verdict: review === null ? null : { event: review.id, verdict: review.data?.verdict },
    proof: latestMerge(bus, db, card, prs) ?? bus.latest(db, { types: [CARD_VERIFIED], card })?.id ?? null,
  }
}
