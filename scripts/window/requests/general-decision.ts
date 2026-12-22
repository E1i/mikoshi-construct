import { sameDecisionWords } from '../../owner/channel.js'

export interface DecisionInForce {
  decisionId: number
  text: string
  cards: readonly number[]
}

export interface DecisionWrite {
  code: number
  lines: string[]
}

export interface GeneralDecisionParts {
  inForce: () => readonly DecisionInForce[]
  write: (words: string) => DecisionWrite
}

export interface GeneralDecision {
  done: boolean
  why: string
}

export function generalDecisionInForce(inForce: readonly DecisionInForce[], words: string): number | null {
  return inForce.find(decision => decision.cards.length === 0 && sameDecisionWords(decision.text, words))?.decisionId ?? null
}

export function writtenGeneralDecision(parts: GeneralDecisionParts, words: string): GeneralDecision {
  const already = generalDecisionInForce(parts.inForce(), words)
  if (already !== null)
    return { done: true, why: `a general decision with these words is in force already as D-${already}` }
  const written = parts.write(words)
  return { done: written.code === 0, why: written.lines.join('; ') }
}
