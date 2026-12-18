import type { DatabaseSync } from 'node:sqlite'
import type { OwnerAnswerReads, RequestInvocation } from './window-requests.js'
import { windowRequestBus } from '../supervisor/composition.js'
import { ANSWER_SOURCE, observedHeadsOnTheBus as observedHeadsWith, ownerAnswerReads as ownerAnswerReadsWith, requestFromWindow as requestFromWindowWith, runRequest as runRequestWith, SESSION_VARIABLE } from './window-requests.js'

export type { OwnerAnswerReads } from './window-requests.js'

function observedHeadsOnTheBus(db: DatabaseSync, pr: number): string[] {
  return observedHeadsWith(windowRequestBus(), db, pr)
}

function ownerAnswerReads(db: DatabaseSync): OwnerAnswerReads {
  return ownerAnswerReadsWith(windowRequestBus(), db)
}

function requestFromWindow(db: DatabaseSync, ts: string, session: string, request: Parameters<typeof requestFromWindowWith>[4]): number {
  return requestFromWindowWith(windowRequestBus(), db, ts, session, request)
}

function runRequest(argv: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void, invocation: RequestInvocation | null = null): number {
  return runRequestWith(windowRequestBus(), argv, db, now, session, out, invocation)
}

export { ANSWER_SOURCE, observedHeadsOnTheBus, ownerAnswerReads, requestFromWindow, runRequest, SESSION_VARIABLE }
