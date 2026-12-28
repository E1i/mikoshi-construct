import type { DatabaseSync } from 'node:sqlite'
import { REVIEW_RECORDED } from '../events/events.js'

export interface LiveVerdictQuery {
  types: readonly string[]
  actorPrefix: string
  exceptActor: string
  legacy: 'either'
  limit: number
}

export interface LiveVerdictBus {
  events: (db: DatabaseSync, query: LiveVerdictQuery) => readonly { id: number }[]
  LIVE_REVIEWER: string
  DRY_RUN_ACTOR: string
}

export function noLiveVerdictLine(bus: Pick<LiveVerdictBus, 'LIVE_REVIEWER'>, worker = 'merge'): string {
  return `no ${REVIEW_RECORDED} written by ${bus.LIVE_REVIEWER}<session> yet; the ${worker} worker switches on after the review worker's first live verdict`
}

export function firstLiveVerdict(bus: LiveVerdictBus, db: DatabaseSync): number | null {
  const [first] = bus.events(db, { types: [REVIEW_RECORDED], actorPrefix: bus.LIVE_REVIEWER, exceptActor: bus.DRY_RUN_ACTOR, legacy: 'either', limit: 1 })
  return first === undefined ? null : first.id
}
