import type { StopReadings } from '../../supervisor/window-context-line.js'
import { describe, expect, it } from 'vitest'
import { stopReasonOf, UNKNOWN, WINDOW_CONTEXT_LINE, windowLineOf } from '../../supervisor/window-context-line.js'

const LIMITS = { contextLimit: 250000, cardContextLine: 150000, sessionSpend: 3000000, agentSpend: 2000000, runSpend: 3000000, warnRatio: 0.8 }
const WINDOW_LINE = 100000
const SPEND_BELOW_WARN = 1000000
const SPEND_WARN = LIMITS.sessionSpend * LIMITS.warnRatio
const WINDOW_SESSION = false
const CARD_SESSION = true

function readingsAt(context: number, contextWarn: StopReadings['contextWarn']): StopReadings {
  return { context, contextWarn, budgetWarned: UNKNOWN, spent: SPEND_BELOW_WARN, spendWarn: SPEND_WARN, coreLoaded: UNKNOWN, coreOnMain: UNKNOWN }
}

describe('the window rolls at its context line, not at the spend warn', () => {
  it('the window roll check reports exit due at a context of 100k tokens with spend below the Eddies warning', () => {
    const line = windowLineOf({ ...LIMITS, [WINDOW_CONTEXT_LINE]: WINDOW_LINE }, WINDOW_SESSION)
    expect(line).toEqual({ line: WINDOW_LINE, key: WINDOW_CONTEXT_LINE })
    expect(stopReasonOf(null, readingsAt(WINDOW_LINE, line!.line))).toBe('context')
  })

  it('below the window line with spend below the warn the window is not at a stop', () => {
    const line = windowLineOf({ ...LIMITS, [WINDOW_CONTEXT_LINE]: WINDOW_LINE }, WINDOW_SESSION)
    expect(stopReasonOf(null, readingsAt(WINDOW_LINE - 1, line!.line))).toBeNull()
  })

  it('a card session ignores the window line', () => {
    expect(windowLineOf({ ...LIMITS, [WINDOW_CONTEXT_LINE]: WINDOW_LINE }, CARD_SESSION)).toBeNull()
  })

  it('without a window line there is no window line to read', () => {
    expect(windowLineOf(LIMITS, WINDOW_SESSION)).toBeNull()
  })

  it('a window line that is not a positive number is not read as a line', () => {
    expect(windowLineOf({ ...LIMITS, [WINDOW_CONTEXT_LINE]: 0 }, WINDOW_SESSION)).toBeNull()
  })
})
