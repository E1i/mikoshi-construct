import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { LaunchCatch, NotedHold } from './launch-holds.js'
import { CARD_START_HELD } from '../../core/events/events.js'
import { notedReason, sameNotedHold } from './launch-holds.js'

export interface CardStartHold extends NotedHold { cardId: number }

interface RecordedStartHold {
  id: number
  hold: unknown
  reason: unknown
}

function recordedStartHolds(launches: LaunchRepository): Map<number, RecordedStartHold> {
  const latest = launches.slices().where({ card: 'any' }).slice(CARD_START_HELD, ['hold', 'reason'], 'last-per-card')
  return new Map(latest.map(held => [held.card!, { id: held.id, hold: held.fields.hold ?? null, reason: held.fields.reason ?? null }]))
}

function unchanged(recorded: RecordedStartHold | undefined, held: CardStartHold | undefined): boolean {
  if (recorded === undefined || held === undefined)
    return held === undefined && (recorded === undefined || recorded.hold === null)
  return sameNotedHold(recorded, held)
}

export function recordStartHolds(launches: LaunchRepository, holds: readonly CardStartHold[], stamp: LaunchCatch['stamp']): void {
  const recorded = recordedStartHolds(launches)
  const current = new Map(holds.filter(held => held.hold.kind !== 'none').map(held => [held.cardId, held]))
  for (const cardId of new Set([...recorded.keys(), ...current.keys()])) {
    const [before, held] = [recorded.get(cardId), current.get(cardId)]
    if (unchanged(before, held))
      continue
    const payload = held === undefined ? { hold: null, reason: null } : { hold: held.hold.kind, reason: notedReason(held) }
    launches.append({ ts: stamp.ts, type: CARD_START_HELD, actor: stamp.actor, cardId, pr: null, head: null, dedupeKey: `${CARD_START_HELD}:${cardId}:${before?.id ?? 0}`, payload, legacy: false })
  }
}
