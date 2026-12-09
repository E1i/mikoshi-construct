import type { DatabaseSync } from 'node:sqlite'
import { OPEN_PLAN } from '../../core/events.js'
import { releases } from '../../core/plan-readings.js'

export interface ScopedCard {
  cardId: number
}

export type InReleaseScope = (card: ScopedCard) => boolean

export interface LaunchRow extends ScopedCard {
  started: boolean
}

export function launchReads(inScope: InReleaseScope, row: LaunchRow): boolean {
  return row.started || inScope(row)
}

export function scopeAround(planned: readonly number[], dependsOf: (cardId: number) => readonly number[]): InReleaseScope {
  if (planned.length === 0)
    return () => true
  const scope = new Set<number>()
  const pending = [...planned]
  while (pending.length > 0) {
    const cardId = pending.pop()!
    if (scope.has(cardId))
      continue
    scope.add(cardId)
    pending.push(...dependsOf(cardId))
  }
  return card => scope.has(card.cardId)
}

export function releaseScopeOf(db: DatabaseSync, lives: ReadonlyMap<number, { depends: readonly number[] }>): InReleaseScope {
  return scopeAround(releases.ofPlansIn(db, OPEN_PLAN).map(member => member.card), cardId => lives.get(cardId)?.depends ?? [])
}
