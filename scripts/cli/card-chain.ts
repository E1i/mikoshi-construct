import type { DatabaseSync } from 'node:sqlite'
import type { EventRow } from '../core/events-query.js'
import { admittedCardRow } from '../core/card-bodies.js'
import { byId, latest, ofCard, ofPr } from '../core/events-query.js'
import { CARD_VERIFIED, PR_CLOSED, REVIEW_RECORDED } from '../core/events.js'

const DECISION = /\bD-[1-9]\d*\b/g
const MERGED_FLAGS: readonly unknown[] = [true, 1]

export interface CardChain {
  card: number
  versions: number[]
  decisions: string[]
  verdict: { event: number, verdict: unknown } | null
  proof: number | null
}

function versionsFrom(db: DatabaseSync, latestAdmission: number): number[] {
  const versions: number[] = []
  let current: number | null = latestAdmission
  while (current !== null && !versions.includes(current)) {
    versions.push(current)
    const previous: unknown = byId(db, current)?.data?.prevAdmissionId
    current = typeof previous === 'number' ? previous : null
  }
  return versions
}

function isMerge(event: EventRow): boolean {
  return MERGED_FLAGS.includes(event.data?.merged)
}

function latestMerge(db: DatabaseSync, card: number, prs: readonly number[]): number | null {
  const closings = [...ofCard(db, card, { types: [PR_CLOSED] }), ...prs.flatMap(pr => ofPr(db, pr, { types: [PR_CLOSED] }))]
  const merges = closings.filter(isMerge).map(event => event.id)
  return merges.length === 0 ? null : Math.max(...merges)
}

export function cardChain(db: DatabaseSync, card: number, prs: readonly number[]): CardChain | null {
  const body = admittedCardRow(db, card)
  if (body === null)
    return null
  const review = latest(db, { types: [REVIEW_RECORDED], card })
  return {
    card,
    versions: versionsFrom(db, body.admission_event_id),
    decisions: [...new Set(body.text.match(DECISION) ?? [])],
    verdict: review === null ? null : { event: review.id, verdict: review.data?.verdict },
    proof: latestMerge(db, card, prs) ?? latest(db, { types: [CARD_VERIFIED], card })?.id ?? null,
  }
}
