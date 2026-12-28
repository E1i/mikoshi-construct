import type { BusCardTransitions, BusEventDraft } from '../../core/ports/bus-contract.js'
import type { LaunchRepository, LaunchRules, LaunchTask } from '../../core/repositories/launch-repository.js'
import type { PidAlive } from '../../quality/pid-alive.js'
import type { ProcessControl } from '../restart/chain-process.js'
import type { Contour } from './card-lives.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { CardStarter, StartedCard } from './launch-executor.js'
import { DROPPED_CARD } from '../../core/card/card-automaton.js'
import { ownerMoveCommand } from '../../core/command-registry/owner-commands.js'
import { BOARD_ALARM, CARD_SESSION_ENDED, CARD_STOPPED, SESSION_STALLED, TASK_SUPERSEDED } from '../../core/events/events.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { launchStillRuns } from '../restart/chain-process.js'

export const LAUNCH_LIMIT_MINUTES = 600
const LAUNCH_LIMIT_MS = LAUNCH_LIMIT_MINUTES * 60_000
export const HEARTBEAT_SILENCE_MINUTES = 20
const HEARTBEAT_SILENCE_MS = HEARTBEAT_SILENCE_MINUTES * 60_000
export const TIME_LIMIT_CAUSE = 'time-limit'
export const NO_HEARTBEAT_CAUSE = 'no-heartbeat'
export const OUTLIVED_STOP_CAUSE = 'outlived-stop'
export const STOP_GRACE_MS = TICK_MS
export const LAUNCH_START_MINUTES = 10
const LAUNCH_START_MS = LAUNCH_START_MINUTES * 60_000
export const LAUNCH_UNSTARTED = 'launch_unstarted'
export const SESSIONLESS_LADDER_STEP = 'launch'

const runsOnUntilTheOwnerStops = (cardId: number): string => `the session runs on and is not stopped; only the owner's stop ends it: ${ownerMoveCommand('stop', cardId)}`

type StoppedLaunch = Pick<LaunchTask, 'task_key' | 'state' | 'event_id'>
interface Stall { cause: string, since: string, why: string }

export interface SessionFault {
  dedupeKey: string
  detail: string
  code?: string
  silent?: boolean
}

export interface SessionStopsParts {
  launches: LaunchRepository
  completed: LaunchRules['COMPLETED']
  actor: string
  clock: () => Date
  silentMs: number
  cards: () => BusCardTransitions
  starters: Partial<Record<Contour, Pick<CardStarter, 'stop'>>>
  processes: ProcessControl
  pidAlive: PidAlive
  collected?: (card: StartedCard, start: { cardId: number, ts: string }) => unknown
}

export class SessionStops {
  private readonly launches: LaunchRepository
  private readonly signalledAt = new Map<string, number>()

  constructor(private readonly parts: SessionStopsParts) {
    this.launches = parts.launches
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private append(cardId: number, event: Pick<BusEventDraft, 'ts' | 'type' | 'dedupeKey' | 'payload'>): boolean {
    return this.launches.append({ ...event, actor: this.parts.actor, cardId, pr: null, head: null, legacy: false })
  }

  processOf(card: StartedCard): 'live' | 'gone' {
    if (!Number.isInteger(card.pid) || card.pid <= 0 || !this.parts.pidAlive(card.pid))
      return 'gone'
    return launchStillRuns({ pgid: card.pgid, session: card.session }, this.parts.processes) ? 'live' : 'gone'
  }

  endProcess(start: LatestSessionStart, card: StartedCard): boolean {
    if (this.processOf(card) === 'live') {
      this.alarmOutlivedStop(start, card)
      this.parts.starters[card.contour]?.stop(card)
    }
    return this.processOf(card) === 'gone'
  }

  private alarmOutlivedStop(start: LatestSessionStart, card: StartedCard): void {
    const now = this.parts.clock().getTime()
    const signalled = this.signalledAt.get(start.dedupe_key) ?? now
    this.signalledAt.set(start.dedupe_key, signalled)
    if (now - signalled < STOP_GRACE_MS)
      return
    const detail = `${OUTLIVED_STOP_CAUSE}: card #${start.card_id} session ${card.session} still runs (pid ${card.pid}, process group ${card.pgid}) after the stop signal of ${new Date(signalled).toISOString()}; the bus signals it again on every pass and records its end once the process is gone`
    this.append(start.card_id, { ts: this.ts(), type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${OUTLIVED_STOP_CAUSE}:${start.dedupe_key}`, payload: { task_key: this.launches.taskOfCard(start.card_id)?.task_key ?? null, reason: OUTLIVED_STOP_CAUSE, detail } })
  }

  expireUnstartedLeases(): string[] {
    const now = this.parts.clock().getTime()
    const lapsed = this.launches.unstartedLeases().filter(row => now - Date.parse(row.leased_at) >= LAUNCH_START_MS)
    for (const row of lapsed)
      this.launches.failTask(this.parts.cards(), this.ts(), { taskKey: row.task_key, queue: 'launch', cardId: row.card_id, pr: null, head: null, leaseGen: row.lease_gen, actor: this.parts.actor }, { reason: LAUNCH_UNSTARTED, withdraw: false }, this.parts.silentMs)
    return lapsed.map(row => row.task_key)
  }

  alarmStalls(start: LatestSessionStart, card: StartedCard): void {
    const now = this.parts.clock().getTime()
    if (now - Date.parse(start.ts) >= LAUNCH_LIMIT_MS)
      this.alarmStall(start, card, { cause: TIME_LIMIT_CAUSE, since: start.ts, why: `card #${start.card_id} session ${card.session} ran past ${LAUNCH_LIMIT_MINUTES} minutes since ${start.ts}` })
    const sign = this.lastSignOf(start)
    if (card.step !== SESSIONLESS_LADDER_STEP && now - Date.parse(sign) >= HEARTBEAT_SILENCE_MS && !this.launches.pullRequestSince(start.card_id, start.id))
      this.alarmStall(start, card, { cause: NO_HEARTBEAT_CAUSE, since: sign, why: `card #${start.card_id} session ${card.session} has no pull request and no heartbeat for ${HEARTBEAT_SILENCE_MINUTES} minutes since ${sign}` })
  }

  private lastSignOf(start: LatestSessionStart): string {
    const beat = this.launches.cards().lastHeartbeat(start.card_id)
    return beat !== null && Date.parse(beat.ts) > Date.parse(start.ts) ? beat.ts : start.ts
  }

  private alarmStall(start: LatestSessionStart, card: StartedCard, stall: Stall): void {
    const ts = this.ts()
    const task = this.launches.taskOfCard(start.card_id)
    const mark = `${stall.cause}:${start.dedupe_key}:${stall.since}`
    const detail = `${stall.cause}: ${stall.why}; ${runsOnUntilTheOwnerStops(start.card_id)}`
    this.launches.inTransaction(() => {
      this.append(start.card_id, { ts, type: SESSION_STALLED, dedupeKey: `${SESSION_STALLED}:${mark}`, payload: { task_key: task?.task_key ?? null, queue: 'launch', session: card.session, life: 'live', since: stall.since, reason: detail } })
      this.append(start.card_id, { ts, type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${mark}`, payload: { task_key: task?.task_key ?? null, reason: stall.cause, detail } })
    })
  }

  stopLive(start: LatestSessionStart, card: StartedCard, cause: string, why: string): boolean {
    if (this.processOf(card) !== 'live' || !this.endProcess(start, card))
      return false
    this.parts.collected?.(card, { cardId: start.card_id, ts: start.ts })
    return this.stopFor(start, cause, why)
  }

  endOutOfRunning(start: LatestSessionStart, card: StartedCard): boolean {
    const live = this.processOf(card) === 'live'
    if (!this.endProcess(start, card))
      return false
    this.parts.collected?.(card, { cardId: start.card_id, ts: start.ts })
    const [moved, at, gone] = start.state === DROPPED_CARD ? ['is dropped', 'the drop', 'ended on its own'] : [`was stopped by the owner while ${start.state}`, 'the owner stop', 'had no process left, so the bus records its end']
    return this.recordEnd(start, card, live, `card #${start.card_id} ${moved}; its session ${card.session} ${live ? `was stopped at ${at}` : gone}`)
  }

  private recordEnd(start: LatestSessionStart, card: StartedCard, stopped: boolean, detail: string): boolean {
    return this.append(start.card_id, { ts: this.ts(), type: CARD_SESSION_ENDED, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped, detail } })
  }

  recordDeath(start: LatestSessionStart, card: StartedCard): boolean {
    return this.recordEnd(start, card, false, `card #${start.card_id} session ${card.session} has no process left (pid ${card.pid}), so the bus records its end`)
  }

  stopGone(start: LatestSessionStart, card: StartedCard, cause: string, why: string): boolean {
    this.parts.collected?.(card, { cardId: start.card_id, ts: start.ts })
    return this.launches.inTransaction(() => {
      this.recordDeath(start, card)
      return this.stopFor(start, cause, why)
    })
  }

  stopFor(start: LatestSessionStart, cause: string, why: string): boolean {
    return this.faultStop(this.ts(), start, { dedupeKey: `${CARD_STOPPED}:${cause}:${start.dedupe_key}`, detail: `${cause}: ${why}` })
  }

  faultStop(ts: string, start: LatestSessionStart, { dedupeKey, detail, code, silent = false }: SessionFault): boolean {
    const recorded = this.append(start.card_id, { ts, type: CARD_STOPPED, dedupeKey, payload: { reason: 'fault', detail, ...(code === undefined ? {} : { code }) } })
    const task = this.launches.taskOfCard(start.card_id)
    if (!recorded || task === undefined)
      return recorded
    this.supersedeStoppedLaunch(ts, start.card_id, task)
    if (!silent)
      this.append(start.card_id, { ts, type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${dedupeKey}`, payload: { task_key: task.task_key, reason: 'fault', detail } })
    return recorded
  }

  supersedeStoppedLaunch(ts: string, cardId: number, task: StoppedLaunch | undefined = this.launches.taskOfCard(cardId)): void {
    if (task?.state !== this.parts.completed)
      return
    const generation = this.launches.generationOfKey(task.task_key, { queue: 'launch', cardId })
    this.launches.appendTask({ ts, type: TASK_SUPERSEDED, actor: this.parts.actor, cardId, pr: null, head: null, dedupeKey: `${TASK_SUPERSEDED}:${task.task_key}:after-${task.event_id}`, payload: { task_key: task.task_key, queue: 'launch', ...(generation === undefined ? {} : { generation }) }, legacy: false })
  }
}
