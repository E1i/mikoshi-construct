import type { DatabaseSync } from 'node:sqlite'
import type { WaitLift, WaitLiftKind } from '../core/db.js'
import type { EventRow } from '../core/events-query.js'
import type { QueuedTask } from '../core/queue.js'
import { liftableHolds, outsideTouchesLift, releaseHoldAndQueueAgain } from '../core/card-hold.js'
import { closedWaitIds } from '../core/card-readings.js'
import { closeOwnerWait, currentHeadOf, headPassed, inTransaction, isWaitLift, mergeOfPr } from '../core/db.js'
import { events } from '../core/events-query.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STOPPED, OUTSIDE_TOUCHES, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_OBSERVED, REJECTED } from '../core/events.js'
import { queueTask } from '../core/queue.js'

export const WAIT_LIFT_ACTOR = 'worker:supervisor:wait-lifts'

const AMEND_ADMISSION = 'amend'

export interface UnliftedWait {
  actor: string | null
  text: string
  card: number | null
}

export interface LiftedStop {
  event: number
  card: number
  pr: number | null
  actor: string | null
}

export interface WaitLiftParts {
  decidedForTheCardSince: (card: number, eventId: number) => boolean
  unmergedDependencies: (card: number) => readonly number[]
  liftOfAnUnliftedWait: (wait: UnliftedWait) => WaitLift | null
  cardMerged: (card: number) => boolean
  pathsOutsideTheTouches: (card: number, paths: readonly string[]) => readonly string[]
  taskAfterALiftedStop: (stop: LiftedStop) => QueuedTask | null
}

export interface OpenedWait {
  event: number
  id: string
  card: number | null
  pr: number | null
  lift: WaitLift | null
}

type Lifting = (wait: OpenedWait) => string | null

function namedPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}

export class WaitLifts {
  private readonly liftings: Readonly<Record<WaitLiftKind, Lifting>>

  constructor(private readonly db: DatabaseSync, private readonly clock: () => Date, private readonly parts: WaitLiftParts) {
    this.liftings = {
      'new-head': wait => this.newHead(wait),
      'amend': wait => this.amended(wait),
      'passed-on-head': wait => this.passedOnHead(wait),
      'decision': wait => wait.card !== null && this.parts.decidedForTheCardSince(wait.card, wait.event) ? `lifted: a decision bound to card #${wait.card} was recorded` : null,
      'pr-merged': wait => wait.pr !== null && mergeOfPr(this.db, wait.pr) !== null ? `lifted: pull request #${wait.pr} merged` : null,
      'dependency-merged': wait => wait.card !== null && this.parts.unmergedDependencies(wait.card).length === 0 ? `lifted: every dependency of card #${wait.card} is merged` : null,
      'card-merged': wait => wait.lift?.card !== undefined && this.parts.cardMerged(wait.lift.card) ? `lifted: card #${wait.lift.card} merged` : null,
      'touches-cover': wait => this.touchesCover(wait),
      'owner-answer': () => null,
    }
  }

  step(): string[] {
    const ts = this.clock().toISOString()
    return [...this.ownerWaits(ts), ...this.holds(ts), ...this.outsideTouchesStops(ts)]
  }

  private ownerWaits(ts: string): string[] {
    const closed = new Set<unknown>([...events(this.db, { types: [OWNER_WAIT_CLOSED] }).map(event => event.data?.id), ...closedWaitIds(this.db)])
    return events(this.db, { types: [OWNER_WAIT_OPENED] }).flatMap((event) => {
      const wait = this.openedWaitOf(event)
      if (wait === null || closed.has(wait.id))
        return []
      const answer = this.refusalOf(event) ?? this.liftOf(wait)
      if (answer === null)
        return []
      return inTransaction(this.db, () => closeOwnerWait(this.db, ts, WAIT_LIFT_ACTOR, wait.id, answer, wait.event)) ? [`${wait.id}${wait.card === null ? '' : ` #${wait.card}`} ${answer}`] : []
    })
  }

  private holds(ts: string): string[] {
    return liftableHolds(this.db).flatMap((hold) => {
      const answer = this.liftOf({ event: hold.event, id: `hold ${hold.event}`, card: hold.card, pr: null, lift: hold.lift })
      if (answer === null)
        return []
      const after = `lift-${hold.event}`
      const { released, requeued } = inTransaction(this.db, () => releaseHoldAndQueueAgain(this.db, ts, hold.card, { dedupeKey: `card.released:${after}`, reason: answer, request: null, after }))
      return released ? [`hold ${hold.event} #${hold.card} ${answer}${requeued.length === 0 ? '' : `; queued again: ${requeued.join(', ')}`}`] : []
    })
  }

  private outsideTouchesStops(ts: string): string[] {
    const latest = new Map<number, EventRow>()
    for (const stop of events(this.db, { types: [CARD_STOPPED] })) {
      if (stop.card_id !== null)
        latest.set(stop.card_id, stop)
    }
    return [...latest].flatMap(([card, stop]) => {
      if (stop.data?.code !== OUTSIDE_TOUCHES)
        return []
      const paths = namedPaths(stop.data.paths)
      const answer = paths.length === 0 ? null : this.liftOf({ event: stop.id, id: `stop ${stop.id}`, card, pr: stop.pr, lift: outsideTouchesLift(paths) })
      const task = answer === null ? null : this.parts.taskAfterALiftedStop({ event: stop.id, card, pr: stop.pr, actor: stop.actor })
      if (task === null || !queueTask(this.db, ts, task))
        return []
      return [`stop ${stop.id} #${card} ${answer}; queued: ${task.queue}`]
    })
  }

  private openedWaitOf(event: EventRow): OpenedWait | null {
    const id = event.data?.id
    if (typeof id !== 'string')
      return null
    const lift = event.data?.lift
    const carried = isWaitLift(lift) ? lift : this.parts.liftOfAnUnliftedWait({ actor: event.actor, text: String(event.data?.text ?? ''), card: event.card_id })
    return { event: event.id, id, card: event.card_id, pr: event.pr, lift: carried }
  }

  liftOf(wait: OpenedWait): string | null {
    for (const kind of wait.lift?.on ?? []) {
      const answer = this.liftings[kind](wait)
      if (answer !== null)
        return answer
    }
    return null
  }

  private refusalOf(opened: EventRow): string | null {
    const refused = events(this.db, { types: [REJECTED], keys: [`${REJECTED}:${opened.dedupe_key}`], limit: 1 })[0]
    return refused === undefined ? null : `refused by the reducer: ${String(refused.data?.reason)}`
  }

  private touchesCover(wait: OpenedWait): string | null {
    const paths = wait.lift?.paths ?? []
    if (wait.card === null || paths.length === 0 || this.parts.pathsOutsideTheTouches(wait.card, paths).length > 0)
      return null
    return `lifted: the touches of card #${wait.card} cover ${paths.join(', ')}`
  }

  private newHead(wait: OpenedWait): string | null {
    if (wait.pr === null)
      return this.newAnswerHead(wait)
    const head = currentHeadOf(this.db, wait.pr)
    const before = wait.lift?.head ?? events(this.db, { types: [PR_OBSERVED], pr: wait.pr, before: wait.event, newestFirst: true, limit: 1 })[0]?.head ?? null
    return head !== null && before !== null && head !== before ? `lifted: a new head ${head} on pull request #${wait.pr}` : null
  }

  private newAnswerHead(wait: OpenedWait): string | null {
    if (wait.card === null)
      return null
    const answered = events(this.db, { types: [CARD_ANSWERED], card: wait.card, since: wait.event, newestFirst: true, limit: 1 })[0]?.data?.to
    return typeof answered === 'string' && answered !== wait.lift?.head ? `lifted: a new head ${answered} on card #${wait.card}` : null
  }

  private amended(wait: OpenedWait): string | null {
    if (wait.card === null)
      return null
    const amend = events(this.db, { types: [CARD_ADMITTED], card: wait.card, since: wait.event }).some(admitted => admitted.data?.source === AMEND_ADMISSION)
    return amend ? `lifted: card #${wait.card} was amended` : null
  }

  private passedOnHead(wait: OpenedWait): string | null {
    if (wait.pr === null)
      return null
    const head = headPassed(this.db, wait.pr)
    return head === null ? null : `lifted: green witnesses and a review pass on ${head} of pull request #${wait.pr}`
  }
}
