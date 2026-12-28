import { describe, expect, it } from 'vitest'
import { generalDecisionLeftOut } from '../../window/requests/general-decision.js'

describe('an owner answer closing a wait bound to no card writes no decision', () => {
  it('the outcome names the wait and prints the ready command of the standing rule', () => {
    expect(generalDecisionLeftOut('Q1132', 'Q1132: keep the lock')).toBe('no decision is written: Q1132 names no card, so nothing would end it; to keep the answer as a standing rule run construct-answer decide --standing "Q1132: keep the lock"')
  })

  it('the words stay whole inside the quotes of the command', () => {
    expect(generalDecisionLeftOut('Q1', 'Q1: say "yes" for $5 and `x`')).toContain('--standing "Q1: say \\"yes\\" for \\$5 and \\`x\\`"')
  })
})
