import type { LaunchBinding, LaunchPort, LaunchReads } from '../../core/repositories/launch-repository.js'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { orderDeclarationsAt } from '../../core/order/overlap.js'
import { LaunchMemory, launchRepositoryOf } from '../../core/repositories/launch-repository.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { launchBusOnFakeStore, launchReadsOnFakeStore } from './bus-fake.js'
import { decisionRecordedAfter, inForceDecisions } from './decisions-on.js'
import { contract } from './merge-detection.js'

const FAKE_BUS = launchBusOnFakeStore(Rejection, launchReadsOnFakeStore(Rejection, contract, writtenBeforeHistoryEnds), file => new DatabaseSync(file))

function boundTo(bus: typeof FAKE_BUS): typeof FAKE_BUS & LaunchBinding {
  const port: LaunchPort = { ...bus, inForceDecisions, decisionRecordedAfter, memory: new LaunchMemory(() => orderDeclarationsAt(process.cwd())) }
  return { ...bus, launches: db => launchRepositoryOf(db, port) }
}

export const LAUNCH_BUS = boundTo(FAKE_BUS)

export function launchBusWithArchive(archivedInState: LaunchReads['archivedInState']): typeof LAUNCH_BUS {
  return boundTo({ ...FAKE_BUS, archivedInState })
}

export const LAUNCH_SOURCE = launchSource(LAUNCH_BUS.launches, () => Date.now())
