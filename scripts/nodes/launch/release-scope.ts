import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { PackReads } from './filler-card.js'
import { WEIGHTS_DRIFT_ACTOR } from '../../ci/weights-law.js'
import { FILLER_ACTOR, openCardAdmittedBy } from './filler-card.js'

const ADMITTED_BESIDE_THE_PLAN = [FILLER_ACTOR, WEIGHTS_DRIFT_ACTOR]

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

function withTheBusCards(launches: PackReads, planned: readonly number[]): readonly number[] {
  if (planned.length === 0)
    return planned
  return [...planned, ...ADMITTED_BESIDE_THE_PLAN.flatMap(actor => openCardAdmittedBy(launches, actor) ?? [])]
}

export function releaseScopeOf(launches: Pick<LaunchRepository, 'cardsOfOpenReleases'> & PackReads, lives: ReadonlyMap<number, { depends: readonly number[] }>): InReleaseScope {
  return scopeAround(withTheBusCards(launches, launches.cardsOfOpenReleases()), cardId => lives.get(cardId)?.depends ?? [])
}
