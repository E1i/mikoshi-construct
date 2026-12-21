import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions, BusHeavyRun, BusLease, BusLeaseHolders, BusQueueName } from '../core/bus-contract.js'
import { SILENT_MS } from './liveness-sites.js'

type Lease = BusLease<BusQueueName>

export type SlotBus = Pick<BusLeaseHolders, 'expireLeases' | 'leaseWhileFree' | 'renewLease' | 'completeTask' | 'isStaleLease' | 'renewMs'>

export const SLOTS = { quality: 2, vitest: 2, review: 3, answer: 3, merge: 1, update: 1, close: 1, launch: 3, witness: 2 } as const
export type SlotKind = keyof typeof SLOTS
export const SLOTS_VARIABLE_PREFIX = 'CONSTRUCT_BUS_SLOTS_'
export const SLOT_POLL_MS = 5_000
export const PREFIX = '[bus:slot] '

const POSITIVE_DECIMAL = /^[1-9]\d*$/

export function slotsVariable(kind: SlotKind): string {
  return `${SLOTS_VARIABLE_PREFIX}${kind.toUpperCase()}`
}

export function slotsOf(kind: SlotKind, env: NodeJS.ProcessEnv): number {
  const variable = slotsVariable(kind)
  const given = env[variable]
  if (given === undefined || given === '')
    return SLOTS[kind]
  if (!POSITIVE_DECIMAL.test(given))
    throw new Error(`${variable} is not a positive integer: ${given}`)
  return Number(given)
}

export interface HeavyRunParts {
  bus: SlotBus
  db: DatabaseSync
  cards: BusCardTransitions
  clock: () => Date
  session: string
  slots: number
  pause: (ms: number) => Promise<unknown>
  announce: (line: string) => void
}

export interface HeavyRunCall {
  kind: BusHeavyRun
  cardId: number
  command: () => Promise<number>
}

export class SlotScheduler {
  readonly actor: string

  constructor(private readonly parts: HeavyRunParts) {
    this.actor = `worker:slot:${parts.session}`
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  tryTake(kind: BusHeavyRun, cardId: number): Lease | null {
    const { bus, db, cards, session, slots } = this.parts
    bus.expireLeases(db, cards, this.ts(), SILENT_MS)
    return bus.leaseWhileFree(db, this.ts(), { queue: kind, cardId, generation: session }, this.actor, slots)
  }

  async take(kind: BusHeavyRun, cardId: number): Promise<Lease> {
    let announced = false
    for (;;) {
      const lease = this.tryTake(kind, cardId)
      if (lease !== null)
        return lease
      if (!announced)
        this.parts.announce(`${PREFIX}every ${kind} slot (${this.parts.slots}) is leased; waiting for one`)
      announced = true
      await this.parts.pause(SLOT_POLL_MS)
    }
  }

  release(lease: Lease): void {
    try {
      this.parts.bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [])
    }
    catch (error) {
      if (!this.parts.bus.isStaleLease(error))
        throw error
      this.parts.announce(`${PREFIX}${lease.taskKey}: the lease lapsed while the command ran; the slot was already given back`)
    }
  }

  async run(call: HeavyRunCall): Promise<number> {
    const lease = await this.take(call.kind, call.cardId)
    const heartbeat = setInterval(() => {
      try {
        this.parts.bus.renewLease(this.parts.db, this.ts(), lease)
      }
      catch (error) {
        if (this.parts.bus.isStaleLease(error))
          clearInterval(heartbeat)
        else
          this.parts.announce(`${PREFIX}${lease.taskKey}: the lease was not renewed this beat, the heartbeat keeps running: ${error instanceof Error ? error.message : String(error)}`)
      }
    }, this.parts.bus.renewMs)
    try {
      return await call.command()
    }
    finally {
      clearInterval(heartbeat)
      this.release(lease)
    }
  }
}
