import type { WindowPullRequests } from '../core/repositories/window-watch-repository.js'
import type { LatestQuery, PrOnAHead, RecordedEvent } from './fast-lane.js'
import { ciWord } from '../ports/ci-reading.js'
import { fastLaneOf, startedByTheWindow, windowFastLane } from './fast-lane.js'

export { startedByTheWindow, STARTER_ACTOR } from './fast-lane.js'

export interface WindowPr {
  pr: number
  cardId: number
  head: string | null
  ci: string | null
  cardState: string | null
  priority: string | null
}

export type LatestOnTheBus<Bus> = (bus: Bus, query: LatestQuery) => RecordedEvent | null

export function fastLaneOnTheBus<Bus>(latest: LatestOnTheBus<Bus>): (bus: Bus, row: PrOnAHead) => boolean {
  return windowFastLane((bus: Bus) => ({ latest: query => latest(bus, query) }), files => fastLaneOf(files).fast)
}

export function windowOpenPrs(pulls: WindowPullRequests): WindowPr[] {
  return pulls.openPullRequests().flatMap(({ started, ci, ...pull }) => startedByTheWindow(started) ? [{ ...pull, ci: ciWord(ci) }] : [])
}
