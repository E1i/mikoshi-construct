import type { MachineClaimant, MachineHold, MachineSessions } from '../../core/quality/machine-sessions.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { HostThermal } from '../../ports/host-thermal.js'
import type { CardStarter } from './launch-executor.js'
import type { MachineReader } from './launch-holds.js'
import { SLOT_WAIT } from '../../../src/ui/limit-lore.js'
import { BOARD_ALARM, CARD_WAITING } from '../../core/events/events.js'
import { MACHINE_POLL_MS, machineHoldLine } from '../../core/quality/machine-sessions.js'
import { HOST_DEGRADED, HOST_FAILURES, hostAlarmKey, hostDegradedLine, hostFaultInText, HostFaultPersists } from '../../ports/host-fault.js'
import { HOST_HOT, hostHotLine, sampledThermal, thermalFree, UNREAD_THERMAL } from '../../ports/host-thermal.js'

export const HOST_FAULT_RETRY_MS = MACHINE_POLL_MS
export const HOST_OVERLOADED = 'host-overloaded'

export interface LaunchHost {
  lanes: () => number
  machine: MachineReader
  thermal: HostThermal
}

export function hostFaultAware(starter: CardStarter): CardStarter {
  return {
    get identify() {
      return starter.identify?.bind(starter)
    },
    start: (card, ended) => {
      const start = starter.start(card, ended)
      const fault = start.kind === 'refused' && start.denial.reason === 'start_failed' ? hostFaultInText(start.denial.detail) : null
      if (fault !== null)
        throw new HostFaultPersists(fault, 1)
      return start
    },
    stop: card => starter.stop(card),
  }
}

export interface EndedSession {
  startKey: string
  session: string
  exited: string
}

export class HostGate {
  private readonly thermal: HostThermal

  constructor(private readonly launches: Pick<LaunchRepository, 'append'>, private readonly machine: MachineSessions, private readonly actor: string, private readonly ts: () => string, unsampled: HostThermal = UNREAD_THERMAL) {
    this.thermal = sampledThermal(() => machine.vitals()?.vitals.thermal, unsampled)
  }

  blocks(): boolean {
    return this.machine.overload() !== null || this.thermal.level() === 'heavy'
  }

  held(): string | null {
    const load = this.machine.overload()
    if (load !== null) {
      const line = machineHoldLine({ live: this.machine.live(), limit: this.machine.limit(), load })
      this.alarm(HOST_OVERLOADED, 'load', line)
      return line
    }
    const level = this.thermal.level()
    if (level !== 'heavy')
      return null
    const line = hostHotLine(level)
    this.alarm(HOST_HOT, 'thermal', line)
    return line
  }

  waitLine(): string | null {
    const held = this.held()
    if (held !== null)
      return held
    const level = this.thermal.level()
    const free = Math.max(0, this.machine.limit() - this.machine.live())
    return thermalFree(free, level) > 0 || level !== 'moderate' ? null : `thermal pressure ${level} halves the ${free} free session slots of the machine to none; the start waits until a slot frees or the level falls back`
  }

  waitForASlot(claimant: MachineClaimant, hold: MachineHold, ended: EndedSession): false {
    this.machine.waits(claimant)
    const detail = `waits for a session slot: ${machineHoldLine(hold)}; ${ended.exited}`
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.actor, cardId: claimant.cardId, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${SLOT_WAIT}:${ended.startKey}`, payload: { reason: SLOT_WAIT, session: ended.session, detail }, legacy: false })
    return false
  }

  releaseContinuations(bus: string, wanted: (cardId: number) => boolean): void {
    if (this.machine.overload() !== null)
      return
    const tooHotToStart = this.thermal.level() === 'heavy'
    for (const waiter of this.machine.waiting(bus)) {
      if (waiter.continues === true && (tooHotToStart || !wanted(waiter.cardId)))
        this.machine.release(waiter)
    }
  }

  degraded(cardId: number, error: unknown): typeof HOST_DEGRADED | null {
    const fault = HOST_FAILURES.notice(error)
    if (fault === null)
      return null
    this.alarm(HOST_DEGRADED, fault.source, hostDegradedLine(`card #${cardId} could not start: ${fault.detail}`))
    return HOST_DEGRADED
  }

  launchHost(lanes: () => number): LaunchHost {
    return { lanes, machine: this.machine, thermal: this.thermal }
  }

  private alarm(reason: string, cause: string, detail: string): void {
    const ts = this.ts()
    this.launches.append({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${hostAlarmKey(reason, cause, ts)}`, payload: { reason, cause, detail }, legacy: false })
  }
}
