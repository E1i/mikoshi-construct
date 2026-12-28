import type { DatabaseSync } from 'node:sqlite'
import type { cardReadsOf } from '../../../core/card/card-reads.js'
import type { BusCardTransitions } from '../../../core/ports/bus-contract.js'
import type { chainRepositoryOf } from '../../../core/repositories/chain-repository.js'
import type { RolePort, roleRepositoryOf } from '../../../core/session/roles.js'
import type { RestartExecutor } from '../../../nodes/restart/restart-executor.js'
import type { RestartRepositories, RestartRun, RestartStep, RestartWorkerParts } from '../../../nodes/restart/restart-worker.js'
import type * as roleModule from '../../../nodes/restart/role.js'
import type { PullHead } from './names.js'
import type { NodeSupplyOnFakeStore } from './node-base.js'
import type { MergeExecutorBus } from './readings.js'
import type { RejectionClass } from './store.js'
import { cardJournalOnFakeStore } from './cards.js'
import { LEASE_MS } from './names.js'
import { TaskQueueFake } from './queue.js'
import { FAKE_DATABASE_LOCKED, FAKE_NODE_PID, FAKE_SWITCH_FLAG, workerStartOf } from './readings.js'
import { BusFakeStore } from './store.js'

export interface FakeRestartWiring {
  rejection: RejectionClass
  contract: MergeExecutorBus
  roles: RolePort
  role: Pick<typeof roleModule, 'returnSilentRole' | 'roleToOwner'>
  repositories: { roleRepositoryOf: typeof roleRepositoryOf, chainRepositoryOf: typeof chainRepositoryOf, cardReadsOf: typeof cardReadsOf }
  executor: typeof RestartExecutor
  cards: BusCardTransitions
  pullRequests: (db: DatabaseSync) => readonly PullHead[]
  thresholds: readonly string[]
}

export interface FakeRestartParts extends Omit<RestartWorkerParts, keyof RestartRepositories> {
  db: DatabaseSync
  silentMs: number
}

export function restartRepositoriesOnFakeStore({ rejection, contract, roles, repositories, cards, pullRequests }: Omit<FakeRestartWiring, 'role' | 'executor' | 'thresholds'>, db: DatabaseSync, silentMs: number): RestartRepositories {
  const queue = new TaskQueueFake(new BusFakeStore(db, rejection), {})
  return {
    chains: repositories.chainRepositoryOf(db, { ...contract, ...roles }),
    cards: repositories.cardReadsOf(db, cardJournalOnFakeStore(rejection)(db)),
    roles: repositories.roleRepositoryOf(db, roles),
    tasks: {
      assertHeld: lease => contract.assertHeld(db, lease),
      complete: (ts, lease, outcome) => contract.completeTask(db, cards, ts, lease, outcome),
      fail: (ts, lease, failure, context) => contract.failTask(db, cards, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason) => contract.releaseTask(db, cards, ts, lease, reason),
      inTransaction: work => roles.inTransaction(db, work),
      isStaleLease: contract.isStaleLease,
      recordStart: (ts, identity) => void queue.recordWorkerIdentity(ts, identity),
      expireLeases: ts => void queue.expireLeases(cards, ts, silentMs),
      leaseNext: (ts, actor) => queue.leaseNext(pullRequests(db), ts, 'restart', actor),
      isLocked: error => error instanceof Error && error.message.includes(FAKE_DATABASE_LOCKED),
    },
  }
}

const FAKE_RESTART_PREFIX = '[bus:restart] '

export function restartStepLineOnFakeStore(checkMs: number): (step: RestartStep) => string | null {
  const said = (step: RestartStep): string[] => {
    switch (step.kind) {
      case 'idle':
        return []
      case 'locked':
        return [`the step hit ${FAKE_DATABASE_LOCKED}; it is retried in ${checkMs / 1000} s, and the worker stays up`]
      case 'dead_chains':
        return step.chains.map(({ cardId, dir, state }) => `#${cardId}: the chain in ${dir} died with no restart task; observed ${state}, nothing started`)
      case 'returned':
        return [`relaunch:${step.role}: back from the owner on ${step.handoff}: the owner's window went silent after ${step.lastSign}, ${LEASE_MS / 60_000} minutes without a sign, so its stop goes to the owner again`]
      case 'to_owner':
        return [`relaunch:${step.role}: to the owner${step.wait === null ? ' with no wait' : ` as owner wait ${step.wait}`}: ${step.detail}`]
      case 'handed':
        return [`${step.taskKey}: the chain in ${step.dir} is stopped and retired; card #${step.cardId} ${step.cardStopped ? 'is stopped as a fault' : 'was not running'} and the launch node takes the lane`]
      case 'waiting':
        return [`${step.taskKey}: the chain in ${step.dir} waits (${step.why}); nothing started`]
      case 'fenced':
        return [`${step.taskKey}: the lease moved on; nothing written`]
      case 'denied':
        return [`${step.taskKey}: denied (${step.reason}): ${step.detail}; the task is ${step.next}`]
    }
  }
  return (step) => {
    const lines = said(step)
    return lines.length === 0 ? null : lines.map(line => `${FAKE_RESTART_PREFIX}${line}`).join('\n')
  }
}

export interface FakeRestartRun extends FakeRestartWiring {
  open: (busPath: string) => DatabaseSync
  silentMs: number
  cadence: NodeSupplyOnFakeStore['cadence']
}

export async function runRestartOnFakeStore({ open, silentMs, cadence: { checkMs, tickMs }, ...wiring }: FakeRestartRun, argv: readonly string[], { busPath, processes, launchSwitchedOn, session, pause }: RestartRun): Promise<number> {
  if (!argv.includes(FAKE_SWITCH_FLAG)) {
    console.log(`${FAKE_RESTART_PREFIX}switched off; start it with ${FAKE_SWITCH_FLAG}`)
    return 0
  }
  const db = open(busPath)
  try {
    const worker = new RestartWorkerOnFakeStore(wiring, { db, processes, launchSwitchedOn, session, silentMs, clock: () => new Date() })
    console.log(`${FAKE_RESTART_PREFIX}${busPath}: the restart worker ${worker.actor} takes the restart queue`)
    for (;;) {
      const step = worker.step()
      const line = restartStepLineOnFakeStore(checkMs)(step)
      if (line !== null)
        console.log(line)
      await pause(['idle', 'locked'].includes(step.kind) ? checkMs : tickMs)
    }
  }
  finally {
    db.close()
  }
}

export class RestartWorkerOnFakeStore {
  readonly actor: string
  private readonly executor: RestartExecutor
  private readonly repositories: RestartRepositories
  private startRecorded = false

  constructor(private readonly wiring: FakeRestartWiring, private readonly parts: FakeRestartParts) {
    this.actor = `worker:restart:${parts.session}`
    this.repositories = restartRepositoriesOnFakeStore(wiring, parts.db, parts.silentMs)
    const { executor: Executor } = wiring
    this.executor = new Executor({ ...parts, ...this.repositories })
  }

  step(): RestartStep {
    try {
      return this.next()
    }
    catch (error) {
      if (!this.repositories.tasks.isLocked(error))
        throw error
      return { kind: 'locked' }
    }
  }

  private recordStart(ts: string): void {
    if (!this.startRecorded)
      this.repositories.tasks.recordStart(ts, workerStartOf(this.actor, this.parts.self ?? { pid: FAKE_NODE_PID, started: ts }, {}, null))
    this.startRecorded = true
  }

  private next(): RestartStep {
    const { role, thresholds } = this.wiring
    const { roles, tasks } = this.repositories
    const ts = this.parts.clock().toISOString()
    this.recordStart(ts)
    tasks.expireLeases(ts)
    const lease = tasks.leaseNext(ts, this.actor)
    if (lease !== null)
      return this.executor.restart(lease)
    const chains = this.executor.deadChains(this.actor)
    if (chains.length > 0)
      return { kind: 'dead_chains', chains }
    const returned = role.returnSilentRole(roles, ts, this.actor)
    if (returned !== null)
      return { kind: 'returned', ...returned }
    const toOwner = role.roleToOwner(roles, ts, this.actor, thresholds)
    return toOwner === null ? { kind: 'idle' } : { kind: 'to_owner', ...toOwner }
  }
}
