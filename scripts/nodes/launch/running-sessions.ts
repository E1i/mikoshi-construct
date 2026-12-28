import type { LaunchEventsQuery, LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { EndedSession } from './ended-session.js'
import type { HostGate } from './host-gate.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { LaunchDutyParts } from './launch-duty-contract.js'
import type { StartedCard } from './launch-executor.js'
import type { SessionContinuation } from './session-continuation.js'
import type { SessionStops } from './session-stops.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD, RUNNING_CARD } from '../../core/card/card-automaton.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { ownerMoveCommand } from '../../core/command-registry/owner-commands.js'
import { CARD_PULSE, CARD_SESSION_ENDED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, GHOST_ROW } from '../../core/events/events.js'
import { latestAdmission } from '../../supervisor/readmission.js'
import { shortSha } from './body-amend.js'
import { commandRanSince, latestSessionStarts } from './launch-candidates.js'
import { startedCardOf } from './launch-duty-contract.js'
import { OWNER_STOP_CAUSE } from './session-continuation.js'
import { SESSIONLESS_LADDER_STEP } from './session-stops.js'

export const PULSE_MINUTES = 5
const PULSE_MS = PULSE_MINUTES * 60_000

export const AMENDED_AFTER_START = 'amended-after-start'
export const WITHDRAWN_TO_CHEAP = 'withdrawn-to-cheap'

const SESSION_CLOSES = [CARD_STOPPED, CARD_SESSION_ENDED]
const NOT_OUT_OF_RUNNING = new Set<string>([RUNNING_CARD, MERGED_CARD, CLOSED_CARD])

export interface RunningSessionsParts extends Pick<LaunchDutyParts, 'launches' | 'clock' | 'mode' | 'continuer'> {
  actor: string
  host: Pick<HostGate, 'held' | 'releaseContinuations'>
  stops: Pick<SessionStops, 'processOf' | 'endProcess' | 'expireUnstartedLeases' | 'alarmStalls' | 'stopLive' | 'endOutOfRunning' | 'recordDeath' | 'stopGone' | 'supersedeStoppedLaunch'>
  continuation: Pick<SessionContinuation, 'usageLimitResetPending'>
  ended: Pick<EndedSession, 'stopEnded' | 'amendSince' | 'readmit'>
}

export const ownerMovedSince = (launches: LaunchRepository, cardId: number, move: 'stop' | 'launch', since?: number): boolean => commandRanSince(launches, cardId, ownerMoveCommand(move, cardId), since)

function anyEvent(launches: LaunchRepository, query: LaunchEventsQuery): boolean {
  return launches.events({ ...query, limit: 1 }).length > 0
}

const runningStarts = (launches: LaunchRepository): LatestSessionStart[] => latestSessionStarts(launches, state => state === RUNNING_CARD)
const outOfRunningStarts = (launches: LaunchRepository): LatestSessionStart[] => latestSessionStarts(launches, (state, start) => !NOT_OUT_OF_RUNNING.has(state) && !anyEvent(launches, { card: start.card_id!, since: start.id, types: SESSION_CLOSES }))

export class RunningSessions {
  private readonly launches: LaunchRepository
  private readonly stops: RunningSessionsParts['stops']

  constructor(private readonly parts: RunningSessionsParts) {
    this.launches = parts.launches
    this.stops = parts.stops
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private ownerStopped(start: LatestSessionStart): boolean {
    return ownerMovedSince(this.launches, start.card_id, 'stop', start.id)
  }

  stopOverdue(): number[] {
    const stopped: number[] = []
    if (this.parts.mode !== 'live')
      return stopped
    this.parts.host.releaseContinuations(this.launches.busName(), cardId => this.continuationWanted(cardId))
    const startsHeld = this.parts.host.held() !== null
    this.stops.expireUnstartedLeases()
    for (const start of runningStarts(this.launches)) {
      const card = startedCardOf(start.payload)
      if (card === null)
        continue
      if (this.movedToCheap(start, card)) {
        if (this.withdrawFromLadder(start, card))
          stopped.push(start.card_id)
        continue
      }
      const gone = this.stops.processOf(card) === 'gone'
      if (gone && this.ownerStopped(start)) {
        if (!this.launches.stoppedSince(start.card_id, start.id) && this.stops.stopGone(start, card, OWNER_STOP_CAUSE, `card #${start.card_id} session ${card.session} had no process left (pid ${card.pid}); the owner stopped the card`))
          stopped.push(start.card_id)
        continue
      }
      if (this.endedWithoutPullRequest(start, card)) {
        if (!this.launches.stoppedSince(start.card_id, start.id) && this.parts.ended.stopEnded(start, card, startsHeld))
          stopped.push(start.card_id)
        continue
      }
      if (gone) {
        if (card.step !== SESSIONLESS_LADDER_STEP)
          this.stops.recordDeath(start, card)
        continue
      }
      this.waitOnAmend(start, card)
      this.pulse(start, card)
      if (this.ownerStopped(start)) {
        if (this.stops.stopLive(start, card, OWNER_STOP_CAUSE, `the owner stopped card #${start.card_id} session ${card.session} (pid ${card.pid})`))
          stopped.push(start.card_id)
        continue
      }
      this.stops.alarmStalls(start, card)
    }
    for (const start of outOfRunningStarts(this.launches)) {
      const card = startedCardOf(start.payload)
      if (card !== null && (start.state === DROPPED_CARD || this.ownerStopped(start)) && this.stops.endOutOfRunning(start, card))
        stopped.push(start.card_id)
    }
    return stopped
  }

  private continuationWanted(cardId: number): boolean {
    const mayStart = this.parts.continuation.usageLimitResetPending() === null && cardHoldOn(this.launches.holds(), cardId) === null
    return mayStart && runningStarts(this.launches).some(start => start.card_id === cardId && !this.ownerStopped(start) && [startedCardOf(start.payload)].some(card => card !== null && this.endedWithoutPullRequest(start, card)))
  }

  private pulse(start: LatestSessionStart, card: StartedCard): void {
    const last = this.launches.latest({ card: start.card_id, since: start.id, types: [CARD_PULSE] })
    const now = this.parts.clock().getTime()
    if (now - Date.parse(last?.ts ?? start.ts) < PULSE_MS)
      return
    const ts = this.ts()
    this.launches.append({ ts, type: CARD_PULSE, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_PULSE}:${start.dedupe_key}:${ts}`, payload: { session: card.session, pgid: card.pgid, since: start.ts }, legacy: false })
  }

  private endedWithoutPullRequest(start: LatestSessionStart, card: StartedCard): boolean {
    if (card.step === SESSIONLESS_LADDER_STEP || this.stops.processOf(card) !== 'gone')
      return false
    return !anyEvent(this.launches, { card: start.card_id, since: start.id, types: [GHOST_ROW], legacy: 'either' })
      && !this.launches.pullRequestSince(start.card_id, start.id)
      && !anyEvent(this.launches, { card: start.card_id, since: start.id, types: [CARD_VERIFIED] })
  }

  private movedToCheap(start: LatestSessionStart, card: StartedCard): boolean {
    if (card.contour !== 'ladder')
      return false
    return latestAdmission(this.launches, start.card_id)?.contour === 'cheap'
  }

  private withdrawFromLadder(start: LatestSessionStart, card: StartedCard): boolean {
    if (!this.stops.endProcess(start, card))
      return false
    const detail = `${WITHDRAWN_TO_CHEAP}: card #${start.card_id} was moved to cheap; its ladder session ${card.session} at step ${card.step ?? '-'} is withdrawn and the card queues again on the cheap path`
    return this.launches.inTransaction(() => {
      const ts = this.ts()
      const dedupe = `${WITHDRAWN_TO_CHEAP}:${start.dedupe_key}`
      if (!this.launches.append({ ts, type: CARD_STOPPED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${dedupe}`, payload: { reason: 'fault', code: WITHDRAWN_TO_CHEAP, detail }, legacy: false }))
        return false
      this.stops.supersedeStoppedLaunch(ts, start.card_id)
      this.parts.ended.readmit(ts, start.card_id, dedupe)
      return true
    })
  }

  private waitOnAmend(start: LatestSessionStart, card: StartedCard): void {
    const amend = this.parts.ended.amendSince(start)
    if (amend === null)
      return
    const restart = card.contour === 'cheap' && this.parts.continuer !== undefined ? 'then it is restarted on the amended text' : 'and the amended text reaches the next session the card starts'
    const detail = `card #${start.card_id} was amended from body ${shortSha(amend.started)} to ${shortSha(amend.amended)} after session ${card.session} started on the first; the session runs to its end, ${restart}`
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${AMENDED_AFTER_START}:${start.dedupe_key}:${amend.amended}`, payload: { reason: AMENDED_AFTER_START, session: card.session, started: amend.started, amended: amend.amended, detail }, legacy: false })
  }
}
