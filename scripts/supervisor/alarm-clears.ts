import type { BusEventRow as EventRow } from '../core/ports/bus-contract.js'
import type { RoundRepository } from '../core/repositories/round-repository.js'
import type { WaitRepository } from '../core/repositories/wait-repository.js'
import type { UnreadWord } from '../owner/channel.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_STARTED, MERGE_DONE, PR_CLOSED, PR_OBSERVED } from '../core/events/events.js'

export type AlarmClearRepository = Pick<WaitRepository, 'events' | 'cardsWithAState' | 'currentHeadOf' | 'clearAlarm'>

export const OWNER_WORD_UNREAD_ALARM = 'owner_word_unread'
export const UNREAD_WORDS_ACTOR = 'worker:supervisor:unread-words'
export const ALARMS_CLEARED_BY_THEIR_WRITER: readonly string[] = ['foreign-divergence', OWNER_WORD_UNREAD_ALARM]
export const IDLE_SLOT_ALARM = 'idle_slot'
export const DEPENDENCY_DROPPED_ALARM = 'dependency_dropped'
export const READY_UNMERGED_ALARM = 'ready_unmerged'
export const OUTSIDE_TOUCHES_CAUSE = 'outside_touches'
export const LAUNCH_REFUSAL_ALARMS: readonly string[] = ['held_tree_changed', 'sandbox_unmet', 'client_refused']

const ENDED_STATES: readonly string[] = ['merged', 'closed', 'dropped']
const CARD_ENDINGS: readonly string[] = [MERGE_DONE, PR_CLOSED, CARD_CLOSED, CARD_DROPPED]

type StateOfCard = (card: number) => string | undefined

function endsItsCard(event: EventRow): boolean {
  return CARD_ENDINGS.includes(event.type) && (event.type !== PR_CLOSED || event.data?.merged === true)
}

function raisedOnALaunchRefusal(alarm: EventRow): boolean {
  return LAUNCH_REFUSAL_ALARMS.includes(String(alarm.data?.reason))
}

function liftedByAnAmend(alarm: EventRow): boolean {
  return raisedOnALaunchRefusal(alarm) || (alarm.data?.reason === READY_UNMERGED_ALARM && alarm.data.cause === OUTSIDE_TOUCHES_CAUSE)
}

function cardNumberOf(value: unknown): number {
  return Number(String(value).replace(/^#/, ''))
}

export class AlarmClears {
  constructor(private readonly waits: AlarmClearRepository, private readonly actor: string) {}

  step(ts: string): string[] {
    const cleared = new Set(this.waits.events({ types: [BOARD_ALARM_CLEARED] }).map(clearing => clearing.data?.alarm))
    let states: ReadonlyMap<number, string> | undefined
    const stateOf: StateOfCard = (card) => {
      states ??= this.waits.cardsWithAState()
      return states.get(card)
    }
    return this.waits.events({ types: [BOARD_ALARM] }).flatMap((alarm) => {
      if (cleared.has(alarm.dedupe_key) || ALARMS_CLEARED_BY_THEIR_WRITER.includes(String(alarm.data?.reason)))
        return []
      const end = this.endOfTheCause(alarm, stateOf)
      return end !== null && this.clear(ts, alarm) ? [`alarm ${alarm.id} cleared: ${end}`] : []
    })
  }

  private clear(ts: string, alarm: EventRow): boolean {
    const digest = alarm.data?.digest
    return this.waits.clearAlarm({ ts, type: BOARD_ALARM_CLEARED, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM_CLEARED}:${alarm.dedupe_key}`, payload: { reason: alarm.data?.reason, ...(digest === undefined ? {} : { digest }), alarm: alarm.dedupe_key }, legacy: false })
  }

  private endOfTheCause(alarm: EventRow, stateOf: StateOfCard): string | null {
    const { card_id: card, pr } = alarm
    const onThePullRequest = pr === null ? null : this.pullRequestClosed(alarm, pr) ?? this.headMoved(alarm, pr)
    if (onThePullRequest !== null || card === null)
      return onThePullRequest
    return this.cardEnded(alarm, card, stateOf) ?? this.admittedAgain(alarm, card) ?? this.started(alarm, card) ?? this.dependencyLeft(alarm, card)
  }

  private pullRequestClosed(alarm: EventRow, pr: number): string | null {
    const closed = this.waits.events({ types: [PR_CLOSED], pr, since: alarm.id, newestFirst: true, limit: 1 })[0]
    if (closed === undefined)
      return null
    if (closed.data?.merged === true)
      return `pull request #${pr} merged`
    const reopened = this.waits.events({ types: [PR_OBSERVED], pr, since: closed.id, limit: 1 }).length > 0
    return reopened ? null : `pull request #${pr} closed`
  }

  private headMoved(alarm: EventRow, pr: number): string | null {
    const { head } = alarm
    if (head === null)
      return null
    const current = this.waits.currentHeadOf(pr)
    if (current === null || current === head)
      return null
    const observedOnceRaised = [{ since: alarm.id }, { head }].some(where => this.waits.events({ types: [PR_OBSERVED], pr, ...where, limit: 1 }).length > 0)
    return observedOnceRaised ? `pull request #${pr} has a new head ${current}` : null
  }

  private cardEnded(alarm: EventRow, card: number, stateOf: StateOfCard): string | null {
    if (!this.waits.events({ types: CARD_ENDINGS, card, since: alarm.id }).some(endsItsCard) || this.hadEndedBefore(alarm, card))
      return null
    const state = stateOf(card)
    return state !== undefined && ENDED_STATES.includes(state) ? `card #${card} is ${state}` : null
  }

  private hadEndedBefore(alarm: EventRow, card: number): boolean {
    const turns = this.waits.events({ types: [...CARD_ENDINGS, CARD_ADMITTED], card, before: alarm.id }).filter(event => event.type === CARD_ADMITTED || endsItsCard(event))
    const last = turns.at(-1)
    return last !== undefined && last.type !== CARD_ADMITTED
  }

  private admittedAgain(alarm: EventRow, card: number): string | null {
    if (!liftedByAnAmend(alarm))
      return null
    return this.waits.events({ types: [CARD_ADMITTED], card, since: alarm.id, limit: 1 }).length > 0 ? `card #${card} was admitted again` : null
  }

  private started(alarm: EventRow, card: number): string | null {
    if (alarm.data?.reason !== IDLE_SLOT_ALARM && !raisedOnALaunchRefusal(alarm))
      return null
    return this.waits.events({ types: [CARD_STARTED], card, since: alarm.id, limit: 1 }).length > 0 ? `card #${card} started` : null
  }

  private dependencyLeft(alarm: EventRow, card: number): string | null {
    if (alarm.data?.reason !== DEPENDENCY_DROPPED_ALARM)
      return null
    const parent = cardNumberOf(alarm.dedupe_key.split(':').at(-1))
    const depends = this.waits.events({ types: [CARD_ADMITTED], card, since: alarm.id, newestFirst: true, limit: 1 })[0]?.data?.depends
    return Array.isArray(depends) && !depends.map(cardNumberOf).includes(parent) ? `card #${card} no longer depends on #${parent}` : null
  }
}

export type UnreadWordAlarms = Pick<RoundRepository, 'append' | 'events'>

export function unreadWordLine({ said, text }: UnreadWord): string {
  return `unrecognised: no reader has taken the owner word "${text}", said at ${said}`
}

export class UnreadWords {
  constructor(private readonly alarms: UnreadWordAlarms, private readonly clock: () => Date, private readonly unread: (now: Date) => readonly UnreadWord[]) {}

  step(): string[] {
    const now = this.clock()
    const ts = now.toISOString()
    const unread = this.unread(now)
    const names = new Set<unknown>(unread.map(word => word.name))
    const cleared = new Set(this.alarms.events({ types: [BOARD_ALARM_CLEARED], actorPrefix: UNREAD_WORDS_ACTOR }).map(clearing => clearing.data?.alarm))
    const raised = this.alarms.events({ types: [BOARD_ALARM], actorPrefix: UNREAD_WORDS_ACTOR })
    const standing = raised.filter(alarm => !cleared.has(alarm.dedupe_key))
    const alarmed = new Set(standing.map(alarm => alarm.data?.ref))
    return [
      ...standing.filter(alarm => !names.has(alarm.data?.ref)).flatMap(alarm => this.clear(ts, alarm)),
      ...unread.filter(word => !alarmed.has(word.name)).flatMap(word => this.raise(ts, word, raised.filter(alarm => alarm.data?.ref === word.name).length)),
    ]
  }

  private raise(ts: string, word: UnreadWord, raisedBefore: number): string[] {
    const detail = unreadWordLine(word)
    return this.append(ts, BOARD_ALARM, `${BOARD_ALARM}:${OWNER_WORD_UNREAD_ALARM}:${word.name}:${raisedBefore}`, { reason: OWNER_WORD_UNREAD_ALARM, ref: word.name, detail }) ? [`${BOARD_ALARM} ${detail}`] : []
  }

  private clear(ts: string, alarm: EventRow): string[] {
    return this.append(ts, BOARD_ALARM_CLEARED, `${BOARD_ALARM_CLEARED}:${alarm.dedupe_key}`, { reason: OWNER_WORD_UNREAD_ALARM, alarm: alarm.dedupe_key }) ? [`alarm ${alarm.id} cleared: the owner word was used or its term ended`] : []
  }

  private append(ts: string, type: string, dedupeKey: string, payload: Record<string, unknown>): boolean {
    return this.alarms.append({ ts, type, actor: UNREAD_WORDS_ACTOR, cardId: null, pr: null, head: null, dedupeKey, payload, legacy: false })
  }
}
