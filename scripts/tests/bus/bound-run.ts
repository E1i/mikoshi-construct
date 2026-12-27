import type { DatabaseSync } from 'node:sqlite'
import type { BusDerived } from '../../core/bus-contract.js'
import type { GitHubPost } from '../../core/pr-status.js'
import type { ReducerPort } from '../../core/repositories/bus-run-repository.js'
import type { GitHub } from '../../ports/github.js'
import type { ComposedTickOn, NetWatchReading } from '../../supervisor/run-process.js'
import type { RunBusOnFakeStore } from './bus-fake.js'
import process from 'node:process'
import { machineProcesses } from '../../core/machine-sessions.js'
import { setStepStatuses } from '../../core/pr-status.js'
import { eventsWakerOf, reducerRecordsOf } from '../../core/repositories/bus-run-repository.js'
import { OsProcessTable, StoredProcessTable } from '../../ports/process-table.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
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
    table: new OsProcessTable(bus.client().processes),
    sampledTable: new StoredProcessTable(machineProcesses()),
    stalledRounds: bus.stalledRounds(db),
    deadEnds: bus.deadEndParts(db),
    spools: () => [],
  }, busPath, clock)
}
