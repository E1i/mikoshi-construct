import type { UnsatisfiedDependencies } from '../../core/card/card-automaton.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { CardLife } from './card-lives.js'
import type { LaunchCatch } from './launch-holds.js'
import { BUS_REQUEST_COMMAND } from '../../core/command-registry/owner-commands.js'
import { BOARD_ALARM, CARD_ADMITTED } from '../../core/events/events.js'

export const DEPENDENCY_DROPPED = 'dependency_dropped'
export const DEPENDENCY_ABSENT = 'dependency_absent'

type DependencyAlarm = typeof DEPENDENCY_DROPPED | typeof DEPENDENCY_ABSENT
type Dependent = Pick<CardLife, 'cardId' | 'depends'>

export interface DependencyStandings {
  dropped: ReadonlySet<number>
  unsatisfied: UnsatisfiedDependencies
}

export function droppedDependencyWaitText(cardId: number, dropped: number): string {
  return `card #${cardId} depends on #${dropped}, which is dropped, so #${cardId} can never launch and every lane chain leaves it: amend its depends to the card that replaces #${dropped}, or drop #${cardId}`
}

export function absentDependencyWaitText(cardId: number, absent: number): string {
  return `card #${cardId} depends on #${absent}, which the bus holds no card for, so #${cardId} cannot launch: take it out with ${BUS_REQUEST_COMMAND} amend --card ${cardId} --depends -#${absent}, or admit #${absent}`
}

const ALARM_TEXT: Record<DependencyAlarm, (cardId: number, parent: number) => string> = {
  [DEPENDENCY_DROPPED]: droppedDependencyWaitText,
  [DEPENDENCY_ABSENT]: absentDependencyWaitText,
}

function raise(launches: LaunchRepository, reason: DependencyAlarm, cardId: number, parent: number, stamp: LaunchCatch['stamp']): void {
  launches.append({ ts: stamp.ts, type: BOARD_ALARM, actor: stamp.actor, cardId, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${reason}:${cardId}:${parent}`, payload: { reason, detail: ALARM_TEXT[reason](cardId, parent) }, legacy: false })
}

function waitOnDroppedDependencies(launches: LaunchRepository, queued: readonly Dependent[], dropped: ReadonlySet<number>, stamp: LaunchCatch['stamp']): void {
  for (const life of queued) {
    for (const parent of life.depends.filter(each => dropped.has(each)))
      raise(launches, DEPENDENCY_DROPPED, life.cardId, parent, stamp)
  }
}

function neverAdmitted(launches: LaunchRepository, cardId: number): boolean {
  return launches.events({ types: [CARD_ADMITTED], card: cardId, legacy: 'either', limit: 1 }).length === 0
}

function waitOnAbsentDependencies(launches: LaunchRepository, queued: readonly Dependent[], { dropped, unsatisfied }: DependencyStandings, stamp: LaunchCatch['stamp']): void {
  for (const life of queued) {
    for (const parent of unsatisfied(life.depends).filter(each => !dropped.has(each) && neverAdmitted(launches, each)))
      raise(launches, DEPENDENCY_ABSENT, life.cardId, parent, stamp)
  }
}

export function waitOnNeverMergingDependencies(launches: LaunchRepository, queued: readonly Dependent[], standings: DependencyStandings, stamp: LaunchCatch['stamp']): void {
  waitOnDroppedDependencies(launches, queued, standings.dropped, stamp)
  waitOnAbsentDependencies(launches, queued, standings, stamp)
}
