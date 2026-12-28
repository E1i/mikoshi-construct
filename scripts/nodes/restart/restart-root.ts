import type { RoleRepository } from '../../core/session/roles.js'
import type { RestartRepositories, RestartRun, RestartStep, RestartWorkerParts } from './restart-worker.js'
import type { RoleToOwner } from './role.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { defaultBusDir } from '../../core/layout/bus-path.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { chainRepositoryOf } from '../../core/repositories/chain-repository.js'
import { CHECK_MS, TICK_MS } from '../../core/session/cadence.js'
import { roleRepositoryOf } from '../../core/session/roles.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { OsProcessTable, StoredProcessTable } from '../../ports/process-table.js'
import { cardTransitions, nodeLiveness, pullRequests, RESTART_BUS, workerIdentity } from '../../supervisor/composition.js'
import { ownStart } from '../../supervisor/heartbeat.js'
import { ownIdentity } from '../../supervisor/recorded-worker.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { THRESHOLDS } from '../../window/eddies-measure.js'
import { snapshotProcesses } from './chain-process.js'
import { relaunchKey, RestartExecutor } from './restart-executor.js'
import { launchSwitchedOn, PREFIX } from './restart-worker.js'
import { returnSilentRole, roleToOwner } from './role.js'

type BusConnection = ReturnType<typeof RESTART_BUS.open>

export function restartRepositoriesOf(db: BusConnection, silentMs: number): RestartRepositories {
  const transitions = cardTransitions()
  return {
    chains: chainRepositoryOf(db, RESTART_BUS),
    cards: cardReadsOf(db, RESTART_BUS.cardReads(db)),
    roles: roleRepositoryOf(db, RESTART_BUS),
    tasks: {
      assertHeld: lease => RESTART_BUS.assertHeld(db, lease),
      complete: (ts, lease, outcome) => RESTART_BUS.completeTask(db, transitions, ts, lease, outcome),
      fail: (ts, lease, failure, context) => RESTART_BUS.failTask(db, transitions, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason) => RESTART_BUS.releaseTask(db, transitions, ts, lease, reason),
      inTransaction: work => RESTART_BUS.inTransaction(db, work),
      isStaleLease: RESTART_BUS.isStaleLease,
      recordStart: (ts, identity) => void RESTART_BUS.recordWorkerIdentity(db, ts, identity),
      expireLeases: ts => void RESTART_BUS.expireLeases(db, transitions, ts, silentMs),
      leaseNext: (ts, actor) => RESTART_BUS.leaseNext(db, pullRequests(db), ts, 'restart', actor),
      isLocked: RESTART_BUS.isLocked,
    },
  }
}

export function roleToOwnerAtTheThresholds(roles: RoleRepository, ts: string, actor: string): RoleToOwner | null {
  return roleToOwner(roles, ts, actor, THRESHOLDS)
}

export class RestartWorker {
  readonly actor: string
  private readonly executor: RestartExecutor
  private startRecorded = false

  constructor(private readonly parts: RestartWorkerParts) {
    this.actor = `worker:restart:${parts.session}`
    this.executor = new RestartExecutor(parts)
  }

  step(): RestartStep {
    try {
      return this.next()
    }
    catch (error) {
      if (!this.parts.tasks.isLocked(error))
        throw error
      return { kind: 'locked' }
    }
  }

  private next(): RestartStep {
    const { clock, roles, tasks } = this.parts
    const ts = clock().toISOString()
    if (!this.startRecorded) {
      tasks.recordStart(ts, workerIdentity(this.actor, this.parts.self ?? ownStart(Date.now), process.env, () => ownIdentity(new OsProcessTable())))
      this.startRecorded = true
    }
    tasks.expireLeases(ts)
    const lease = tasks.leaseNext(ts, this.actor)
    if (lease !== null)
      return this.executor.restart(lease)
    const chains = this.executor.deadChains(this.actor)
    if (chains.length > 0)
      return { kind: 'dead_chains', chains }
    const returned = returnSilentRole(roles, ts, this.actor)
    if (returned !== null)
      return { kind: 'returned', ...returned }
    const toOwner = roleToOwnerAtTheThresholds(roles, ts, this.actor)
    return toOwner === null ? { kind: 'idle' } : { kind: 'to_owner', ...toOwner }
  }
}

export function restartStepLine(step: RestartStep): string | null {
  if (step.kind === 'idle')
    return null
  if (step.kind === 'locked')
    return `${PREFIX}the step hit ${RESTART_BUS.lockedText}; it is retried in ${CHECK_MS / 1000} s, and the worker stays up`
  if (step.kind === 'dead_chains')
    return step.chains.map(chain => `${PREFIX}#${chain.cardId}: the chain in ${chain.dir} died with no restart task; observed ${chain.state}, nothing started`).join('\n')
  if (step.kind === 'returned')
    return `${PREFIX}${relaunchKey(step.role)}: back from the owner on ${step.handoff}: the owner's window went silent after ${step.lastSign}, ${RESTART_BUS.leaseMs / 60_000} minutes without a sign, so its stop goes to the owner again`
  if (step.kind === 'to_owner')
    return `${PREFIX}${relaunchKey(step.role)}: to the owner${step.wait === null ? ' with no wait' : ` as owner wait ${step.wait}`}: ${step.detail}`
  if (step.kind === 'handed')
    return `${PREFIX}${step.taskKey}: the chain in ${step.dir} is stopped and retired; ${step.cardStopped ? `card #${step.cardId} is stopped as a fault and` : `card #${step.cardId} was not running and`} the launch node takes the lane`
  if (step.kind === 'waiting')
    return `${PREFIX}${step.taskKey}: the chain in ${step.dir} waits (${step.why}); nothing started`
  if (step.kind === 'fenced')
    return `${PREFIX}${step.taskKey}: the lease moved on; nothing written`
  return `${PREFIX}${step.taskKey}: denied (${step.reason}): ${step.detail}; the task is ${step.next}`
}

export async function runRestartWorker(argv: string[], run: RestartRun): Promise<number> {
  if (!argv.includes(SWITCH_FLAG)) {
    console.log(`${PREFIX}switched off; start it with ${SWITCH_FLAG}`)
    return 0
  }
  const db = RESTART_BUS.open(run.busPath)
  try {
    const worker = new RestartWorker({ ...restartRepositoriesOf(db, nodeLiveness().silentMs), processes: run.processes, launchSwitchedOn: run.launchSwitchedOn, clock: () => new Date(), session: run.session })
    console.log(`${PREFIX}${run.busPath}: the restart worker ${worker.actor} takes the restart queue`)
    for (;;) {
      const step = worker.step()
      const line = restartStepLine(step)
      if (line !== null)
        console.log(line)
      await run.pause(step.kind === 'idle' || step.kind === 'locked' ? CHECK_MS : TICK_MS)
    }
  }
  finally {
    db.close()
  }
}

async function main(): Promise<number> {
  const busDir = defaultBusDir()
  return runRestartWorker(process.argv.slice(2), { busPath: RESTART_BUS.defaultPath(), processes: snapshotProcesses(new StoredProcessTable(machineProcesses(), undefined, Date.now), Date.now), launchSwitchedOn: () => launchSwitchedOn(busDir), session: randomUUID(), pause: sleep })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  process.exitCode = await main()
}
