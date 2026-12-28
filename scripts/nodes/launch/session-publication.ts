import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { LatestSessionStart } from './launch-candidates.js'
import type { LaunchDutyParts } from './launch-duty-contract.js'
import type { StartedCard } from './launch-executor.js'
import type { SessionStart } from './session-continuation.js'
import { parseParkingFile } from '../../../src/card/parking.js'
import { CARD_SESSION_ENDED, CARD_VERIFIED } from '../../core/events/events.js'
import { reportClosingOf } from './tree-pr-format.js'

export interface SessionPublicationParts extends Pick<LaunchDutyParts, 'launches' | 'clock' | 'reportOf' | 'publish' | 'warned' | 'committed'> {
  actor: string
}

export class SessionPublication {
  private readonly launches: LaunchRepository

  constructor(private readonly parts: SessionPublicationParts) {
    this.launches = parts.launches
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private kindOf(cardId: number): string | null {
    const text = this.launches.admittedBodyText(cardId)
    const parsed = text === null ? null : parseParkingFile(`${cardId}.md`, text)
    return parsed?.kind === 'parked' ? parsed.parked.task.card.kind : null
  }

  closeProbeByReport(start: LatestSessionStart, card: StartedCard, session: SessionStart): boolean {
    const closing = this.kindOf(start.card_id) === 'probe' ? reportClosingOf(this.parts.reportOf?.(session) ?? null) : null
    if (closing === null)
      return false
    const detail = `card #${start.card_id} probe session ${card.session} ended with its report ${closing.report} and no pull request, which a probe does not open`
    this.launches.append({ ts: this.ts(), type: CARD_VERIFIED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_VERIFIED}:${start.card_id}:${start.dedupe_key}`, payload: { ...closing, session: card.session, detail }, legacy: false })
    return true
  }

  publishWaits(card: StartedCard): boolean {
    return this.parts.publish !== undefined && ((this.parts.warned?.(card) ?? false) || (this.parts.committed?.(card) ?? false))
  }

  publishAtEddiesWarn(start: LatestSessionStart, card: StartedCard, session: SessionStart): boolean {
    if (card.contour !== 'cheap' || this.parts.publish === undefined || !(this.parts.warned?.(card) ?? false))
      return false
    this.parts.publish(card, session)
    if (!this.launches.pullRequestSince(start.card_id, start.id))
      return this.launches.stoppedSince(start.card_id, start.id)
    const detail = `eddies-warn: card #${start.card_id} session ${card.session} ended at the Eddies warning; the shift committed, pushed and opened its pull request from ${card.worktree} before the stop`
    this.launches.append({ ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, detail }, legacy: false })
    return true
  }

  publishACommit(start: LatestSessionStart, card: StartedCard, session: SessionStart): boolean | string {
    if (card.contour !== 'cheap' || this.parts.publish === undefined || (this.parts.warned?.(card) ?? false) || !(this.parts.committed?.(card) ?? false))
      return false
    this.parts.publish(card, session)
    if (!this.launches.pullRequestSince(start.card_id, start.id))
      return this.launches.stoppedSince(start.card_id, start.id) || `the bus ran tree-pr over the commit in ${card.worktree} and it opened no pull request`
    const detail = `card #${start.card_id} session ${card.session} ended with no pull request and a commit in ${card.worktree}; the bus ran tree-pr and it opened the pull request`
    this.launches.append({ ts: this.ts(), type: CARD_SESSION_ENDED, actor: this.parts.actor, cardId: start.card_id, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${start.dedupe_key}`, payload: { session: card.session, pgid: card.pgid, stopped: false, published: true, detail }, legacy: false })
    return true
  }
}
