import { afterEach, describe, expect, it } from 'vitest'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, DECISION_RECORDED } from '../../core/events/events.js'
import { answerCardReadsOf } from '../../core/repositories/answer-repository.js'
import { ANSWER_BUS, answerPartsOf } from '../bus/answer-detection.js'
import { mergeBench } from '../bus/merge-bench.js'

type Bench = ReturnType<typeof mergeBench>

const PR = 40
const [WITH_A_PR, SHIFT_CARD, WINDOW_CARD, UNKNOWN_CARD] = [PR + 100, 7, 8, 9]
const HEAD = 'a'.repeat(40)
const opened: Bench[] = []

function bench(): Bench {
  const made = mergeBench()
  opened.push(made)
  return made
}

function append(made: Bench, type: string, cardId: number, payload: Record<string, unknown>): void {
  ANSWER_BUS.appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}`, payload, legacy: false })
  made.tick()
}

function admitted(made: Bench, cardId: number, who: string): string {
  const text = `card: #${cardId} card-${cardId} [implement/answer/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/nodes/answer/**\ncontinue: stop\nwho: ${who}\n\nDo the thing.\n`
  append(made, CARD_ADMITTED, cardId, { card: `#${cardId}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text) })
  return textSha(text)
}

afterEach(() => {
  for (const made of opened.splice(0))
    made.close()
})

describe('the answer repository', () => {
  it('the answer repository reads the body of a card of the shift and of no other card', () => {
    const made = bench()
    const sha = admitted(made, SHIFT_CARD, 'shift')
    admitted(made, WINDOW_CARD, WINDOW_WHO)
    const answers = answerPartsOf().answers(made.db)
    expect(answers.shiftCardBodyOf(SHIFT_CARD, WINDOW_WHO)).toEqual({ card_body: sha })
    expect(answers.shiftCardBodyOf(WINDOW_CARD, WINDOW_WHO)).toBeNull()
    expect(answers.shiftCardBodyOf(UNKNOWN_CARD, WINDOW_WHO)).toEqual({ card_body: null })
  })

  it('reads the pull requests, the head and the sessions of one card', () => {
    const made = bench()
    append(made, CARD_STARTED, WITH_A_PR, { session: 's1', worktree: '/trees/140', branch: 'feat/card-140', base: HEAD })
    made.gitHub.open({ number: PR, head: HEAD })
    made.tick()
    const reads = answerCardReadsOf(made.db, ANSWER_BUS)
    expect(reads.pullRequestsOf(WITH_A_PR).map(row => row.pr)).toEqual([PR])
    expect(reads.pullRequestsOf(SHIFT_CARD)).toEqual([])
    expect(reads.headOf(PR)).toBe(HEAD)
    expect(reads.sessionsOf(WITH_A_PR)).toEqual(['s1'])
    expect(reads.latest({ card: WITH_A_PR, types: [CARD_STARTED] })).toMatchObject({ card_id: WITH_A_PR, data: { session: 's1' } })
  })

  it('writes an event once under its key', () => {
    const made = bench()
    const answers = ANSWER_BUS.answers(made.db)
    const draft = { ts: made.clock.now().toISOString(), type: DECISION_RECORDED, actor: 'owner', cardId: SHIFT_CARD, pr: null, head: null, dedupeKey: 'decided-once', payload: {}, legacy: false }
    expect([answers.append(draft), answers.append(draft)]).toEqual([true, false])
  })
})
