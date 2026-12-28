import type { DatabaseSync } from 'node:sqlite'
import type { DependencySources } from '../card/card-automaton.js'
import type { BusContract, BusEventRow } from '../ports/bus-contract.js'
import type { BriefBus, BriefRepository } from './brief-repository.js'
import type { WindowPullRequests } from './window-watch-repository.js'
import { dependencyReadings, unsatisfiedDependencies } from '../card/card-automaton.js'
import { CARD_ADMITTED, INTAKE_EVENT, INTAKE_MOVE_EVENT } from '../events/events.js'
import { all as pullRequests } from '../pr/pr-readings.js'
import { briefRepositoryOf } from './brief-repository.js'
import { windowPullRequestsOf } from './window-watch-repository.js'

const ADMISSION_SOURCE_TYPES = [INTAKE_EVENT, INTAKE_MOVE_EVENT]

export interface TaskStartRepository extends BriefRepository, WindowPullRequests {
  admissionsNewestFirst: (card: number) => BusEventRow[]
  admissionSources: (keys: readonly string[]) => BusEventRow[]
  launchLeased: (card: number) => boolean
  unsatisfied: (depends: readonly number[]) => number[]
}

export interface TaskStartPort extends BusContract, BriefBus {
  archivedInState: DependencySources['archivedInState']
  legacyHistory: DependencySources['journal']
  leased: string
}

export type OpenTaskStarts = (busPath: string) => TaskStartRepository & { close: () => void }

function admissionSources(db: DatabaseSync, port: TaskStartPort, keys: readonly string[]): BusEventRow[] {
  if (keys.length === 0)
    return []
  const sourceOf = new Map(port.events(db, { types: ADMISSION_SOURCE_TYPES, legacy: true }).map(source => [source.dedupe_key, source]))
  return keys.flatMap(key => sourceOf.get(key) ?? [])
}

export function taskStartRepositoryOf(db: DatabaseSync, port: TaskStartPort): TaskStartRepository {
  return {
    ...briefRepositoryOf(db, port),
    ...windowPullRequestsOf(db, port.latest),
    admissionsNewestFirst: card => port.ofCard(db, card, { types: [CARD_ADMITTED], legacy: false, newestFirst: true }),
    admissionSources: keys => admissionSources(db, port, keys),
    launchLeased: card => port.tasksOfCard(db, card, { queue: 'launch' }).some(task => task.state === port.leased),
    unsatisfied: depends => unsatisfiedDependencies(port, db, dependencyReadings(db, { pullRequests, archivedInState: port.archivedInState, journal: port.legacyHistory }))(depends),
  }
}

export function taskStartsAt(port: TaskStartPort): OpenTaskStarts {
  return (busPath) => {
    const db = port.open(busPath)
    return { ...taskStartRepositoryOf(db, port), close: () => db.close() }
  }
}
