import type { OwnerAnswerReads, RequestInvocation } from './window-requests.js'
import { windowRequestBus } from '../supervisor/composition.js'
import { ANSWER_SOURCE, ownerAnswerReads as ownerAnswerReadsWith, requestFromWindow as requestFromWindowWith, requestRepositoryOver, runRequest as runRequestWith, SESSION_VARIABLE } from './window-requests.js'

export type { OwnerAnswerReads } from './window-requests.js'

const windowRequestsOfTheBus = requestRepositoryOver(windowRequestBus())

type BusConnection = Parameters<typeof windowRequestsOfTheBus>[0]

function observedHeadsOnTheBus(db: BusConnection, pr: number): string[] {
  return windowRequestsOfTheBus(db).observedHeadsOf(pr)
}

function ownerAnswerReads(db: BusConnection): OwnerAnswerReads {
  return ownerAnswerReadsWith(windowRequestsOfTheBus(db))
}

function requestFromWindow(db: BusConnection, ts: string, session: string, request: Parameters<typeof requestFromWindowWith>[3]): number {
  return requestFromWindowWith(windowRequestsOfTheBus(db), ts, session, request)
}

function runRequest(argv: readonly string[], db: BusConnection, now: Date, session: string, out: (line: string) => void, invocation: RequestInvocation | null = null): number {
  return runRequestWith(windowRequestsOfTheBus(db), argv, now, session, out, invocation)
}

export { ANSWER_SOURCE, observedHeadsOnTheBus, ownerAnswerReads, requestFromWindow, runRequest, SESSION_VARIABLE }
