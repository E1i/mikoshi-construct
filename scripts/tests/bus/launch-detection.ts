import { DatabaseSync } from 'node:sqlite'
import { writtenBeforeHistoryEnds } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { launchBusOnFakeStore, launchReadsOnFakeStore } from './bus-fake.js'
import { contract } from './merge-detection.js'

export const LAUNCH_BUS = launchBusOnFakeStore(Rejection, launchReadsOnFakeStore(Rejection, contract, writtenBeforeHistoryEnds), file => new DatabaseSync(file))

export const LAUNCH_SOURCE = launchSource(LAUNCH_BUS)
