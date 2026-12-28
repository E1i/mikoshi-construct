import type { DatabaseSync } from 'node:sqlite'
import type { BusDerived } from '../../core/ports/bus-contract.js'
import type { GitHubPost } from '../../core/pr/pr-status.js'
import type { ReducerPort } from '../../core/repositories/bus-run-repository.js'
import type { GitHub } from '../../ports/github.js'
import type { ComposedTickOn, NetWatchReading } from '../../supervisor/run-process.js'
import type { RunBusOnFakeStore } from './bus-fake.js'
import process from 'node:process'
import { setStepStatuses } from '../../core/pr/pr-status.js'
import { eventsWakerOf, reducerRecordsOf } from '../../core/repositories/bus-run-repository.js'
import { ownerChannelOfBus, unreadWordsOf } from '../../owner/channel.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { tickTables } from '../../supervisor/machine-table.js'
import { ReducerPass } from '../../supervisor/reducer-loop.js'
import { BusTickOn, composeBusTickOn, composeReducerPassOn } from '../../supervisor/run-process.js'

export interface TickBus<P> {
  supervisor: ReducerPort<P>
  compose: (db: DatabaseSync) => unknown
  deriveQueues: (db: DatabaseSync, ts: string) => BusDerived
}

type TickSteps = ConstructorParameters<typeof BusTickOn> extends [unknown, unknown, unknown, unknown, ...infer Steps] ? Steps : never

export function busTickOver<P>(bus: TickBus<P>, db: DatabaseSync, projections: P, netWatch: NetWatchReading, clock: () => Date, requests: () => void = () => {}, ...steps: TickSteps): BusTickOn {
  bus.compose(db)
  return new BusTickOn(ts => bus.deriveQueues(db, ts), new ReducerPass(reducerRecordsOf(db, bus.supervisor, projections), clock, requests), netWatch, clock, ...steps)
}

export function composeBusTickOver(bus: RunBusOnFakeStore, db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string): ComposedTickOn {
  bus.compose(db)
  const projections = bus.projections()
  const requests = bus.windowRequests(db, busPath, clock, home, process.cwd(), process.env, projections)
  return composeBusTickOn({
    reducer: composeReducerPassOn({ records: reducerRecordsOf(db, bus.supervisor, projections), waker: eventsWakerOf(db, bus.supervisor), requests }, busPath, clock, console.log, 0),
    netWatch: bus.netWatchOf(db, gitHub, clock, RUN_SCRIPT),
    deriveQueues: ts => bus.deriveQueues(db, ts),
    setStatuses: () => setStepStatuses(bus.statusBus, db, post, clock),
    ...tickTables(bus.client()),
    stalledRounds: bus.stalledRounds(db),
    deadEnds: bus.deadEndParts(db),
    spools: () => [],
    unreadWords: now => unreadWordsOf(ownerChannelOfBus(home, busPath), now),
  }, busPath, clock)
}
