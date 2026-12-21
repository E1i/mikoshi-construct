import type { GitHubPost } from '../../core/pr-status.js'
import type { GitHub } from '../../ports/github.js'
import type { Poll } from '../../ports/netwatch.js'
import type { CardStanding, ComposedTickOn } from '../../supervisor/run-process.js'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { cardsNobodyHoldsOn } from '../../core/cards-nobody-holds.js'
import * as prs from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { ownerChannelOfBus } from '../../owner/channel.js'
import { decisionsInForceAt, withDecisionsHeldAt } from '../../policy/shards.js'
import { NetWatch, pollLine } from '../../ports/netwatch.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { derivedQueues } from '../../supervisor/derive-queues.js'
import { cardStandingsOn, composeBusTickOn } from '../../supervisor/run-process.js'
import { realRequestTools } from '../../window/window-request-tools.js'
import { WindowRequests } from '../../window/window-requests.js'
import { claudeClient } from '../client/claude-client.js'
import { deadEndEventsOnFakeStore, decisionEventReadsOnFakeStore, eventsStampOnFakeStore, netWatchBusOnFakeStore, openOwnerWaitOnFakeStore, prHistoryOnFakeStore, recutBusOnFakeStore, registerFakeQueueFunctions, runBusOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'
import { decisionsAt, QUEUES, RULES } from './merge-detection.js'

const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const REQUEST_TOOLS_BUS = { ...recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake), ...WINDOW_REQUEST_BUS }
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const PR_HISTORY = prHistoryOnFakeStore(Rejection, prs.all)

export const RUN_BUS_ON_THE_FAKE = runBusOnFakeStore(DatabaseSync, Rejection, STAMP, {
  compose: (db) => {
    registerFakeQueueFunctions(Rejection, db, prs.mergedCards)
    return db
  },
  projections: projectionsOnTheFake,
  cards: cardTransitionsOnTheFake,
  client: () => claudeClient,
  deriveQueues: (db, ts) => derivedQueues(db, ts, { queues: QUEUES, prs, sources: [], mayRequeue: RULES.mayRequeue, decisionsAt, held: (bus, at, work) => withDecisionsHeldAt(bus, new Date(at), work), cardBus: cardBusOnTheFake }),
  deadEndParts: db => ({
    selecting: (card, ts) => selectingNodes(db, ts, [], card),
    events: deadEndEventsOnFakeStore(Rejection, db, {
      cardsOf: cardBusOnTheFake,
      holdsOf: cardBusOnTheFake,
      mergedCards: prs.mergedCards,
      decisionsAt: decisionsInForceAt,
      openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
      nobodyHolds: (at, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(at), heldElsewhere, ignoredActor),
    }),
    relaunchesOnItsAnswer,
  }),
  netWatchOf: (db, gitHub, clock, name) => new NetWatch(NETWATCH_BUS, db, gitHub, clock, name, () => requiredCheckOf(readAttachRecord), PR_HISTORY),
  pollLine: poll => pollLine(poll as Poll),
  windowRequests: (db, busPath, clock, home, repo, env, projections) => new WindowRequests(db, clock, realRequestTools(REQUEST_TOOLS_BUS, db, busPath, repo, env, projections, DECISION_READS), WINDOW_REQUEST_BUS, ownerChannelOfBus(home, busPath)),
})

export type ComposedTickOnTheFake = ComposedTickOn<ReturnType<typeof projectionsOnTheFake>>

export function composeBusTickOnTheFake(db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string): ComposedTickOnTheFake {
  return composeBusTickOn(RUN_BUS_ON_THE_FAKE, db, busPath, gitHub, post, clock, home)
}

export function cardStandingsOnTheFake(db: DatabaseSync): CardStanding[] {
  return cardStandingsOn({ cardReads: cardBusOnTheFake }, db)
}
