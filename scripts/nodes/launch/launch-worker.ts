import type { BusLease } from '../../core/ports/bus-contract.js'
import type { MachineClaimant, MachineSessions } from '../../core/quality/machine-sessions.js'
import type { LaunchRepository, LaunchRules } from '../../core/repositories/launch-repository.js'
import type { LaunchDutyParts, LaunchNodeSelf, LaunchStep } from './launch-duty-contract.js'
import type { Lease, QueuedLaunch, StartedCard } from './launch-executor.js'
import process from 'node:process'
import { cardHoldOn, HOLD_RECHECK_MS } from '../../core/card/card-hold.js'
import { BOARD_ALARM, CARD_HELD } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { MACHINE_POLL_MS, machineSessions } from '../../core/quality/machine-sessions.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { hostAlarmKey } from '../../ports/host-fault.js'
import { thermalFree } from '../../ports/host-thermal.js'
import { pidAlive } from '../../quality/pid-alive.js'
import { PROCESSES_NOT_GIVEN, snapshotProcesses } from '../restart/chain-process.js'
import { cardLives } from './card-lives.js'
import { EndedSession } from './ended-session.js'
import { EndedWithQuestions } from './ended-with-questions.js'
import { FILLER_FAILED, launchesAboutToStart } from './filler.js'
import { HOST_FAULT_RETRY_MS, hostFaultAware, HostGate } from './host-gate.js'
import { derivedLeftOutBy, laneOverlapRecorder, LAUNCH_LOG_PREFIX, layLanes, repositoryLanes, startOrder } from './lane-assign.js'
import { launchLeaseOrder, launchTasks, startableCards } from './launch-candidates.js'
import { LaunchExecutor, launchLeaseOf } from './launch-executor.js'
import { heldSessionStop, heldStopLine, holdReason, startHold } from './launch-holds.js'
import { nextCardDecision } from './overlap.js'
import { USAGE_LIMIT } from './report-collect.js'
import { ownerMovedSince, RunningSessions } from './running-sessions.js'
import { SessionContinuation } from './session-continuation.js'
import { SessionPublication } from './session-publication.js'
import { SessionStops } from './session-stops.js'

export const BODY_NOT_FOLDED = 'body_not_folded'

type Filler = NonNullable<LaunchDutyParts['filler']>

export class LaunchDuty {
  private readonly launches: LaunchRepository
  private readonly actor: string
  private readonly executor: LaunchExecutor
  private readonly lanes: () => number
  private readonly now = (): number => this.launchParts.clock().getTime()
  private readonly machine: MachineSessions
  private readonly host: HostGate
  private readonly stops: SessionStops
  private readonly continuation: SessionContinuation
  private readonly running: RunningSessions

  constructor(rules: LaunchRules, private readonly self: LaunchNodeSelf, private readonly launchParts: LaunchDutyParts, machineTable?: Parameters<typeof snapshotProcesses>) {
    this.launches = launchParts.launches
    this.actor = self.actor
    this.executor = new LaunchExecutor({ ...launchParts, starter: hostFaultAware(launchParts.starter), ...(launchParts.ladder === undefined ? {} : { ladder: hostFaultAware(launchParts.ladder) }), cards: { appendedOnCard: (db, event) => self.cards().appendedOnCard(db, event) } })
    this.lanes = launchParts.lanes ?? repositoryLanes(process.cwd())
    this.machine = launchParts.machine ?? machineSessions(pidAlive)
    this.host = new HostGate(this.launches, this.machine, this.actor, () => this.ts(), launchParts.thermal)
    const parts = { ...launchParts, actor: this.actor, rules, starters: { cheap: launchParts.starter, ladder: launchParts.ladder } }
    this.stops = new SessionStops({
      ...parts,
      completed: rules.COMPLETED,
      cards: () => self.cards(),
      processes: launchParts.processes ?? (machineTable === undefined ? PROCESSES_NOT_GIVEN : snapshotProcesses(...machineTable)),
      pidAlive: launchParts.pidAlive ?? (launchParts.processes === undefined ? pidAlive : () => true),
    })
    this.continuation = new SessionContinuation({
      ...parts,
      machine: this.machine,
      host: this.host,
      ownerStopped: start => ownerMovedSince(this.launches, start.card_id, 'stop', start.id),
      stopFor: (start, cause, why) => this.stops.stopFor(start, cause, why),
    })
    const shared = { ...parts, stops: this.stops, continuation: this.continuation }
    const ended = new EndedSession({ ...shared, questions: new EndedWithQuestions(shared), publication: new SessionPublication(parts) })
    this.running = new RunningSessions({ ...shared, host: this.host, ended })
  }

  private ts(): string {
    return this.launchParts.clock().toISOString()
  }

  passDuty(): void {
    this.stopOverdue()
  }

  stopOverdue(): number[] { return this.running.stopOverdue() }
  expireUnstartedLeases(): string[] { return this.stops.expireUnstartedLeases() }
  executes(): boolean { return this.launchParts.mode === 'live' }
  leaseOrder(): ReturnType<typeof launchLeaseOrder> { return launchLeaseOrder(this.launches) }
  nextCard(ending: StartedCard, cardId: number): ReturnType<typeof nextCardDecision> { return nextCardDecision({ ending: cardId, lives: cardLives(this.launches), queued: startableCards(this.launches, undefined, this.now, undefined, this.lanes, this.machine), order: startOrder, atContextLine: this.launchParts.atContextLine?.(ending) ?? false, narrow: derivedLeftOutBy(this.launches) }) }

  candidates(): QueuedLaunch[] {
    if (!this.executes())
      return launchTasks(this.launches, this.now)
    this.withFiller('settle', filler => filler.settle())
    if (this.host.held() !== null)
      return []
    const ts = this.ts()
    layLanes(this.launches, this.lanes(), ts, this.actor)
    const host = this.host.launchHost(this.lanes)
    const tasks = launchTasks(this.launches, this.now, laneOverlapRecorder(this.launches, ts, this.actor), host)
    if (tasks.length === 0 && thermalFree(host.machine.free(), host.thermal.level()) > launchesAboutToStart(this.launches))
      this.withFiller('fill', filler => filler.fill())
    return tasks
  }

  private withFiller(step: keyof Filler, act: (filler: Filler) => unknown): void {
    const { filler } = this.launchParts
    if (filler === undefined)
      return
    try {
      act(filler)
    }
    catch (error) {
      const ts = this.ts()
      this.launches.append({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(FILLER_FAILED, step, ts)}`, payload: { reason: FILLER_FAILED, cause: step, detail: `the filler of a free slot failed at its step ${step}, and the launch goes on without it: ${messageOf(error)}` }, legacy: false })
    }
  }

  derivedCandidates(): QueuedLaunch[] {
    if (!this.executes())
      return launchTasks(this.launches, this.now)
    return this.host.blocks() ? [] : launchTasks(this.launches, this.now, undefined, this.host.launchHost(this.lanes))
  }

  handle(held: BusLease): LaunchStep {
    const lease = launchLeaseOf(held)
    if (this.launches.bodyNotFoldedYet(lease.cardId))
      return this.self.delayOn(lease, BODY_NOT_FOLDED, new Date(this.launchParts.clock().getTime() + TICK_MS).toISOString())
    const ownerSaid = ownerMovedSince(this.launches, lease.cardId, 'launch')
    if (!ownerSaid && cardHoldOn(this.launches.holds(), lease.cardId) !== null)
      return this.self.delayOn(lease, CARD_HELD, new Date(this.launchParts.clock().getTime() + HOLD_RECHECK_MS).toISOString())
    const stop = ownerSaid ? null : heldSessionStop(this.launches, lease.cardId)
    if (stop !== null) {
      console.log(`${LAUNCH_LOG_PREFIX}${lease.taskKey}: ${heldStopLine(lease.cardId, stop)}`)
      return this.self.delayOn(lease, stop.code, new Date(this.launchParts.clock().getTime() + HOLD_RECHECK_MS).toISOString())
    }
    const usageReset = ownerSaid ? null : this.continuation.usageLimitResetPending()
    if (usageReset !== null)
      return this.self.delayOn(lease, USAGE_LIMIT, usageReset)
    const hostWait = this.host.waitLine()
    if (hostWait !== null)
      return this.self.delayOn(lease, hostWait, new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    if (!ownerSaid)
      this.stopOverdue()
    const hold = ownerSaid ? null : startHold(this.launches, lease.cardId, this.lanes(), this.machine, this.launchParts.clock().getTime())
    if (hold !== null)
      return this.self.delayOn(lease, holdReason(hold), new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    const claimant: MachineClaimant = { bus: this.launches.busName(), role: 'launch', cardId: lease.cardId }
    const claim = this.machine.claim(claimant)
    if (claim.kind === 'refused' && !ownerSaid)
      return this.self.delayOn(lease, holdReason({ kind: 'machine', ...claim.hold }), new Date(this.launchParts.clock().getTime() + MACHINE_POLL_MS).toISOString())
    return this.launchClaimed(lease, claimant)
  }

  private launchClaimed(lease: Lease, claimant: MachineClaimant): LaunchStep {
    try {
      const step = this.executor.launch(lease)
      if (step.kind === 'started')
        this.machine.started(claimant, step.card)
      else
        this.machine.release(claimant)
      return step
    }
    catch (error) {
      this.machine.release(claimant)
      const degraded = this.host.degraded(lease.cardId, error)
      if (degraded === null)
        throw error
      return this.self.delayOn(lease, degraded, new Date(this.launchParts.clock().getTime() + HOST_FAULT_RETRY_MS).toISOString())
    }
  }

  stepLine(step: LaunchStep): string | null {
    if (step.kind === 'started')
      return `${step.taskKey}: started session ${step.card.session} as pid ${step.card.pid} (its own process group) in ${step.card.worktree} on ${step.card.branch} from ${step.card.base}`
    if (step.kind === 'fenced')
      return `${step.taskKey}: the lease moved on or the card is no longer queued; nothing written`
    return null
  }
}
