import type { QueuedLife } from '../../core/card/card-automaton.js'
import type { BusContract } from '../../core/ports/bus-contract.js'
import type { FakeFold } from './bus-fake.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { AMEND_SOURCE, CARD_MOVES, cardFolds, CLOSED_CARD, DROPPED_CARD, isQueued, QUEUED_CARD, settledOf } from '../../core/card/card-automaton.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED, MERGE_DONE } from '../../core/events/events.js'
import { BusFake } from './bus-fake.js'

const TS = '2026-12-06T08:00:00.000Z'
const CARD = 2326
const LEGACY_START = 'path'
const CARDS_TABLE = 'CREATE TABLE cards (card_id INTEGER PRIMARY KEY, state TEXT, pr INTEGER, event_id INTEGER NOT NULL)'
const NO_PULL_REQUEST = { stateOf: () => null }
const dbs: DatabaseSync[] = []

afterEach(() => {
  dbs.splice(0).forEach(db => db.close())
})

interface Step { type: string, payload?: Record<string, string> }

const ADMIT: Step = { type: CARD_ADMITTED }
const START: Step = { type: CARD_STARTED }
const DROP: Step = { type: CARD_DROPPED }
const MERGE: Step = { type: MERGE_DONE }
const CLOSE: Step = { type: CARD_CLOSED }
const ANSWER: Step = { type: CARD_ANSWERED }
const AMEND_ADMIT: Step = { type: CARD_ADMITTED, payload: { source: AMEND_SOURCE } }
const stop = (reason: string): Step => ({ type: CARD_STOPPED, payload: { reason, detail: 'which lane' } })

const LIVES: Record<string, Step[]> = {
  'admitted': [ADMIT],
  'answered after an owner question': [ADMIT, START, stop('question.owner'), ANSWER],
  'answered after an agent question': [ADMIT, START, stop('question.agent'), ANSWER],
  'admitted again after a drop': [ADMIT, DROP, ADMIT],
  'amended after a stop': [ADMIT, START, stop('question.owner'), AMEND_ADMIT],
}

const AMENDED_ENDED: Record<string, { steps: Step[], state: string }> = {
  'amended after a close': { steps: [ADMIT, START, MERGE, CLOSE, AMEND_ADMIT], state: CLOSED_CARD },
  'amended after a drop': { steps: [ADMIT, DROP, AMEND_ADMIT], state: DROPPED_CARD },
}

class Life {
  readonly bus = new BusFake()
  private readonly db = new DatabaseSync(':memory:')
  private appended = 0

  constructor(steps: readonly Step[]) {
    dbs.push(this.db)
    this.db.exec(CARDS_TABLE)
    steps.forEach(step => this.record(step))
    this.bus.reduce('pending', { folds: [this.projectionFolds()] })
  }

  record(step: Step, legacy = false): this {
    this.appended += 1
    this.bus.append({ ts: TS, type: step.type, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `step:${CARD}:${this.appended}`, payload: step.payload ?? {}, legacy })
    return this
  }

  projected(): string | null {
    return this.cardRow()?.state ?? null
  }

  launchCounts(answeredInASession: ReadonlySet<number> = new Set()): boolean {
    const admittedAt = this.lastOf([CARD_ADMITTED])
    const life: QueuedLife = { cardId: CARD, admittedAt, started: this.lastOf([CARD_STARTED]) > admittedAt, closed: this.lastOf([CARD_DROPPED]) > admittedAt }
    const row = this.cardRow()
    const projectedQueuedSince = new Map(row?.state === QUEUED_CARD ? [[CARD, row.event_id]] : [])
    const legacyStart = this.bus.latest({ card: CARD, types: [LEGACY_START], legacy: true })?.id
    const latestStartOrClose = new Map(legacyStart === undefined ? [] : [[CARD, legacyStart]])
    return isQueued(life, settledOf({ merged: new Set(), latestStartOrClose, latestMove: new Map([[CARD, this.lastOf(CARD_MOVES)]]), projectedQueuedSince, answeredInASession }))
  }

  private projectionFolds(): Record<string, FakeFold> {
    const fake = this.bus
    const bus = { latest: (_db: DatabaseSync, query: Parameters<BusFake['latest']>[0]) => fake.latest(query) } as Partial<BusContract> as BusContract
    const folds = cardFolds(bus, NO_PULL_REQUEST)
    return Object.fromEntries(Object.entries(folds).map(([type, fold]) => [type, event => fold(this.db, event)]))
  }

  private cardRow(): { state: string | null, event_id: number } | undefined {
    return this.db.prepare('SELECT state, event_id FROM cards WHERE card_id = ?').get(CARD) as { state: string | null, event_id: number } | undefined
  }

  private lastOf(types: readonly string[]): number {
    return this.bus.latest({ card: CARD, types })?.id ?? 0
  }
}

describe('the cards projection and the launch policy read one card state', () => {
  it('a card the cards projection shows queued is one the launch policy counts queued', () => {
    const lives = Object.values(LIVES).map(steps => new Life(steps))

    expect(lives.map(life => [life.projected(), life.launchCounts()])).toEqual(lives.map(() => [QUEUED_CARD, true]))
  })

  it('an amend of a closed or dropped card leaves the cards projection on the ended state, not queued', () => {
    const lives = Object.values(AMENDED_ENDED).map(({ steps }) => new Life(steps))

    expect(lives.map(life => life.projected())).toEqual(Object.values(AMENDED_ENDED).map(({ state }) => state))
  })

  it('a requeued card that starts again leaves the queue on its start, before the projection folds it', () => {
    const life = new Life(LIVES['answered after an owner question']!).record(START)

    expect(life.projected()).toBe(QUEUED_CARD)
    expect(life.launchCounts()).toBe(false)
  })

  it('a requeued card started through the legacy journal after its answer is not counted queued', () => {
    const life = new Life(LIVES['answered after an owner question']!).record({ type: LEGACY_START }, true)

    expect(life.projected()).toBe(QUEUED_CARD)
    expect(life.launchCounts()).toBe(false)
  })

  it('a card an answer session carries on is not counted queued for a second launch', () => {
    const life = new Life(LIVES['answered after an agent question']!)
    const answered = life.bus.latest({ card: CARD, types: [CARD_ANSWERED] })!.id

    expect(life.launchCounts(new Set([answered]))).toBe(false)
  })

  it('a card started and not answered is not counted queued', () => {
    expect(new Life([ADMIT, START, stop('question.owner')]).launchCounts()).toBe(false)
  })
})
