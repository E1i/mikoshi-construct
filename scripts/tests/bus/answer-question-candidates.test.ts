import type { QuestionPr, QuestionReads } from '../../nodes/answer/question-candidates.js'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, QUESTION_AGENT, UPDATE_DONE } from '../../core/events/events.js'
import { questionCandidatesOn } from '../../nodes/answer/question-candidates.js'
import { BusFake } from './bus-fake.js'

const TS = '2026-12-15T08:00:00.000Z'
const CARD = 7
const PR = 31
const WINDOW = 'window'
const LAUNCH_STOP_KEY = 'card.stopped:no-pull-request:'
const STOP_HEAD = 'a'.repeat(40)
const PR_HEAD = 'b'.repeat(40)
const QUESTION = { reason: QUESTION_AGENT, detail: 'which one' }

interface Said {
  card?: number | null
  pr?: number
  head?: string
  key?: string
  payload?: Record<string, unknown>
  legacy?: boolean
}

class Bus {
  private readonly journal = new BusFake()
  private appended = 0
  readonly prs = new Map<number, QuestionPr>()
  readonly linked = new Map<number, number>()
  readonly who = new Map<number, string>()
  readonly downgraded = new Set<number>()
  readonly held = new Set<number>()
  readonly bodies = new Map<number, string>()

  say(type: string, { card = CARD, pr, head, key, payload = {}, legacy = false }: Said = {}): number {
    this.appended += 1
    this.journal.append({ ts: TS, type, actor: 'policy', cardId: card, pr: pr ?? null, head: head ?? null, dedupeKey: key ?? `${type}:${this.appended}`, payload, legacy })
    return this.appended
  }

  asks(said: Said = {}): number {
    return this.say(CARD_STOPPED, { payload: QUESTION, ...said })
  }

  opens(pr: number, row: Partial<QuestionPr> = {}): void {
    this.prs.set(pr, { pr, card_id: CARD, head: PR_HEAD, state: 'open', ...row })
  }

  candidates(): ReturnType<typeof questionCandidatesOn> {
    const reads: QuestionReads = {
      events: query => this.journal.events(query),
      lastPer: (_key, query) => [...this.journal.perCard(query).values()].map(rows => rows.at(-1)!).sort((a, b) => a.id - b.id),
      linkedPrs: () => this.linked,
      cardBodyLanes: () => [...this.who].map(([card, who]) => ({ card_id: card, lane: null, who, priority: null, depends: [] })),
      downgradeWaitOpenOn: card => this.downgraded.has(card),
      prOf: pr => this.prs.get(pr) ?? null,
      heldByADependency: ({ pr }) => this.held.has(pr),
      cardBodyOf: card => this.bodies.get(card) ?? null,
    }
    return questionCandidatesOn(reads, { windowWho: WINDOW, launchStopKey: LAUNCH_STOP_KEY })
  }

  cards(): number[] {
    return this.candidates().map(candidate => candidate.card_id)
  }
}

type Scene = readonly [label: string, play: (bus: Bus) => void]

const ASKED_WITH_A_WIDEN = { ...QUESTION, widen: ['scripts/a.ts'] }

const KEPT: readonly Scene[] = [
  ['a question with no pull request', bus => bus.asks()],
  ['a pull request with no row', bus => bus.asks({ pr: PR })],
  ['an open pull request', (bus) => {
    bus.opens(PR)
    bus.asks({ pr: PR })
  }],
  ['a card of the shift', (bus) => {
    bus.who.set(CARD, 'shift')
    bus.asks()
  }],
  ['a launch stop that names a pull request', bus => bus.asks({ pr: PR, key: `${LAUNCH_STOP_KEY}1` })],
  ['an update that was not clean after the stop', (bus) => {
    bus.asks()
    bus.say(UPDATE_DONE, { payload: { clean: false, to: PR_HEAD } })
  }],
  ['a clean update with no head after the stop', (bus) => {
    bus.asks()
    bus.say(UPDATE_DONE, { payload: { clean: true, to: null } })
  }],
  ['a legacy answer after the stop', (bus) => {
    bus.asks()
    bus.say(CARD_ANSWERED, { legacy: true })
  }],
  ['an answer of another card after the stop', (bus) => {
    bus.asks()
    bus.say(CARD_ANSWERED, { card: CARD + 1 })
  }],
  ['an empty widen', bus => bus.asks({ payload: { ...QUESTION, widen: ['', 3] } })],
  ['a widen admitted after the stop', (bus) => {
    bus.asks({ payload: ASKED_WITH_A_WIDEN })
    bus.say(CARD_ADMITTED)
  }],
  ['the same question admitted after the stop', (bus) => {
    bus.asks()
    bus.asks()
    bus.say(CARD_ADMITTED)
  }],
  ['another question than the one before', (bus) => {
    bus.asks({ payload: { ...QUESTION, detail: 'an earlier one' } })
    bus.asks()
  }],
  ['the same question with an answer between', (bus) => {
    bus.asks()
    bus.say(CARD_ANSWERED)
    bus.asks()
  }],
  ['the same question with a clean update between', (bus) => {
    bus.asks()
    bus.say(UPDATE_DONE, { payload: { clean: true, to: PR_HEAD } })
    bus.asks()
  }],
  ['the same detail under another reason before', (bus) => {
    bus.asks({ payload: { ...QUESTION, reason: 'limit' } })
    bus.asks()
  }],
]

const REMOVED: readonly Scene[] = [
  ['a stop for another reason', bus => bus.asks({ payload: { reason: 'limit' } })],
  ['a later stop for another reason', (bus) => {
    bus.asks()
    bus.asks({ payload: { reason: 'limit' } })
  }],
  ['a legacy stop', bus => bus.asks({ legacy: true })],
  ['a stop with no card', bus => bus.asks({ card: null })],
  ['an answer after the stop', (bus) => {
    bus.asks()
    bus.say(CARD_ANSWERED)
  }],
  ['a start after the stop', (bus) => {
    bus.asks()
    bus.say(CARD_STARTED)
  }],
  ['a clean update after the stop', (bus) => {
    bus.asks()
    bus.say(UPDATE_DONE, { payload: { clean: true, to: PR_HEAD } })
  }],
  ['a clean update after the stop, clean kept as 1', (bus) => {
    bus.asks()
    bus.say(UPDATE_DONE, { payload: { clean: 1, to: PR_HEAD } })
  }],
  ['the window amends first: a widen', bus => bus.asks({ payload: ASKED_WITH_A_WIDEN })],
  ['the window amends first: a widen of one path', bus => bus.asks({ payload: { ...QUESTION, widen: 'scripts/a.ts' } })],
  ['the window amends first: a widen admitted only before the stop', (bus) => {
    bus.say(CARD_ADMITTED)
    bus.asks({ payload: ASKED_WITH_A_WIDEN })
  }],
  ['the window amends first: the same question twice', (bus) => {
    bus.asks()
    bus.asks()
  }],
  ['the window amends first: no detail twice', (bus) => {
    bus.asks({ payload: { reason: QUESTION_AGENT } })
    bus.asks({ payload: { reason: QUESTION_AGENT } })
  }],
  ['the window amends first: a null detail, then no detail', (bus) => {
    bus.asks({ payload: { reason: QUESTION_AGENT, detail: null } })
    bus.asks({ payload: { reason: QUESTION_AGENT } })
  }],
  ['the window amends first: one structured detail twice', (bus) => {
    bus.asks({ payload: { ...QUESTION, detail: { asks: ['which one'] } } })
    bus.asks({ payload: { ...QUESTION, detail: { asks: ['which one'] } } })
  }],
  ['a launch stop with no pull request', bus => bus.asks({ key: `${LAUNCH_STOP_KEY}1` })],
  ['a window card', (bus) => {
    bus.who.set(CARD, WINDOW)
    bus.asks()
  }],
  ['an open downgrade wait', (bus) => {
    bus.downgraded.add(CARD)
    bus.asks()
  }],
  ...['closed', 'merged', null].map((state): Scene => [`a pull request in state ${state}`, (bus) => {
    bus.opens(PR, { state })
    bus.asks({ pr: PR })
  }]),
  ['a merged pull request linked by the card', (bus) => {
    bus.opens(PR, { state: 'merged' })
    bus.linked.set(CARD, PR)
    bus.asks()
  }],
  ['held by a dependency', (bus) => {
    bus.opens(PR)
    bus.held.add(PR)
    bus.asks({ pr: PR })
  }],
]

function cardsAfter(play: Scene[1]): number[] {
  const bus = new Bus()
  play(bus)
  return bus.cards()
}

describe('the cards stopped on a question', () => {
  it('question candidates are joined from owner reads with every exclusion kept', () => {
    const bus = new Bus()
    bus.opens(PR, { card_id: 9 })
    bus.opens(PR + 1, { card_id: 8, head: null })
    bus.linked.set(8, PR + 1)
    bus.linked.set(9, PR + 5)
    bus.bodies.set(9, 'body-sha')
    const nine = bus.asks({ card: 9, pr: PR, head: STOP_HEAD })
    const eight = bus.asks({ card: 8, head: STOP_HEAD })
    const three = bus.asks({ card: 3 })

    expect(bus.candidates()).toEqual([
      { card_id: 3, pr: null, head: null, stop: three, card_body: null },
      { card_id: 8, pr: PR + 1, head: STOP_HEAD, stop: eight, card_body: null },
      { card_id: 9, pr: PR, head: PR_HEAD, stop: nine, card_body: 'body-sha' },
    ])
    for (const [label, play] of KEPT)
      expect(cardsAfter(play), label).toEqual([CARD])
    for (const [label, play] of REMOVED)
      expect(cardsAfter(play), label).toEqual([])
  })
})
