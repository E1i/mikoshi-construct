import os from 'node:os'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { ownerChannelOfBus } from './channel.js'

type OpenedBus = ReturnType<typeof BUS_CONTRACT.open>

export interface OwnerShellPorts<Answers, Requests> {
  answersOf: (db: OpenedBus) => Answers
  requestsOf: (db: OpenedBus) => Requests
}

export interface OwnerShellBus<Answers, Requests> {
  answers: Answers
  requests: Requests
}

export function withOwnerShellBus<Answers, Requests>({ answersOf, requestsOf }: OwnerShellPorts<Answers, Requests>, run: (bus: OwnerShellBus<Answers, Requests>, channel: string) => number, busPath: string = defaultBusPath()): number {
  const db = BUS_CONTRACT.open(busPath)
  try {
    return run({ answers: answersOf(db), requests: requestsOf(db) }, ownerChannelOfBus(os.homedir(), busPath))
  }
  finally {
    db.close()
  }
}
