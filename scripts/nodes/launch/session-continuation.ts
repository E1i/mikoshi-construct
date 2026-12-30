import type { MachineClaimant, MachineSessions } from '../../core/quality/machine-sessions.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { Contour } from './card-lives.js'
import type { HostGate } from './host-gate.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { CardStarter, StartedCard } from './launch-executor.js'
import type { SessionContinuer } from './launch-starter.js'
import type { LimitWait } from './report-collect.js'
import { CARD_CONTINUED, CARD_WAITING } from '../../core/events/events.js'
import { storedInput } from '../../ports/prompt-store.js'
import { latestAdmission } from '../../supervisor/readmission.js'
import { MAX_RESTARTS, reportedStopReason } from './continuation.js'
import { continuedAndRecorded } from './launch-executor.js'
import { waitHeldAtTheExit } from './launch-holds.js'
import { USAGE_LIMIT, usageLimitDetail, usageLimitResetIn, waitCodeOf, waitsForTheConnection } from './report-collect.js'

export const OWNER_STOP_CAUSE = 'owner-stop'
const CONTINUATION_REFUSED = 'continuation-refused'
const USAGE_LIMIT_WAIT_PREFIX = `${CARD_WAITING}:${USAGE_LIMIT}:`

export interface SessionStart { cardId: number, ts: string }

export interface SessionContinuationParts {
  launches: LaunchRepository
  actor: string
  clock: () => Date
  env: NodeJS.ProcessEnv
  prompts?: string
  continuer?: SessionContinuer
  starters: Partial<Record<Contour, Pick<CardStarter, 'stop'>>>
  machine: Pick<MachineSessions, 'claim' | 'release' | 'started'>
  host: Pick<HostGate, 'waitForASlot'>
  handedOff?: (card: StartedCard, start: SessionStart) => boolean
  reportOf?: (start: SessionStart) => string | null
  buildHandoff?: (card: StartedCard, start: SessionStart, body: string | null) => void
  ownerStopped: (start: LatestSessionStart) => boolean
  stopFor: (start: LatestSessionStart, cause: string, why: string) => boolean
}

const sessionStartOf = (start: LatestSessionStart): SessionStart => ({ cardId: start.card_id, ts: start.ts })

export class SessionContinuation {
  private readonly launches: LaunchRepository

  constructor(private readonly parts: SessionContinuationParts) {
    this.launches = parts.launches
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private waitDetailOf(start: LatestSessionStart): string | null {
    const detail = this.launches.events({ card: start.card_id, types: [CARD_WAITING], keys: [`${USAGE_LIMIT_WAIT_PREFIX}${start.dedupe_key}`], legacy: 'either' })[0]?.data?.detail
    return typeof detail === 'string' ? detail : null
  }

  usageLimitWaitOf(start: LatestSessionStart): string | null {
    const detail = this.waitDetailOf(start)
    return detail === null ? null : usageLimitResetIn(detail)
  }

  usageLimitResetPending(): string | null {
    const detail = this.launches.events({ types: [CARD_WAITING], newestFirst: true }).filter(wait => wait.dedupe_key.startsWith(USAGE_LIMIT_WAIT_PREFIX)).map(wait => wait.data?.detail).find(said => typeof said !== 'string' || !waitsForTheConnection(said))
    const reset = typeof detail === 'string' ? usageLimitResetIn(detail) : null
    return reset !== null && this.parts.clock().getTime() < Date.parse(reset) ? reset : null
  }

  waitForTheReset(start: LatestSessionStart, card: StartedCard, wait: LimitWait): false {
    const detail = usageLimitDetail(start.card_id, card.session, wait, this.parts.clock())
    const code = waitCodeOf(wait)
    this.launches.append({ ts: this.ts(), type: CARD_WAITING, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${USAGE_LIMIT_WAIT_PREFIX}${start.dedupe_key}`, payload: { reason: code, code, session: card.session, detail }, legacy: false })
    return false
  }

  relaunchAfterTheReset(start: LatestSessionStart, card: StartedCard, reset: string): boolean {
    if (this.parts.clock().getTime() < Date.parse(reset))
      return false
    const ended = waitsForTheConnection(this.waitDetailOf(start) ?? '') ? 'lost its connection' : 'ended on the account\'s usage limit'
    const exited = `card #${start.card_id} session ${card.session} ${ended}, and its wait ended at ${reset}`
    const { continuer } = this.parts
    if (continuer === undefined)
      return this.stopUnwired(start, CONTINUATION_REFUSED, exited)
    this.handoffBuilt(start, card)
    return this.continueSession(start, card, continuer, exited)
  }

  continueAtContextLine(start: LatestSessionStart, card: StartedCard, handedOff: boolean): boolean {
    const exited = `card #${start.card_id} session ${card.session} stopped at the context warn and the bus pushed nothing from it`
    const { continuer } = this.parts
    if (continuer === undefined)
      return this.stopUnwired(start, CONTINUATION_REFUSED, exited)
    if (handedOff)
      return this.continueSession(start, card, continuer, exited)
    const reported = this.reportedStopReason(start)
    if (this.mayContinueAgain(start))
      this.buildHandoff(start, card)
    return this.continueSession(start, card, continuer, exited, reported)
  }

  continueAfterOverspend(start: LatestSessionStart, card: StartedCard): boolean {
    const exited = `card #${start.card_id} session ${card.session} was stopped at the Eddies spend limit with its tree saved, and the bus pushed nothing from it`
    const { continuer } = this.parts
    if (continuer === undefined)
      return this.stopUnwired(start, 'eddies-stop', exited)
    if (this.mayContinueAgain(start))
      this.handoffBuilt(start, card)
    return this.continueSession(start, card, continuer, exited)
  }

  handoffBuilt(start: LatestSessionStart, card: StartedCard): void {
    if (!(this.parts.handedOff?.(card, sessionStartOf(start)) ?? false))
      this.buildHandoff(start, card)
  }

  private buildHandoff(start: LatestSessionStart, card: StartedCard): void {
    this.parts.buildHandoff?.(card, sessionStartOf(start), this.launches.admittedBodyText(start.card_id))
  }

  reportedStopReason(start: LatestSessionStart): string | null {
    return reportedStopReason(this.parts.reportOf?.(sessionStartOf(start)) ?? null)
  }

  mayContinueAgain(start: LatestSessionStart): boolean {
    return this.continuationsUsed(start) < MAX_RESTARTS
  }

  private continuationsUsed(start: LatestSessionStart): number {
    return this.launches.continuationsOf(start.card_id, USAGE_LIMIT_WAIT_PREFIX)
  }

  continueSession(start: LatestSessionStart, card: StartedCard, continuer: SessionContinuer, exited: string, reported: string | null = this.reportedStopReason(start), returned?: string): boolean {
    if (this.parts.ownerStopped(start))
      return this.parts.stopFor(start, OWNER_STOP_CAUSE, `${exited}; the owner stopped the card, so no session continues from it`)
    if (waitHeldAtTheExit(this.launches, this.ts(), this.parts.actor, { cardId: start.card_id, startKey: start.dedupe_key, session: card.session, exited }) || this.launches.bodyNotFoldedYet(start.card_id) || this.usageLimitResetPending() !== null)
      return false
    const used = this.continuationsUsed(start)
    if (used >= MAX_RESTARTS)
      return this.parts.stopFor(start, 'continuation-limit', `${exited}; ${used} of ${MAX_RESTARTS} continuations used (D-104), the card is not continued again`)
    const lane = this.admittedLane(start.card_id) ?? this.launches.currentLane(start.card_id)
    const claimant: MachineClaimant = { bus: this.launches.busName(), role: 'launch', cardId: start.card_id, continues: true }
    const claim = this.parts.machine.claim(claimant)
    if (claim.kind === 'refused')
      return this.parts.host.waitForASlot(claimant, claim.hold, { startKey: start.dedupe_key, session: card.session, exited })
    const begun = continuedAndRecorded(this.launches, this.parts.env, this.parts.actor, start.dedupe_key, continuer, { cardId: start.card_id, lane, ...(returned === undefined ? {} : { returned }) }, card)
    if (begun.kind === 'refused') {
      this.parts.machine.release(claimant)
      return this.parts.stopFor(start, CONTINUATION_REFUSED, `${exited}; the continuation was refused: ${begun.denial.detail}`)
    }
    const { input, ...launched } = begun.card
    const next: StartedCard = { ...launched, contour: card.contour }
    this.parts.machine.started(claimant, next)
    const payload = { ...next, continuation: used + 1, from: card.session, ...(reported === null ? {} : { stop_reason: reported }), ...storedInput(this.parts.prompts, input) }
    if (!this.launches.append({ ts: this.ts(), type: CARD_CONTINUED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_CONTINUED}:${start.dedupe_key}`, payload, legacy: false }))
      this.parts.starters[card.contour]?.stop(next)
    return false
  }

  private stopUnwired(start: LatestSessionStart, cause: string, exited: string): boolean {
    return this.parts.stopFor(start, cause, `${exited}; no continuer is wired, so no session continues from it`)
  }

  private admittedLane(cardId: number): string | null {
    const lane = latestAdmission(this.launches, cardId)?.lane
    return typeof lane === 'string' ? lane : null
  }
}
