import type { MergeBench } from '../bus/merge-bench.js'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CLOSED_CARD, closedOrDropped, DROPPED_CARD } from '../../core/card/card-automaton.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED, QUESTION_AGENT, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { answerCandidatesOf } from '../bus/answer-detection.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { sha } from '../bus/github-fake.js'
import { cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { reviewCandidatesOf } from '../bus/review-detection.js'

vi.mock('../../core/card/card-automaton.js', async (importOriginal) => {
  const automaton = await importOriginal<typeof import('../../core/card/card-automaton.js')>()
  return { ...automaton, closedOrDropped: vi.fn(automaton.closedOrDropped) }
})

const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)

const CARD = 2727
const PR = 1727
const DECISION = 49
const LANES = 3
const MACHINE_CORES = 16
const ENDS = [CARD_DROPPED, CARD_CLOSED] as const
const ENDED_STATE = { [CARD_DROPPED]: DROPPED_CARD, [CARD_CLOSED]: CLOSED_CARD }

let bench: MergeBench
let written = 0

beforeEach(() => {
  bench = mergeBench()
})

afterEach(() => bench.close())

function at(): string {
  return bench.clock.now().toISOString()
}

function cardLine(card: number): string {
  return `#${card} part-${card} [implement/construct/S/cheap/auto] · depends — · blocks —`
}

function record(type: string, card: number, payload: Record<string, unknown> = {}): void {
  written += 1
  appendEvent(bench.db, { ts: at(), type, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${type}:${card}:${written}`, payload, legacy: false })
  reduce(bench.db, 'pending', projectionsOnTheFake())
}

function admit(card: number, source?: string): void {
  const text = `card: ${cardLine(card)}\nbranch: feat/part-${card}\ntouches: scripts/${card}.ts\ncontinue: stop\nwho: shift\n\nDo the card.\n`
  record(CARD_ADMITTED, card, { card: cardLine(card), lane: null, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${card}-${written}`, text, textSha: textSha(text), ...(source === undefined ? {} : { source }) })
}

function witnessGreenOnMain(card: number): void {
  record(WITNESS_RECORDED, card, { verdict: 'green' })
}

function stop(card: number, reason: string): void {
  record(CARD_STOPPED, card, { reason, detail: 'which lane' })
}

function stoppedOnAQuestion(card: number, reason: string): void {
  admit(card)
  record(CARD_STARTED, card)
  stop(card, reason)
}

function decide(card: number): void {
  recordDecision(bench.db, { ts: at(), decisionId: DECISION, text: `[owner] card #${card}: go on`, cards: [card] }, DECISION_EVENT_READS)
  reduce(bench.db, 'pending', projectionsOnTheFake())
}

function answered(): number[] {
  return answerCandidatesOf(bench.db, at()).map(task => task.cardId)
}

function launched(): number[] {
  const sessions = new MachineSessions(path.join(path.dirname(bench.busPath), 'machine'), () => false, MACHINE_CORES)
  return launchCandidates(LAUNCH_BUS.launches(bench.db), () => false, () => bench.clock.now().getTime(), () => {}, [], () => LANES, sessions).map(candidate => candidate.cardId)
}

function reviewed(): number[] {
  return reviewCandidatesOf(bench.db, at()).map(task => task.cardId)
}

function stateOf(card: number): string | undefined {
  return cardBusOnTheFake(bench.db).cardsWithAState().get(card)
}

describe('an ended card gets no session from any node', () => {
  it('a dropped card gets no new answer session', () => {
    stoppedOnAQuestion(CARD, QUESTION_AGENT)
    decide(CARD)
    expect(answered()).toEqual([CARD])

    record(CARD_DROPPED, CARD)

    expect(answered()).toEqual([])
  })

  for (const end of ENDS) {
    it(`a question the session asked is not answered after ${end}`, () => {
      stoppedOnAQuestion(CARD, QUESTION_AGENT)
      witnessGreenOnMain(CARD)
      expect(answered()).toEqual([CARD])

      record(end, CARD)

      expect(answered()).toEqual([])
    })
  }

  it('a session that stops with a question after the drop does not bring the card back', () => {
    admit(CARD)
    record(CARD_STARTED, CARD)
    record(CARD_DROPPED, CARD)
    stop(CARD, QUESTION_AGENT)

    expect(answered()).toEqual([])
  })

  it('an amend after the drop does not bring the card back', () => {
    admit(CARD)
    record(CARD_STARTED, CARD)
    record(CARD_DROPPED, CARD)
    admit(CARD, 'amend')
    stop(CARD, QUESTION_AGENT)

    expect(answered()).toEqual([])
  })

  it('a card admitted anew after the drop is answered again', () => {
    admit(CARD)
    record(CARD_DROPPED, CARD)
    stoppedOnAQuestion(CARD, QUESTION_AGENT)

    expect(answered()).toEqual([CARD])
  })

  it('a session that stops after the drop does not bring the review back, and a new admission does', () => {
    admit(CARD)
    record(CARD_STARTED, CARD)
    bench.gitHub.open({ number: PR, head: sha('1'), body: cardLine(CARD) })
    bench.tick()
    expect(reviewed()).toEqual([CARD])

    record(CARD_DROPPED, CARD)
    stop(CARD, QUESTION_AGENT)
    expect(reviewed()).toEqual([])

    admit(CARD, 'amend')
    expect(reviewed()).toEqual([])

    admit(CARD)
    expect(reviewed()).toEqual([CARD])
  })

  it('answer and review take the end of a card from the one predicate of the automaton', () => {
    const asked = CARD + 1
    stoppedOnAQuestion(asked, QUESTION_AGENT)
    admit(CARD)
    record(CARD_STARTED, CARD)
    bench.gitHub.open({ number: PR, head: sha('1'), body: cardLine(CARD) })
    bench.tick()
    expect({ answer: answered(), review: reviewed() }).toEqual({ answer: [asked], review: [CARD] })

    vi.mocked(closedOrDropped).mockReturnValue(true)
    try {
      expect({ answer: answered(), review: reviewed() }).toEqual({ answer: [], review: [] })
    }
    finally {
      vi.mocked(closedOrDropped).mockReset()
    }
    expect({ answer: answered(), review: reviewed() }).toEqual({ answer: [asked], review: [CARD] })
  })

  it('no node selects an ended card as a candidate', () => {
    for (const [index, end] of ENDS.entries()) {
      const [launch, answer, review, pr] = [CARD + index * 10 + 1, CARD + index * 10 + 2, CARD + index * 10 + 3, PR + index]
      stoppedOnAQuestion(answer, QUESTION_AGENT)
      admit(review)
      record(CARD_STARTED, review)
      bench.gitHub.open({ number: pr, head: sha(String(index + 1)), body: cardLine(review) })
      bench.tick()
      admit(launch)
      for (const card of [launch, answer, review])
        witnessGreenOnMain(card)
      expect({ launch: launched().includes(launch), answer: answered().includes(answer), review: reviewed().includes(review) }).toEqual({ launch: true, answer: true, review: true })

      for (const card of [launch, answer, review])
        record(end, card)

      expect([launch, answer, review].map(stateOf)).toEqual([ENDED_STATE[end], ENDED_STATE[end], ENDED_STATE[end]])
      expect({ launch: launched().includes(launch), answer: answered().includes(answer), review: reviewed().includes(review) }).toEqual({ launch: false, answer: false, review: false })
    }
  })
})
