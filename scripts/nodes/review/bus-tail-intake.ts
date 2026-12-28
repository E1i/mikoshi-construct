import type { ReviewReadings } from '../../core/repositories/review-repository.js'
import type { HeldCards, Tail, TailIntake, TailPass } from './tail-card.js'
import { CARD_ADMITTED, CARD_DROPPED } from '../../core/events/events.js'
import { latestGitHubNumber } from './pr-close.js'
import { nextTailNumber, SUPERSEDED_TARGET, supersededReason, TAIL_ACTOR, TAIL_SOURCE, tailBodySha, tailCardLine, tailCardText, tailFiles, tailKey, tailParentOf, tailTextSha } from './tail-card.js'

export { SUPERSEDED_TARGET } from './tail-card.js'

export type TailRecords = Pick<ReviewReadings, 'appendCardEvent' | 'bodyOf' | 'inTransaction' | 'unstartedCardsFiledBy'>

export function dropUnstartedTails(reviews: Pick<TailRecords, 'appendCardEvent' | 'unstartedCardsFiledBy'>, ts: string, pass: TailPass, kept: number | null): number[] {
  const unstarted = reviews.unstartedCardsFiledBy({ actor: TAIL_ACTOR, source: TAIL_SOURCE, parent: pass.parent })
  return unstarted.filter(({ card }) => card !== kept).flatMap(({ card, bodySha }) => {
    const payload = { from: null, to: SUPERSEDED_TARGET, bodySha, reason: supersededReason(pass, kept) }
    return reviews.appendCardEvent(TAIL_ACTOR, { type: CARD_DROPPED, cardId: card, ts, dedupeKey: `${CARD_DROPPED}:${card}:${SUPERSEDED_TARGET}:${pass.taskKey}`, payload }) ? [card] : []
  })
}

export interface BusTailParts {
  reviews: TailRecords
  gitHub: Parameters<typeof latestGitHubNumber>[0]
  clock: () => Date
  cardStates: () => HeldCards
}

export class BusTailIntake implements TailIntake {
  constructor(private readonly parts: BusTailParts) {}

  file(tail: Tail): number | null {
    if (!tailFiles(tail)) {
      this.supersede(tail)
      return null
    }
    const { reviews } = this.parts
    const body = reviews.bodyOf(tail.parent)
    const parent = body === null ? null : tailParentOf(body)
    if (parent === null)
      throw new Error(`card #${tail.parent} has no admitted body in the bus, so no tail card is filed`)
    const onGitHub = latestGitHubNumber(this.parts.gitHub)
    return reviews.inTransaction(() => {
      const id = nextTailNumber(this.parts.cardStates(), [tail.pr ?? 0, onGitHub])
      const text = tailCardText(id, parent, tail)
      const ts = this.parts.clock().toISOString()
      if (!reviews.appendCardEvent(TAIL_ACTOR, { type: CARD_ADMITTED, cardId: id, ts, dedupeKey: tailKey(tail.taskKey), payload: { card: tailCardLine(text), lane: null, depends: [tail.parent], decision: 'auto', contour: 'cheap', confirmation: 'auto', corrections: [], bodySha: tailBodySha(text), text, textSha: tailTextSha(text), source: TAIL_SOURCE } }))
        return null
      dropUnstartedTails(reviews, ts, tail, id)
      return id
    })
  }

  supersede(pass: TailPass): number[] {
    const { reviews } = this.parts
    return reviews.inTransaction(() => dropUnstartedTails(reviews, this.parts.clock().toISOString(), pass, null))
  }
}
