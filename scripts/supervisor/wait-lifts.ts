import type { DatabaseSync } from 'node:sqlite'
import type { BusEventsOf, BusInTransaction, BusEventRow as EventRow, BusQueuedTask as QueuedTask } from '../core/bus-contract.js'
import type { HoldBus, LiftableHold } from '../core/card-hold.js'
import type { CardReads } from '../core/card-reads.js'
import type { WaitLift, WaitLiftKind } from '../core/stored-event.js'
import type { AlarmClearBus } from './alarm-clears.js'
import type { ShardOnTerm } from './shard-term.js'
import { AMENDING_SOURCES } from '../core/card-automaton.js'
import { liftHoldsOn, outsideTouchesLift } from '../core/card-hold.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STOPPED, OPEN_QUESTION, OUTSIDE_TOUCHES, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, REJECTED, SHARD_ISSUED } from '../core/events.js'
import { isWaitLift } from '../core/stored-event.js'
import { AlarmClears } from './alarm-clears.js'
import { renewalOf, renewalOfTermEnd, renewedShardAnswer, SHARD_TERM_ACTOR } from './shard-term.js'

interface ClosedWaitReads {
  events: BusEventsOf
  cards: (db: DatabaseSync) => Pick<CardReads, 'closedWaitIds'>
}

export interface WaitLiftBus extends AlarmClearBus {
  cards: (db: DatabaseSync) => Pick<CardReads, 'closedWaitIds' | 'cardsWithAState' | 'openDecisionWaitsOfCard'>
  closeOwnerWait: (db: DatabaseSync, ts: string, actor: string, id: string, answer: string, request: number) => boolean
  headPassed: (db: DatabaseSync, pr: number) => string | null
  mergeOfPr: (db: DatabaseSync, pr: number) => number | null
  inTransaction: BusInTransaction
  queueTask: (db: DatabaseSync, ts: string, task: QueuedTask) => boolean
}

export const WAIT_LIFT_ACTOR = 'worker:supervisor:wait-lifts'

const MERGE_NEED = 'merge'
const AMEND_LIFT: WaitLift = { on: ['amend'] }
export const MERGE_WAIT_LIFT: WaitLift = { on: ['pr-merged'] }
export const MERGES_ASKED_PER_STEP = 5
export const ASK_AGAIN_MS = 6 * 3_600_000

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
  bus: WaitLiftBus
  decidedForTheCardSince: (card: number, eventId: number) => boolean
  unmergedDependencies: (card: number) => readonly number[]
  liftOfAnUnliftedWait: (wait: UnliftedWait) => WaitLift | null
  cardMerged: (card: number) => boolean
  pathsOutsideTheTouches: (card: number, paths: readonly string[]) => readonly string[]
  taskAfterALiftedStop: (stop: LiftedStop) => QueuedTask | null
  holds: HoldBus
  liveShards?: () => readonly ShardOnTerm[]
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

function isMergeWait(event: EventRow): boolean {
  return event.data?.need === MERGE_NEED && event.pr !== null
}

function closedWaits(bus: ClosedWaitReads, db: DatabaseSync): Set<unknown> {
  return new Set<unknown>([...bus.events(db, { types: [OWNER_WAIT_CLOSED] }).map(event => event.data?.id), ...bus.cards(db).closedWaitIds()])
}

export function closeStandingWaits(bus: ClosedWaitReads & Pick<WaitLiftBus, 'closeOwnerWait'>, db: DatabaseSync, now: Date, actor: string, answer: string | undefined): void {
  if (answer === undefined)
    return
  const closed = closedWaits(bus, db)
  for (const opened of bus.events(db, { types: [OWNER_WAIT_OPENED], actorPrefix: actor })) {
    if (!closed.has(opened.data?.id))
      bus.closeOwnerWait(db, now.toISOString(), actor, String(opened.data?.id), answer, opened.id)
  }
}

export interface MergeAsk {
  card: number | null
  pr: number | null
  branch: string | null
  admittedAt: string | null
}

export interface MergeSeen {
  pr: number
  card: number | null
  branch: string | null
  commit: string | null
  mergedBy: string | null
  mergedAt: string | null
}

export interface MergeReadingParts {
  bus: ClosedWaitReads & Pick<WaitLiftBus, 'inTransaction'>
  unendedCards: () => readonly number[]
  branchOf: (card: number) => string | null
  mergeOnGitHub: (ask: MergeAsk) => MergeSeen | null
  recordMerge: (ts: string, seen: MergeSeen) => boolean
}

function askKey(ask: Pick<MergeAsk, 'card' | 'pr'>): string {
  return ask.pr === null ? `card ${ask.card}` : `pr ${ask.pr}`
}

export class UnrecordedMerges {
  private readonly askedAt = new Map<string, number>()

  constructor(private readonly db: DatabaseSync, private readonly clock: () => Date, private readonly parts: MergeReadingParts) {}

  step(): string[] {
    const now = this.clock()
    const ts = now.toISOString()
    const due = this.asks().filter(ask => (this.askedAt.get(askKey(ask)) ?? Number.NEGATIVE_INFINITY) + ASK_AGAIN_MS <= now.getTime()).slice(0, MERGES_ASKED_PER_STEP)
    return due.flatMap((ask) => {
      this.askedAt.set(askKey(ask), now.getTime())
      const seen = this.parts.mergeOnGitHub(this.withTheCardBranch(ask))
      if (seen === null || !this.parts.bus.inTransaction(this.db, () => this.parts.recordMerge(ts, seen)))
        return []
      return [`pull request #${seen.pr}${seen.card === null ? '' : ` of card #${seen.card}`} merged on GitHub at ${seen.mergedAt ?? 'an unknown time'} and the bus had no record of it: recorded`]
    })
  }

  private withTheCardBranch(ask: MergeAsk): MergeAsk {
    if (ask.pr !== null || ask.card === null)
      return ask
    const admitted = this.parts.bus.events(this.db, { types: [CARD_ADMITTED], card: ask.card, limit: 1 })[0]
    return { ...ask, branch: this.parts.branchOf(ask.card), admittedAt: admitted?.ts ?? null }
  }

  private asks(): MergeAsk[] {
    const recorded = new Set(this.parts.bus.events(this.db, { types: [PR_CLOSED] }).map(closed => closed.pr))
    const closed = closedWaits(this.parts.bus, this.db)
    const waits = this.parts.bus.events(this.db, { types: [OWNER_WAIT_OPENED] })
      .filter(opened => isMergeWait(opened) && !closed.has(opened.data?.id) && !recorded.has(opened.pr))
      .map(opened => ({ card: opened.card_id, pr: opened.pr, branch: null, admittedAt: null }))
    const asked = new Set(waits.map(wait => wait.card))
    const cards = this.parts.unendedCards().filter(card => !asked.has(card)).map(card => ({ card, pr: null, branch: null, admittedAt: null }))
    return [...new Map([...waits, ...cards].map(ask => [askKey(ask), ask])).values()]
  }
}

export class WaitLifts {
  private readonly liftings: Readonly<Record<WaitLiftKind, Lifting>>

  constructor(private readonly db: DatabaseSync, private readonly clock: () => Date, private readonly parts: WaitLiftParts) {
    this.liftings = {
      'new-head': wait => this.newHead(wait),
      'amend': wait => this.amended(wait),
      'passed-on-head': wait => this.passedOnHead(wait),
      'decision': wait => wait.card !== null && this.parts.decidedForTheCardSince(wait.card, wait.event) ? `lifted: a decision bound to card #${wait.card} was recorded` : null,
      'pr-merged': wait => wait.pr !== null && this.bus.mergeOfPr(this.db, wait.pr) !== null ? `lifted: pull request #${wait.pr} merged` : null,
      'dependency-merged': wait => wait.card !== null && this.parts.unmergedDependencies(wait.card).length === 0 ? `lifted: every dependency of card #${wait.card} is merged` : null,
      'card-merged': wait => wait.lift?.card !== undefined && this.parts.cardMerged(wait.lift.card) ? `lifted: card #${wait.lift.card} merged` : null,
      'touches-cover': wait => this.touchesCover(wait),
      'owner-answer': () => null,
    }
  }

  private get bus(): WaitLiftBus {
    return this.parts.bus
  }

  step(): string[] {
    const ts = this.clock().toISOString()
    return [...this.ownerWaits(ts), ...this.holds(ts), ...this.stops(ts), ...new AlarmClears(this.db, this.bus, WAIT_LIFT_ACTOR).step(ts)]
  }

  private ownerWaits(ts: string): string[] {
    const closed = closedWaits(this.bus, this.db)
    return this.bus.events(this.db, { types: [OWNER_WAIT_OPENED] }).flatMap((event) => {
      const wait = this.openedWaitOf(event)
      if (wait === null || closed.has(wait.id))
        return []
      const answer = this.refusalOf(event) ?? this.liftOf(wait) ?? this.renewal(event)
      if (answer === null)
        return []
      return this.bus.inTransaction(this.db, () => this.bus.closeOwnerWait(this.db, ts, WAIT_LIFT_ACTOR, wait.id, answer, wait.event)) ? [`${wait.id}${wait.card === null ? '' : ` #${wait.card}`} ${answer}`] : []
    })
  }

  private holds(ts: string): string[] {
    const answerOf = (hold: LiftableHold): string | null => this.liftOf({ event: hold.event, id: `hold ${hold.event}`, card: hold.card, pr: null, lift: hold.lift ?? null })
    return liftHoldsOn(this.parts.holds, ts, this.clock(), answerOf, run => this.bus.inTransaction(this.db, run))
  }

  private stops(ts: string): string[] {
    const latest = new Map<number, EventRow>()
    for (const stop of this.bus.events(this.db, { types: [CARD_STOPPED] })) {
      if (stop.card_id !== null)
        latest.set(stop.card_id, stop)
    }
    return [...latest].flatMap(([card, stop]) => {
      const answer = this.liftOf({ event: stop.id, id: `stop ${stop.id}`, card, pr: stop.pr, lift: this.liftOfAStop(card, stop) })
      const task = answer === null ? null : this.parts.taskAfterALiftedStop({ event: stop.id, card, pr: stop.pr, actor: stop.actor })
      if (task === null || !this.bus.queueTask(this.db, ts, task))
        return []
      return [`stop ${stop.id} #${card} ${answer}; queued: ${task.queue}`]
    })
  }

  private liftOfAStop(card: number, stop: EventRow): WaitLift | null {
    if (stop.data?.code === OPEN_QUESTION)
      return this.decisionWaitOpenOn(card) ? null : AMEND_LIFT
    const paths = stop.data?.code === OUTSIDE_TOUCHES ? namedPaths(stop.data.paths) : []
    return paths.length === 0 ? null : outsideTouchesLift(paths)
  }

  private decisionWaitOpenOn(card: number): boolean {
    const open = this.bus.cards(this.db).openDecisionWaitsOfCard(card)
    if (open.length === 0)
      return false
    const closed = closedWaits(this.bus, this.db)
    return open.some(wait => !closed.has(wait.id))
  }

  private openedWaitOf(event: EventRow): OpenedWait | null {
    const id = event.data?.id
    if (typeof id !== 'string')
      return null
    const lift = event.data?.lift
    const carried = isWaitLift(lift) ? lift : isMergeWait(event) ? MERGE_WAIT_LIFT : this.parts.liftOfAnUnliftedWait({ actor: event.actor, text: String(event.data?.text ?? ''), card: event.card_id })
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

  private renewal(opened: EventRow): string | null {
    if (opened.actor !== SHARD_TERM_ACTOR || this.parts.liveShards === undefined)
      return null
    const text = String(opened.data?.text ?? '')
    const live = this.parts.liveShards()
    const by = renewalOf(text, live) ?? renewalOfTermEnd(text, this.issuedAfter(opened, live))
    return by === null ? null : renewedShardAnswer(by)
  }

  private issuedAfter(opened: EventRow, live: readonly ShardOnTerm[]): ShardOnTerm[] {
    const issued = new Set(this.bus.events(this.db, { types: [SHARD_ISSUED], since: opened.id }).map(event => event.data?.id))
    return live.filter(shard => issued.has(shard.id))
  }

  private refusalOf(opened: EventRow): string | null {
    const refused = this.bus.events(this.db, { types: [REJECTED], keys: [`${REJECTED}:${opened.dedupe_key}`], limit: 1 })[0]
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
    const head = this.bus.currentHeadOf(this.db, wait.pr)
    const before = wait.lift?.head ?? this.bus.events(this.db, { types: [PR_OBSERVED], pr: wait.pr, before: wait.event, newestFirst: true, limit: 1 })[0]?.head ?? null
    return head !== null && before !== null && head !== before ? `lifted: a new head ${head} on pull request #${wait.pr}` : null
  }

  private newAnswerHead(wait: OpenedWait): string | null {
    if (wait.card === null)
      return null
    const answered = this.bus.events(this.db, { types: [CARD_ANSWERED], card: wait.card, since: wait.event, newestFirst: true, limit: 1 })[0]?.data?.to
    return typeof answered === 'string' && answered !== wait.lift?.head ? `lifted: a new head ${answered} on card #${wait.card}` : null
  }

  private amended(wait: OpenedWait): string | null {
    if (wait.card === null)
      return null
    const amend = this.bus.events(this.db, { types: [CARD_ADMITTED], card: wait.card, since: wait.event }).some(admitted => AMENDING_SOURCES.has(admitted.data?.source))
    return amend ? `lifted: card #${wait.card} was amended` : null
  }

  private passedOnHead(wait: OpenedWait): string | null {
    if (wait.pr === null)
      return null
    const head = this.bus.headPassed(this.db, wait.pr)
    return head === null ? null : `lifted: green witnesses and a review pass on ${head} of pull request #${wait.pr}`
  }
}
