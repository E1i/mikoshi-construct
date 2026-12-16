import type { DatabaseSync } from 'node:sqlite'
import type { BusContract } from '../../core/bus-contract.js'
import type { HeldCards, Tail, TailIntake, TailPass, UnstartedTails } from './tail-card.js'
import { appendCardEvent, cardBodyText, laid } from '../../core/card-bodies.js'
import { CARD_ADMITTED, CARD_DROPPED } from '../../core/events.js'
import { latestGitHubNumber } from './pr-close.js'
import { nextTailNumber, SUPERSEDED_TARGET, supersededReason, TAIL_ACTOR, TAIL_SOURCE, tailBodySha, tailCardLine, tailCardText, tailFiles, tailKey, tailParentOf, tailTextSha } from './tail-card.js'

export interface TailBus extends BusContract {
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
}

export function dropUnstartedTails(bus: BusContract, db: DatabaseSync, unstarted: UnstartedTails, ts: string, pass: TailPass, kept: number | null): number[] {
  return unstarted(pass.parent).filter(({ card }) => card !== kept).flatMap(({ card, bodySha }) => {
    const payload = { from: null, to: SUPERSEDED_TARGET, bodySha, reason: supersededReason(pass, kept) }
    return appendCardEvent(bus, db, TAIL_ACTOR, { type: CARD_DROPPED, cardId: card, ts, dedupeKey: `${CARD_DROPPED}:${card}:${SUPERSEDED_TARGET}:${pass.taskKey}`, payload }) ? [card] : []
  })
}

export interface BusTailParts {
  bus: TailBus
  db: DatabaseSync
  gitHub: Parameters<typeof latestGitHubNumber>[0]
  clock: () => Date
  cardStates: () => HeldCards
  unstartedTails: UnstartedTails
}

export class BusTailIntake implements TailIntake {
  constructor(private readonly parts: BusTailParts) {}

  file(tail: Tail): number | null {
    if (!tailFiles(tail)) {
      this.supersede(tail)
      return null
    }
    const { bus, db } = this.parts
    const body = cardBodyText(db, tail.parent)
    const parent = body === null ? null : tailParentOf(body)
    if (parent === null)
      throw new Error(`card #${tail.parent} has no admitted body in the bus, so no tail card is filed`)
    const onGitHub = latestGitHubNumber(this.parts.gitHub)
    return bus.inTransaction(db, () => {
      const id = nextTailNumber(this.parts.cardStates(), [tail.pr ?? 0, onGitHub])
      const text = tailCardText(id, parent, tail)
      const ts = this.parts.clock().toISOString()
      if (!appendCardEvent(bus, db, TAIL_ACTOR, laid(db, { type: CARD_ADMITTED, cardId: id, ts, dedupeKey: tailKey(tail.taskKey), payload: { card: tailCardLine(text), lane: null, depends: [tail.parent], decision: 'auto', contour: 'cheap', confirmation: 'auto', corrections: [], bodySha: tailBodySha(text), text, textSha: tailTextSha(text), source: TAIL_SOURCE } })))
        return null
      dropUnstartedTails(bus, db, this.parts.unstartedTails, ts, tail, id)
      return id
    })
  }

  supersede(pass: TailPass): number[] {
    const { bus, db } = this.parts
    return bus.inTransaction(db, () => dropUnstartedTails(bus, db, this.parts.unstartedTails, this.parts.clock().toISOString(), pass, null))
  }
}
