import { Rejection } from '../../core/events/stored-event.js'
import * as intake from '../../intake/bus-intake.js'
import { launchWaitsOf } from '../../nodes/launch/lane-assign.js'
import { intakeOnFakeStore, intakePortsOnFakeStore } from './bus-fake.js'
import { BusDecisions } from './decisions-on.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from './merge-bench.js'

export const INTAKE_ON_THE_FAKE = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })

export const { busCardEvents } = INTAKE_ON_THE_FAKE

export const busIntakePorts = intakePortsOnFakeStore(INTAKE_ON_THE_FAKE, { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db), Date.now) })
