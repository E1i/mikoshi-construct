import type { CardReads } from '../../core/card/card-reads.js'
import type { BusAfterFailure, BusEventDraft, BusFailure, BusLease } from '../../core/ports/bus-contract.js'
import type { ChainRepository } from '../../core/repositories/chain-repository.js'
import type { ChainRow, ChainState } from '../../core/session/chain.js'
import type { Role } from '../../core/session/roles.js'
import type { reviewCandidates } from '../../supervisor/derive-queues.js'
import type { ProcessControl } from './chain-process.js'
import { CLOSED_CARD, DROPPED_CARD, RUNNING_CARD } from '../../core/card/card-automaton.js'
import { CARD_STOPPED, POLICY_DENIED } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { chainProcess, stopChain } from './chain-process.js'

export type RestartReason = 'no_chain' | 'chain_current' | 'chain_dead' | 'launch_off' | 'stop_failed'
export type RestartWait = 'not_at_boundary'

export type RestartOutcome
  = | { kind: 'handed', taskKey: string, dir: string, cardId: number, cardStopped: boolean }
    | { kind: 'waiting', taskKey: string, dir: string, why: RestartWait }
    | { kind: 'denied', taskKey: string, reason: RestartReason, detail: string, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }

export interface DeadChain {
  dir: string
  cardId: number
  state: 'stopped' | 'fault'
}

export type Lease = BusLease<ReturnType<typeof reviewCandidates>[number]['queue']>

export interface RestartTasks {
  assertHeld: (lease: Lease) => void
  complete: (ts: string, lease: Lease, outcome: BusEventDraft[]) => void
  fail: (ts: string, lease: Lease, failure: BusFailure, context: BusEventDraft[]) => BusAfterFailure
  release: (ts: string, lease: Lease, reason: string) => void
  inTransaction: <T>(work: () => T) => T
  isStaleLease: (error: unknown) => boolean
}

export interface RestartParts {
  chains: ChainRepository
  cards: Pick<CardReads, 'cardStatesAmong'>
  tasks: RestartTasks
  processes: ProcessControl
  launchSwitchedOn: () => boolean
  clock: () => Date
}

export function relaunchKey(role: Role): string {
  return `relaunch:${role}`
}

const WITHDRAWN_REASONS: ReadonlySet<RestartReason> = new Set(['no_chain', 'chain_current', 'chain_dead', 'launch_off'])

const ENDED_CARD_STATES: readonly (string | null | undefined)[] = [CLOSED_CARD, DROPPED_CARD]

function unstoppedChains(chains: ChainRepository): ChainRow[] {
  return chains.dirsOnTheBus().flatMap((dir) => {
    const chain = chains.ofDir(dir)
    return chain === undefined || chain.state === 'stopped' ? [] : [chain]
  })
}

export class RestartExecutor {
  constructor(private readonly parts: RestartParts) {}

  private get tasks(): RestartTasks {
    return this.parts.tasks
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  restart(lease: Lease): RestartOutcome {
    try {
      this.tasks.assertHeld(lease)
      const to = lease.head!
      const chain = this.parts.chains.ofCard(lease.cardId)
      if (chain === undefined)
        return this.denied(lease, 'no_chain', `no chain of card #${lease.cardId} is on the bus`)
      if (chain.state !== 'stopped' && this.processGone(chain))
        return this.dead(lease, chain)
      if (chain.sha === to && chain.state !== 'fault')
        return this.denied(lease, 'chain_current', `the chain in ${chain.dir} already runs on ${to}`)
      if (chain.boundary === 0)
        return this.waiting(lease, chain, 'not_at_boundary')
      return this.handed(lease, chain, true)
    }
    catch (error) {
      if (this.tasks.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  deadChains(actor: string): DeadChain[] {
    const found: DeadChain[] = []
    for (const chain of unstoppedChains(this.parts.chains)) {
      if (!this.processGone(chain))
        continue
      const state = this.cardEnded(chain.card_id) ? 'stopped' : 'fault'
      if (state === chain.state)
        continue
      this.observeAs(actor, chain, state)
      found.push({ dir: chain.dir, cardId: chain.card_id, state })
    }
    return found
  }

  private cardStateOf(cardId: number): string | null | undefined {
    return this.parts.cards.cardStatesAmong([cardId]).get(cardId)
  }

  private processGone(chain: ChainRow): boolean {
    const found = chainProcess(chain, this.parts.processes)
    return found === 'gone' || (found === 'foreign' && chain.leader !== null)
  }

  private cardEnded(cardId: number): boolean {
    return ENDED_CARD_STATES.includes(this.cardStateOf(cardId))
  }

  private dead(lease: Lease, chain: ChainRow): RestartOutcome {
    const gone = `the chain in ${chain.dir} died (PID ${chain.leader ?? chain.pid} is gone)`
    if (this.cardEnded(lease.cardId)) {
      this.observe(lease, chain, 'stopped')
      return this.denied(lease, 'chain_dead', `${gone} and card #${lease.cardId} is closed or dropped: the chain is stopped`)
    }
    if (chain.state !== 'fault')
      this.observe(lease, chain, 'fault')
    if (!this.parts.launchSwitchedOn())
      return this.denied(lease, 'launch_off', `${gone}: it restarts only while the launch worker is switched on in workers.json`)
    return this.handed(lease, chain, false)
  }

  private observe(lease: Lease, chain: ChainRow, state: ChainState): void {
    this.tasks.assertHeld(lease)
    this.observeAs(lease.actor, chain, state)
  }

  private observeAs(actor: string, chain: ChainRow, state: ChainState): void {
    this.parts.chains.observe(this.ts(), actor, { dir: chain.dir, parking: chain.parking, cardId: chain.card_id, sha: chain.sha, pid: chain.pid, leader: chain.leader, boundary: chain.boundary === 1, state })
  }

  private cardRunning(cardId: number): boolean {
    return this.cardStateOf(cardId) === RUNNING_CARD
  }

  private stoppedAtTheBoundary(lease: Lease, seen: ChainRow, boundary: boolean): ChainRow | null {
    return this.tasks.inTransaction(() => {
      this.tasks.assertHeld(lease)
      const chain = this.parts.chains.ofDir(seen.dir)
      if (chain === undefined || (boundary && chain.boundary === 0))
        return null
      stopChain(chain, this.parts.processes)
      return chain
    })
  }

  private handed(lease: Lease, seen: ChainRow, boundary: boolean): RestartOutcome {
    let chain: ChainRow | null
    try {
      chain = this.stoppedAtTheBoundary(lease, seen, boundary)
    }
    catch (error) {
      if (this.tasks.isStaleLease(error))
        throw error
      return this.denied(lease, 'stop_failed', messageOf(error))
    }
    if (chain === null)
      return this.waiting(lease, seen, 'not_at_boundary')
    this.observe(lease, chain, 'stopped')
    const cardStopped = this.cardRunning(chain.card_id)
    const events: BusEventDraft[] = cardStopped
      ? [{ ts: this.ts(), type: CARD_STOPPED, actor: lease.actor, cardId: chain.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${lease.taskKey}`, payload: { reason: 'fault', detail: `the chain in ${chain.dir} was handed to the launch node` }, legacy: false }]
      : []
    this.tasks.complete(this.ts(), lease, events)
    return { kind: 'handed', taskKey: lease.taskKey, dir: chain.dir, cardId: chain.card_id, cardStopped }
  }

  private waiting(lease: Lease, chain: ChainRow, why: RestartWait): RestartOutcome {
    this.tasks.release(this.ts(), lease, why)
    return { kind: 'waiting', taskKey: lease.taskKey, dir: chain.dir, why }
  }

  private denied(lease: Lease, reason: RestartReason, detail: string): RestartOutcome {
    const ts = this.ts()
    const event: BusEventDraft = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: null, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'restart', kind: 'technical', reason, detail }, legacy: false }
    const next = this.tasks.fail(ts, lease, { reason, withdraw: WITHDRAWN_REASONS.has(reason) }, [event])
    return { kind: 'denied', taskKey: lease.taskKey, reason, detail, next }
  }
}
