import type { QueuedLife } from '../../nodes/launch/queued-policy.js'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED } from '../../core/events.js'
import { CARD_MOVES, isQueued, settledOf } from '../../nodes/launch/queued-policy.js'
import { BusFake } from './bus-fake.js'

const TS = '2026-12-06T08:00:00.000Z'
const CARD = 2326
const AMEND = 'amend'

interface Step { type: string, payload?: Record<string, string>, queues?: true }

const ADMIT: Step = { type: CARD_ADMITTED, queues: true }
const START: Step = { type: CARD_STARTED }
const DROP: Step = { type: CARD_DROPPED }
const ANSWER: Step = { type: CARD_ANSWERED, queues: true }
const AMEND_ADMIT: Step = { type: CARD_ADMITTED, payload: { source: AMEND }, queues: true }
const stop = (reason: string): Step => ({ type: CARD_STOPPED, payload: { reason, detail: 'which lane' } })

const LIVES: Record<string, Step[]> = {
  'admitted': [ADMIT],
  'answered after an owner question': [ADMIT, START, stop('question.owner'), ANSWER],
  'answered after an agent question': [ADMIT, START, stop('question.agent'), ANSWER],
  'admitted again after a drop': [ADMIT, DROP, ADMIT],
  'amended after a stop': [ADMIT, START, stop('question.owner'), AMEND_ADMIT],
}

class Life {
  readonly bus = new BusFake()
  private projectedQueuedSince: number | null = null

  constructor(steps: readonly Step[]) {
    steps.forEach((step, at) => this.record(step, `step:${CARD}:${at}`))
  }

  record(step: Step, dedupeKey: string): this {
    this.bus.append({ ts: TS, type: step.type, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey, payload: step.payload ?? {}, legacy: false })
    if (step.queues === true)
      this.projectedQueuedSince = this.bus.latest({ card: CARD })!.id
    return this
  }

  launchCounts(): boolean {
    const admittedAt = this.lastOf([CARD_ADMITTED])
    const life: QueuedLife = { cardId: CARD, admittedAt, started: this.lastOf([CARD_STARTED]) > admittedAt, closed: this.lastOf([CARD_DROPPED]) > admittedAt }
    const projectedQueuedSince = new Map(this.projectedQueuedSince === null ? [] : [[CARD, this.projectedQueuedSince]])
    return isQueued(life, settledOf({ merged: new Set(), latestStartOrClose: new Map(), latestMove: new Map([[CARD, this.lastOf(CARD_MOVES)]]), projectedQueuedSince }))
  }

  private lastOf(types: readonly string[]): number {
    return this.bus.latest({ card: CARD, types })?.id ?? 0
  }
}

describe('the cards projection and the launch policy read one card state', () => {
  it('a card the cards projection shows queued is one the launch policy counts queued', () => {
    const lives = Object.values(LIVES).map(steps => new Life(steps))

    expect(lives.map(life => life.launchCounts())).toEqual(lives.map(() => true))
  })

  it('a requeued card that starts again leaves the queue on its start, before the projection folds it', () => {
    const life = new Life(LIVES['answered after an owner question']!).record(START, `step:${CARD}:unreduced`)

    expect(life.launchCounts()).toBe(false)
  })

  it('a card started and not answered is not counted queued', () => {
    expect(new Life([ADMIT, START, stop('question.owner')]).launchCounts()).toBe(false)
  })
})
