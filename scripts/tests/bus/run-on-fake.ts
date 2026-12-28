import type { GitHubPost } from '../../core/pr/pr-status.js'
import type { GitHub } from '../../ports/github.js'
import type { Poll } from '../../ports/netwatch.js'
import type { CardStanding, ComposedTickOn } from '../../supervisor/run-process.js'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import * as prs from '../../core/pr/pr-readings.js'
import { cardStandingsOf } from '../../core/repositories/bus-run-repository.js'
import { roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { sessionBeatsAt } from '../../core/repositories/session-beat-repository.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { ownerChannelOfBus } from '../../owner/channel.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { NetWatch, pollLine } from '../../ports/netwatch.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { derivedQueues } from '../../supervisor/derive-queues.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { claudeClient } from '../client/claude-client.js'
import { watchedOn } from './bound-netwatch.js'
import { composeBusTickOver } from './bound-run.js'
import { deadEndEventsOnFakeStore, decisionEventReadsOnFakeStore, eventsStampOnFakeStore, netWatchBusOnFakeStore, openOwnerWaitOnFakeStore, recutBusOnFakeStore, registerFakeQueueFunctions, runBusOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake, stalledRoundsOnTheFake } from './merge-bench.js'
import { queuePassOnTheFake } from './merge-detection.js'
import { decisionsInForceAt } from './rules-on.js'
import { realRequestTools, WindowRequests } from './window-requests-on.js'

const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const REQUEST_TOOLS_BUS = { ...recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake), ...WINDOW_REQUEST_BUS }
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection, prs.all), recordProcessBeat: recordProcessHeartbeatOn }

export const RUN_BUS_ON_THE_FAKE = runBusOnFakeStore(DatabaseSync, Rejection, STAMP, {
  compose: (db) => {
    registerFakeQueueFunctions(Rejection, db, prs.mergedCards)
    return db
  },
  projections: projectionsOnTheFake,
  sessionBeatsAt,
  stalledRounds: stalledRoundsOnTheFake,
  client: () => claudeClient,
  deriveQueues: (db, ts) => derivedQueues(queuePassOnTheFake(db), ts),
  deadEndParts: db => ({
    decisionCommandOf: cardDecisionCommand,
    selecting: (card, ts) => selectingNodes([], ts, card),
    events: deadEndEventsOnFakeStore(Rejection, db, {
      roundsOf: roundRepositoryOf,
      cardsOf: cardBusOnTheFake,
      holdsOf: cardBusOnTheFake,
      mergedCards: prs.mergedCards,
      decisionsAt: decisionsInForceAt,
      openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
      nobodyHolds: (at, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(at), heldElsewhere, ignoredActor),
    }),
    relaunchesOnItsAnswer,
  }),
  netWatchOf: (db, gitHub, clock, name) => new NetWatch(NETWATCH_BUS, ...watchedOn(NETWATCH_BUS, db), gitHub, clock, name, () => requiredCheckOf(readAttachRecord)),
  pollLine: poll => pollLine(poll as Poll),
  windowRequests: (db, busPath, clock, home, repo, env, projections) => new WindowRequests(db, clock, realRequestTools(REQUEST_TOOLS_BUS, db, busPath, repo, env, projections, DECISION_READS), WINDOW_REQUEST_BUS, ownerChannelOfBus(home, busPath)),
})

export function composeBusTickOnTheFake(db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string): ComposedTickOn {
  return composeBusTickOver(RUN_BUS_ON_THE_FAKE, db, busPath, gitHub, post, clock, home)
}

export function cardStandingsOnTheFake(db: DatabaseSync): CardStanding[] {
  return cardStandingsOf(db, { cardReads: cardBusOnTheFake, pullRequests: prs.all })
}
