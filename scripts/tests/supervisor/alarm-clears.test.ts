import type { BusEventDraft, BusEventRow, BusEventsWhere } from '../../core/ports/bus-contract.js'
import type { UnreadWord } from '../../owner/channel.js'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, MERGE_DONE, PR_CLOSED, PR_OBSERVED } from '../../core/events/events.js'
import { AlarmClears, ALARMS_CLEARED_BY_THEIR_WRITER, DEPENDENCY_DROPPED_ALARM, IDLE_SLOT_ALARM, LAUNCH_REFUSAL_ALARMS, OUTSIDE_TOUCHES_CAUSE, OWNER_WORD_UNREAD_ALARM, READY_UNMERGED_ALARM, UNREAD_WORDS_ACTOR, unreadWordLine, UnreadWords } from '../../supervisor/alarm-clears.js'

const TS = '2026-12-24T10:00:00.000Z'
const ACTOR = 'worker:supervisor:wait-lifts'
const CARD = 7
const PR = 70
const ALARM = 10
const OLD_HEAD = 'a'.repeat(40)
const NEW_HEAD = 'b'.repeat(40)
const OTHER_REASON = 'other'

type Moment = Partial<BusEventRow> & Pick<BusEventRow, 'id' | 'type'>

const asked: BusEventsWhere[] = []

afterEach(() => {
  asked.splice(0)
})

function event({ data = null, ...moment }: Moment): BusEventRow {
  return { ts: TS, actor: null, card_id: null, pr: null, head: null, dedupe_key: `${moment.type}:${moment.id}`, legacy: false, payload: JSON.stringify(data), data, ...moment }
}

function matching(journal: readonly BusEventRow[], query: BusEventsWhere): BusEventRow[] {
  const found = journal.filter(each => (query.types === undefined || query.types.includes(each.type))
    && (query.card === undefined || each.card_id === query.card)
    && (query.pr === undefined || each.pr === query.pr)
    && (query.head === undefined || each.head === query.head)
    && (query.since === undefined || each.id > query.since)
    && (query.before === undefined || each.id < query.before))
  return (query.newestFirst === true ? found.reverse() : found).slice(0, query.limit)
}

interface Clearing { lines: string[], cleared: BusEventDraft[] }

function clearingOf(moments: readonly Moment[], { state, currentHead = null }: { state?: string, currentHead?: string | null } = {}): Clearing {
  const journal = moments.map(event).sort((a, b) => a.id - b.id)
  const cleared: BusEventDraft[] = []
  const clears = new AlarmClears({
    events: (query = {}) => {
      asked.push(query)
      return matching(journal, query)
    },
    cardsWithAState: () => new Map(state === undefined ? [] : [[CARD, state]]),
    currentHeadOf: () => currentHead,
    clearAlarm: draft => cleared.push(draft) > 0,
  }, ACTOR)
  const lines = clears.step(TS)
  expect(asked.filter(({ limit }) => limit !== undefined && limit !== 1)).toEqual([])
  return { lines, cleared }
}

function linesOf(...args: Parameters<typeof clearingOf>): string[] {
  return clearingOf(...args).lines
}

const onThePr = (moment: Partial<Moment> = {}): Moment => ({ id: ALARM, type: BOARD_ALARM, pr: PR, data: { reason: OTHER_REASON }, ...moment })
const onTheCard = (reason: string, data: Record<string, unknown> = {}): Moment => ({ id: ALARM, type: BOARD_ALARM, card_id: CARD, data: { reason, ...data } })
const cleared = (end: string): string[] => [`alarm ${ALARM} cleared: ${end}`]

describe('an alarm is cleared through a repository that has no database behind it', () => {
  it('the clearing names the alarm and carries its digest only when the alarm has one', () => {
    const merged: Moment = { id: 11, type: PR_CLOSED, pr: PR, data: { merged: true } }
    const clearing = { ts: TS, type: BOARD_ALARM_CLEARED, actor: ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM_CLEARED}:${BOARD_ALARM}:${ALARM}`, legacy: false }
    const alarm = `${BOARD_ALARM}:${ALARM}`

    expect(clearingOf([onThePr(), merged]).cleared).toStrictEqual([{ ...clearing, payload: { reason: OTHER_REASON, alarm } }])
    expect(clearingOf([onThePr({ data: { reason: OTHER_REASON, digest: 'd1' } }), merged]).cleared).toStrictEqual([{ ...clearing, payload: { reason: OTHER_REASON, digest: 'd1', alarm } }])
  })

  it('an alarm cleared before and an alarm its writer clears are left alone', () => {
    const merged: Moment = { id: 11, type: PR_CLOSED, pr: PR, data: { merged: true } }

    expect(linesOf([onThePr(), merged])).toEqual(cleared(`pull request #${PR} merged`))
    expect(linesOf([onThePr(), merged, { id: 12, type: BOARD_ALARM_CLEARED, data: { alarm: `${BOARD_ALARM}:${ALARM}` } }])).toEqual([])
    for (const reason of ALARMS_CLEARED_BY_THEIR_WRITER)
      expect(linesOf([onThePr({ data: { reason } }), merged])).toEqual([])
  })

  it('the newest closing of the pull request decides, and a pull request observed after it is open again', () => {
    const closedAt = (id: number, merged: boolean): Moment => ({ id, type: PR_CLOSED, pr: PR, data: { merged } })
    const observedAt = (id: number): Moment => ({ id, type: PR_OBSERVED, pr: PR, head: NEW_HEAD })

    expect(linesOf([onThePr(), closedAt(11, false)])).toEqual(cleared(`pull request #${PR} closed`))
    expect(linesOf([onThePr(), closedAt(11, false), observedAt(12)])).toEqual([])
    expect(linesOf([onThePr(), closedAt(11, false), observedAt(12), closedAt(13, true)])).toEqual(cleared(`pull request #${PR} merged`))
    expect(linesOf([onThePr(), closedAt(9, true)])).toEqual([])
  })

  it('a new head clears the alarm once the pull request was observed on the head of the alarm or after it', () => {
    const observed = (id: number, head: string): Moment => ({ id, type: PR_OBSERVED, pr: PR, head })
    const raised = onThePr({ head: OLD_HEAD })
    const moved = cleared(`pull request #${PR} has a new head ${NEW_HEAD}`)

    expect(linesOf([raised, observed(11, NEW_HEAD)], { currentHead: NEW_HEAD })).toEqual(moved)
    expect(linesOf([observed(9, OLD_HEAD), raised], { currentHead: NEW_HEAD })).toEqual(moved)
    expect(linesOf([observed(9, NEW_HEAD), raised], { currentHead: NEW_HEAD })).toEqual([])
    expect(linesOf([raised, observed(11, OLD_HEAD)], { currentHead: OLD_HEAD })).toEqual([])
    expect(linesOf([raised, observed(11, NEW_HEAD)])).toEqual([])
    expect(linesOf([onThePr(), observed(11, NEW_HEAD)], { currentHead: NEW_HEAD })).toEqual([])
  })

  it('the end of the card clears the alarm, unless the card had ended before the alarm', () => {
    const closedPr = (id: number, merged: boolean): Moment => ({ id, type: PR_CLOSED, card_id: CARD, data: { merged } })
    const raised = onTheCard(OTHER_REASON)
    const ended = cleared(`card #${CARD} is merged`)
    const merge: Moment = { id: 12, type: MERGE_DONE, card_id: CARD }

    expect(linesOf([raised, closedPr(11, false), merge], { state: 'merged' })).toEqual(ended)
    expect(linesOf([raised, closedPr(11, false)], { state: 'merged' })).toEqual([])
    expect(linesOf([raised, merge], { state: 'running' })).toEqual([])
    expect(linesOf([raised, merge])).toEqual([])
    expect(linesOf([{ id: 8, type: CARD_CLOSED, card_id: CARD }, raised, merge], { state: 'merged' })).toEqual([])
    expect(linesOf([{ id: 8, type: CARD_CLOSED, card_id: CARD }, { id: 9, type: CARD_ADMITTED, card_id: CARD }, raised, merge], { state: 'merged' })).toEqual(ended)
    expect(linesOf([{ id: 8, type: CARD_ADMITTED, card_id: CARD }, closedPr(9, false), raised, merge], { state: 'merged' })).toEqual(ended)
  })

  it('an admission clears the alarms an amend lifts and no other', () => {
    const admitted: Moment = { id: 11, type: CARD_ADMITTED, card_id: CARD }
    const again = cleared(`card #${CARD} was admitted again`)

    for (const reason of LAUNCH_REFUSAL_ALARMS)
      expect(linesOf([onTheCard(reason), admitted])).toEqual(again)
    expect(linesOf([onTheCard(READY_UNMERGED_ALARM, { cause: OUTSIDE_TOUCHES_CAUSE }), admitted])).toEqual(again)
    expect(linesOf([onTheCard(READY_UNMERGED_ALARM, { cause: OTHER_REASON }), admitted])).toEqual([])
    expect(linesOf([onTheCard(OTHER_REASON, { cause: OUTSIDE_TOUCHES_CAUSE }), admitted])).toEqual([])
    expect(linesOf([{ ...admitted, id: 9 }, onTheCard(LAUNCH_REFUSAL_ALARMS[0]!)])).toEqual([])
  })

  it('a start clears an idle slot and a launch refusal and no other alarm', () => {
    const started: Moment = { id: 11, type: CARD_STARTED, card_id: CARD }

    for (const reason of [IDLE_SLOT_ALARM, ...LAUNCH_REFUSAL_ALARMS])
      expect(linesOf([onTheCard(reason), started])).toEqual(cleared(`card #${CARD} started`))
    expect(linesOf([onTheCard(OTHER_REASON), started])).toEqual([])
    expect(linesOf([{ ...started, id: 9 }, onTheCard(IDLE_SLOT_ALARM)])).toEqual([])
  })

  it('a dropped dependency clears once the newest admission no longer names it', () => {
    const raised: Moment = { ...onTheCard(DEPENDENCY_DROPPED_ALARM), dedupe_key: `${BOARD_ALARM}:${DEPENDENCY_DROPPED_ALARM}:${CARD}:#5` }
    const admittedOn = (id: number, depends: readonly string[]): Moment => ({ id, type: CARD_ADMITTED, card_id: CARD, data: { depends } })

    expect(linesOf([raised, admittedOn(11, ['#5']), admittedOn(12, ['#6'])])).toEqual(cleared(`card #${CARD} no longer depends on #5`))
    expect(linesOf([raised, admittedOn(11, ['#6']), admittedOn(12, ['#5'])])).toEqual([])
    expect(linesOf([raised, { id: 11, type: CARD_ADMITTED, card_id: CARD }])).toEqual([])
    expect(linesOf([onTheCard(OTHER_REASON), admittedOn(11, [])])).toEqual([])
  })
})

describe('an owner word no reader takes', () => {
  const WORD: UnreadWord = { name: 'word-1', said: TS, text: 'go on 24h' }
  const OTHER: UnreadWord = { name: 'word-2', said: TS, text: 'go on 8h' }
  const KEY = `${BOARD_ALARM}:${OWNER_WORD_UNREAD_ALARM}`

  function stepsOver(passes: readonly (readonly UnreadWord[])[]): { lines: string[][], drafts: BusEventDraft[] } {
    const journal: BusEventRow[] = []
    const drafts: BusEventDraft[] = []
    let unread: readonly UnreadWord[] = []
    const words = new UnreadWords({
      events: (query = {}) => matching(journal, query),
      append: (draft) => {
        if (drafts.some(each => each.dedupeKey === draft.dedupeKey))
          return false
        drafts.push(draft)
        journal.push(event({ id: journal.length + 1, type: draft.type, actor: draft.actor, dedupe_key: draft.dedupeKey, data: draft.payload as Record<string, unknown> }))
        return true
      },
    }, () => new Date(TS), () => unread)
    const lines = passes.map((pass) => {
      unread = pass
      return words.step()
    })
    return { lines, drafts }
  }

  it('raises one alarm per word and not one per tick, and the alarm quotes the word', () => {
    const { lines, drafts } = stepsOver([[WORD], [WORD], [WORD, OTHER], [WORD, OTHER]])

    expect(lines).toEqual([[`${BOARD_ALARM} ${unreadWordLine(WORD)}`], [], [`${BOARD_ALARM} ${unreadWordLine(OTHER)}`], []])
    expect(drafts[0]).toStrictEqual({ ts: TS, type: BOARD_ALARM, actor: UNREAD_WORDS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${KEY}:word-1:0`, payload: { reason: OWNER_WORD_UNREAD_ALARM, ref: 'word-1', detail: `unrecognised: no reader has taken the owner word "go on 24h", said at ${TS}` }, legacy: false })
  })

  it('clears only the alarm of the word that left, once', () => {
    const { lines, drafts } = stepsOver([[WORD, OTHER], [OTHER], [OTHER]])

    expect(lines.slice(1)).toEqual([['alarm 1 cleared: the owner word was used or its term ended'], []])
    expect(drafts.at(-1)).toStrictEqual({ ts: TS, type: BOARD_ALARM_CLEARED, actor: UNREAD_WORDS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM_CLEARED}:${KEY}:word-1:0`, payload: { reason: OWNER_WORD_UNREAD_ALARM, alarm: `${KEY}:word-1:0` }, legacy: false })
  })

  it('a word a reader took and released back is raised again', () => {
    const { drafts } = stepsOver([[WORD], [], [WORD], [WORD]])

    expect(drafts.map(draft => draft.dedupeKey)).toEqual([`${KEY}:word-1:0`, `${BOARD_ALARM_CLEARED}:${KEY}:word-1:0`, `${KEY}:word-1:1`])
  })
})
