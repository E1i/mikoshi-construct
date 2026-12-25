import type { WaitRows } from '../../core/card-wait-rows.js'
import type { OwnerWaitParts } from '../../supervisor/card-waits.js'
import { describe, expect, it } from 'vitest'
import { CARD_WAITING, WITNESS_DOWNGRADE } from '../../core/events.js'
import { OWNER_WAIT_FOLDS } from '../../supervisor/card-waits.js'

const CARD = 7
const EVENT = 20
const QUESTIONS = ['W1', 'W2'].map(id => ({ contract: 1, id, kind: 'dropped-witness', card: CARD, text: `weaker ${id}?`, paths: [], options: [{ label: 'allow', effect: 'let it in', action: 'allow-downgrade' }, { label: 'keep', effect: 'leave it' }], recommended: 2, why: 'it proves less' }))
const DOWNGRADE = { reason: WITNESS_DOWNGRADE, actions: ['lower W1', 'lower W2'], questions: QUESTIONS }

function openedBy(payload: object, standingText: string | null = null): [string, string][] {
  const opened: [string, string][] = []
  const waits: Pick<WaitRows, 'standingBeside' | 'open'> = {
    standingBeside: ({ text }) => text === standingText ? { id: 'W3' } as ReturnType<WaitRows['standingBeside']> : null,
    open: ({ id, text }) => {
      opened.push([id, text])
    },
  }
  const parts: Pick<OwnerWaitParts, 'commandOf' | 'closeWaitsOfAnEndedCard'> = { commandOf: () => 'the command', closeWaitsOfAnEndedCard: () => {} }
  OWNER_WAIT_FOLDS[CARD_WAITING]!({ ...parts, waits } as OwnerWaitParts, { id: EVENT, ts: '2026-12-24T10:00:00.000Z', type: CARD_WAITING, card_id: CARD, pr: null, head: null, dedupe_key: `${CARD_WAITING}:${EVENT}`, payload: JSON.stringify(payload) })
  return opened
}

describe('a witness downgrade with questions', () => {
  it('opens one wait for each question, numbered only when several are asked', () => {
    expect(openedBy(DOWNGRADE)).toEqual([[`W${EVENT}.1`, 'weaker W1?'], [`W${EVENT}.2`, 'weaker W2?']])
    expect(openedBy({ ...DOWNGRADE, actions: ['lower W1'], questions: QUESTIONS.slice(0, 1) })).toEqual([[`W${EVENT}`, 'weaker W1?']])
  })

  it('opens the other wait when one of them stands already', () => {
    expect(openedBy(DOWNGRADE, 'weaker W1?')).toEqual([[`W${EVENT}.2`, 'weaker W2?']])
  })

  it('is refused when the questions do not match the actions or break the contract', () => {
    expect(() => openedBy({ ...DOWNGRADE, questions: QUESTIONS.slice(0, 1) })).toThrow('names no action for the owner')
    expect(() => openedBy({ ...DOWNGRADE, questions: [QUESTIONS[0], { ...QUESTIONS[1], options: [] }] })).toThrow('asks a question the contract refuses')
  })
})
