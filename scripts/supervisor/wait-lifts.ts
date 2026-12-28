import type { HoldBus, LiftableHold } from '../core/card/card-hold.js'
import type { WaitLift, WaitLiftKind } from '../core/events/stored-event.js'
import type { BusEventRow as EventRow, BusQueuedTask as QueuedTask } from '../core/ports/bus-contract.js'
import type { WaitRepository } from '../core/repositories/wait-repository.js'
import type { AlarmClearRepository } from './alarm-clears.js'
import type { ShardOnTerm } from './shard-term.js'
import { AMENDING_SOURCES } from '../core/card/card-automaton.js'
import { liftHoldsOn, outsideTouchesLift } from '../core/card/card-hold.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STOPPED, OPEN_QUESTION, OUTSIDE_TOUCHES, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, REJECTED, SHARD_ISSUED } from '../core/events/events.js'
import { isWaitLift } from '../core/events/stored-event.js'
import { AlarmClears } from './alarm-clears.js'
import { DEAD_END_ACTOR, DEAD_END_LIFTS } from './dead-ends.js'
import { renewalOf, renewalOfTermEnd, renewedShardAnswer, SHARD_TERM_ACTOR } from './shard-term.js'

type ClosedWaitReads = Pick<WaitRepository, 'events' | 'closedWaitIds'>

export type StandingWaits = ClosedWaitReads & Pick<WaitRepository, 'closeOwnerWait'>

export type WaitLiftRepository = StandingWaits & AlarmClearRepository & Pick<WaitRepository, 'openDecisionWaitsOfCard' | 'headPassed' | 'mergeOfPr' | 'inTransaction' | 'queueTask'>

export const WAIT_LIFT_ACTOR = 'worker:supervisor:wait-lifts'

const MERGE_NEED = 'merge'
const AMEND_LIFT: WaitLift = { on: ['amend'] }
export const MERGE_WAIT_LIFT: WaitLift = { on: ['pr-merged'] }
export const MERGES_ASKED_PER_STEP = 5
export const ASK_AGAIN_MS = 6 * 3_600_000
const STATES_A_LIFTED_STOP_QUEUES: readonly string[] = ['stopped', 'queued']
const ANSWER_ACTOR_PREFIX = 'worker:answer:'

export interface UnliftedWait {
  actor: string | null
  text: string
  card: number | null
}

export interface UnliftedWaitRow {
  recognises: (wait: UnliftedWait) => boolean
  lift: WaitLift
}

export interface LiftedStop {
  event: number
  card: number
  pr: number | null
  actor: string | null
}

export interface WaitLiftParts {
  waits: WaitLiftRepository
  decidedForTheCardSince: (card: number, eventId: number) => boolean
  unmergedDependencies: (card: number) => readonly number[]
  unliftedWaitRows: readonly UnliftedWaitRow[]
  cardMerged: (card: number) => boolean
  pathsOutsideTheTouches: (card: number, paths: readonly string[]) => readonly string[]
  launchGenerationOf: (card: number) => string | null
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

export interface LiftedStopReadings {
  waits: Pick<WaitLiftRepository, 'cardsWithAState' | 'currentHeadOf'>
  launchGenerationOf: WaitLiftParts['launchGenerationOf']
}

type Lifting = (wait: OpenedWait) => string | null

const DEAD_END_ROW: UnliftedWaitRow = { recognises: wait => wait.actor === DEAD_END_ACTOR, lift: { on: DEAD_END_LIFTS } }

export function liftOfAWaitOpenedBeforeLifts(wait: UnliftedWait, rows: readonly UnliftedWaitRow[]): WaitLift | null {
  return [DEAD_END_ROW, ...rows].find(row => row.recognises(wait))?.lift ?? null
}

export function taskAfterALiftedStop(stop: LiftedStop, { waits, launchGenerationOf }: LiftedStopReadings): QueuedTask | null {
  if (!STATES_A_LIFTED_STOP_QUEUES.includes(waits.cardsWithAState().get(stop.card) ?? ''))
    return null
  if (stop.actor?.startsWith(ANSWER_ACTOR_PREFIX) === true) {
    const head = stop.pr === null ? null : waits.currentHeadOf(stop.pr)
    return { queue: 'answer', cardId: stop.card, ...(stop.pr === null ? {} : { pr: stop.pr }), ...(head === null ? {} : { head }), stop: stop.event }
  }
  const generation = launchGenerationOf(stop.card)
  return generation === null ? null : { queue: 'launch', cardId: stop.card, generation }
}

function namedPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}

function isMergeWait(event: EventRow): boolean {
  return event.data?.need === MERGE_NEED && event.pr !== null
}

function closedWaits(waits: ClosedWaitReads): Set<unknown> {
  return new Set<unknown>([...waits.events({ types: [OWNER_WAIT_CLOSED] }).map(event => event.data?.id), ...waits.closedWaitIds()])
}

export function closeStandingWaits(waits: StandingWaits, now: Date, actor: string, answer: string | undefined): void {
  if (answer === undefined)
    return
  const closed = closedWaits(waits)
  for (const opened of waits.events({ types: [OWNER_WAIT_OPENED], actorPrefix: actor })) {
    if (!closed.has(opened.data?.id))
      waits.closeOwnerWait(now.toISOString(), actor, String(opened.data?.id), answer, opened.id)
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
  waits: ClosedWaitReads & Pick<WaitRepository, 'inTransaction'>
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

  constructor(private readonly clock: () => Date, private readonly parts: MergeReadingParts) {}

  step(): string[] {
    const now = this.clock()
    const ts = now.toISOString()
    const due = this.asks().filter(ask => (this.askedAt.get(askKey(ask)) ?? Number.NEGATIVE_INFINITY) + ASK_AGAIN_MS <= now.getTime()).slice(0, MERGES_ASKED_PER_STEP)
    return due.flatMap((ask) => {
      this.askedAt.set(askKey(ask), now.getTime())
      const seen = this.parts.mergeOnGitHub(this.withTheCardBranch(ask))
      if (seen === null || !this.parts.waits.inTransaction(() => this.parts.recordMerge(ts, seen)))
        return []
      return [`pull request #${seen.pr}${seen.card === null ? '' : ` of card #${seen.card}`} merged on GitHub at ${seen.mergedAt ?? 'an unknown time'} and the bus had no record of it: recorded`]
    })
  }

  private withTheCardBranch(ask: MergeAsk): MergeAsk {
    if (ask.pr !== null || ask.card === null)
      return ask
    const admitted = this.parts.waits.events({ types: [CARD_ADMITTED], card: ask.card, limit: 1 })[0]
    return { ...ask, branch: this.parts.branchOf(ask.card), admittedAt: admitted?.ts ?? null }
  }

  private asks(): MergeAsk[] {
    const recorded = new Set(this.parts.waits.events({ types: [PR_CLOSED] }).map(closed => closed.pr))
    const closed = closedWaits(this.parts.waits)
    const waits = this.parts.waits.events({ types: [OWNER_WAIT_OPENED] })
      .filter(opened => isMergeWait(opened) && !closed.has(opened.data?.id) && !recorded.has(opened.pr))
      .map(opened => ({ card: opened.card_id, pr: opened.pr, branch: null, admittedAt: null }))
    const asked = new Set(waits.map(wait => wait.card))
    const cards = this.parts.unendedCards().filter(card => !asked.has(card)).map(card => ({ card, pr: null, branch: null, admittedAt: null }))
    return [...new Map([...waits, ...cards].map(ask => [askKey(ask), ask])).values()]
  }
}

export class WaitLifts {
  private readonly liftings: Readonly<Record<WaitLiftKind, Lifting>>

  constructor(private readonly clock: () => Date, private readonly parts: WaitLiftParts) {
    this.liftings = {
      'new-head': wait => this.newHead(wait),
      'amend': wait => this.amended(wait),
      'passed-on-head': wait => this.passedOnHead(wait),
      'decision': wait => wait.card !== null && this.parts.decidedForTheCardSince(wait.card, wait.event) ? `lifted: a decision bound to card #${wait.card} was recorded` : null,
      'pr-merged': wait => wait.pr !== null && this.waits.mergeOfPr(wait.pr) !== null ? `lifted: pull request #${wait.pr} merged` : null,
      'dependency-merged': wait => wait.card !== null && this.parts.unmergedDependencies(wait.card).length === 0 ? `lifted: every dependency of card #${wait.card} is merged` : null,
      'card-merged': wait => wait.lift?.card !== undefined && this.parts.cardMerged(wait.lift.card) ? `lifted: card #${wait.lift.card} merged` : null,
      'touches-cover': wait => this.touchesCover(wait),
      'owner-answer': () => null,
    }
  }

  private get waits(): WaitLiftRepository {
    return this.parts.waits
  }

  step(): string[] {
    const ts = this.clock().toISOString()
    return [...this.ownerWaits(ts), ...this.holds(ts), ...this.stops(ts), ...new AlarmClears(this.waits, WAIT_LIFT_ACTOR).step(ts)]
  }

  private ownerWaits(ts: string): string[] {
    const closed = closedWaits(this.waits)
    return this.waits.events({ types: [OWNER_WAIT_OPENED] }).flatMap((event) => {
      const wait = this.openedWaitOf(event)
      if (wait === null || closed.has(wait.id))
        return []
      const answer = this.refusalOf(event) ?? this.liftOf(wait) ?? this.renewal(event)
      if (answer === null)
        return []
      return this.waits.inTransaction(() => this.waits.closeOwnerWait(ts, WAIT_LIFT_ACTOR, wait.id, answer, wait.event)) ? [`${wait.id}${wait.card === null ? '' : ` #${wait.card}`} ${answer}`] : []
    })
  }

  private holds(ts: string): string[] {
    const answerOf = (hold: LiftableHold): string | null => this.liftOf({ event: hold.event, id: `hold ${hold.event}`, card: hold.card, pr: null, lift: hold.lift ?? null })
    return liftHoldsOn(this.parts.holds, ts, this.clock(), answerOf, run => this.waits.inTransaction(run))
  }

  private stops(ts: string): string[] {
    const latest = new Map<number, EventRow>()
    for (const stop of this.waits.events({ types: [CARD_STOPPED] })) {
      if (stop.card_id !== null)
        latest.set(stop.card_id, stop)
    }
    return [...latest].flatMap(([card, stop]) => {
      const answer = this.liftOf({ event: stop.id, id: `stop ${stop.id}`, card, pr: stop.pr, lift: this.liftOfAStop(card, stop) })
      const task = answer === null ? null : taskAfterALiftedStop({ event: stop.id, card, pr: stop.pr, actor: stop.actor }, this.parts)
      if (task === null || !this.waits.queueTask(ts, task))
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
    const open = this.waits.openDecisionWaitsOfCard(card)
    if (open.length === 0)
      return false
    const closed = closedWaits(this.waits)
    return open.some(wait => !closed.has(wait.id))
  }

  private openedWaitOf(event: EventRow): OpenedWait | null {
    const id = event.data?.id
    if (typeof id !== 'string')
      return null
    const lift = event.data?.lift
    const carried = isWaitLift(lift) ? lift : isMergeWait(event) ? MERGE_WAIT_LIFT : liftOfAWaitOpenedBeforeLifts({ actor: event.actor, text: String(event.data?.text ?? ''), card: event.card_id }, this.parts.unliftedWaitRows)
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
    const issued = new Set(this.waits.events({ types: [SHARD_ISSUED], since: opened.id }).map(event => event.data?.id))
    return live.filter(shard => issued.has(shard.id))
  }

  private refusalOf(opened: EventRow): string | null {
    const refused = this.waits.events({ types: [REJECTED], keys: [`${REJECTED}:${opened.dedupe_key}`], limit: 1 })[0]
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
    const head = this.waits.currentHeadOf(wait.pr)
    const before = wait.lift?.head ?? this.waits.events({ types: [PR_OBSERVED], pr: wait.pr, before: wait.event, newestFirst: true, limit: 1 })[0]?.head ?? null
    return head !== null && before !== null && head !== before ? `lifted: a new head ${head} on pull request #${wait.pr}` : null
  }

  private newAnswerHead(wait: OpenedWait): string | null {
    if (wait.card === null)
      return null
    const answered = this.waits.events({ types: [CARD_ANSWERED], card: wait.card, since: wait.event, newestFirst: true, limit: 1 })[0]?.data?.to
    return typeof answered === 'string' && answered !== wait.lift?.head ? `lifted: a new head ${answered} on card #${wait.card}` : null
  }

  private amended(wait: OpenedWait): string | null {
    if (wait.card === null)
      return null
    const amend = this.waits.events({ types: [CARD_ADMITTED], card: wait.card, since: wait.event }).some(admitted => AMENDING_SOURCES.has(admitted.data?.source))
    return amend ? `lifted: card #${wait.card} was amended` : null
  }

  private passedOnHead(wait: OpenedWait): string | null {
    if (wait.pr === null)
      return null
    const head = this.waits.headPassed(wait.pr)
    return head === null ? null : `lifted: green witnesses and a review pass on ${head} of pull request #${wait.pr}`
  }
}
