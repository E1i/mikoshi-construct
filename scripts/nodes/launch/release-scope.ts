import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { PackReads } from './filler-card.js'
import { openPackOf } from './filler-card.js'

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

function withTheOpenPack(launches: PackReads, planned: readonly number[]): readonly number[] {
  const pack = planned.length === 0 ? null : openPackOf(launches)
  return pack === null ? planned : [...planned, pack]
}

export function releaseScopeOf(launches: Pick<LaunchRepository, 'cardsOfOpenReleases'> & PackReads, lives: ReadonlyMap<number, { depends: readonly number[] }>): InReleaseScope {
  return scopeAround(withTheOpenPack(launches, launches.cardsOfOpenReleases()), cardId => lives.get(cardId)?.depends ?? [])
}
