import type { DecisionInForce, GeneralDecisionParts } from '../../window/requests/general-decision.js'
import { describe, expect, it } from 'vitest'
import { generalDecisionInForce, writtenGeneralDecision } from '../../window/requests/general-decision.js'

const WORDS = 'Q1132: keep the lock and restart the bus'
const SAME_WORDS_ON_ANOTHER_WAIT = 'Q1133: keep the lock and restart the bus'
const BOUND_CARD = 2768

interface Ledger {
  parts: GeneralDecisionParts
  decisions: DecisionInForce[]
  written: string[]
}

function ledger(decisions: DecisionInForce[] = [], refusal: string | null = null): Ledger {
  const made: Ledger = {
    decisions,
    written: [],
    parts: {
      inForce: () => made.decisions,
      write: (words) => {
        if (refusal !== null)
          return { code: 1, lines: [refusal] }
        made.written.push(words)
        const decisionId = made.decisions.length + 1
        made.decisions.push({ decisionId, text: `[owner] ${words}`, cards: [] })
        return { code: 0, lines: [`D-${decisionId} added`] }
      },
    },
  }
  return made
}

describe('an owner answer closing a wait bound to no card writes a general decision', () => {
  it('an answer with no general decision of its words in force writes the owner words with no card', () => {
    const at = ledger()

    const decision = writtenGeneralDecision(at.parts, WORDS)

    expect(decision).toEqual({ done: true, why: 'D-1 added' })
    expect(at.written).toEqual([WORDS])
    expect(at.decisions).toEqual([{ decisionId: 1, text: `[owner] ${WORDS}`, cards: [] }])
  })

  it('a second answer with the same words on another wait writes no duplicate and names the decision in force', () => {
    const at = ledger()
    writtenGeneralDecision(at.parts, WORDS)

    const decision = writtenGeneralDecision(at.parts, SAME_WORDS_ON_ANOTHER_WAIT)

    expect(decision).toEqual({ done: true, why: 'a general decision with these words is in force already as D-1' })
    expect(at.written).toEqual([WORDS])
  })

  it('a decision with the same words bound to a card does not stand in for the general decision', () => {
    const at = ledger([{ decisionId: 7, text: `[owner] ${WORDS}`, cards: [BOUND_CARD] }])

    expect(generalDecisionInForce(at.decisions, WORDS)).toBeNull()
    expect(writtenGeneralDecision(at.parts, WORDS).done).toBe(true)
    expect(at.written).toEqual([WORDS])
  })

  it('an answer with other words writes its own general decision', () => {
    const at = ledger()
    writtenGeneralDecision(at.parts, 'Q1: keep the lock')

    writtenGeneralDecision(at.parts, 'Q2: drop the lock')

    expect(at.written).toEqual(['Q1: keep the lock', 'Q2: drop the lock'])
  })

  it('a refused write is reported as not done with the refusal', () => {
    const at = ledger([], 'decisions:add failed: no owner word')

    expect(writtenGeneralDecision(at.parts, WORDS)).toEqual({ done: false, why: 'decisions:add failed: no owner word' })
  })
})
