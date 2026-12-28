import { describe, expect, it } from 'vitest'
import * as marks from '../../core/layout/session-marks.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE, windowModeOf } from '../../core/layout/session-marks.js'
import * as session from '../../ports/session.js'

const WINDOW_MODES: Record<string, { env: NodeJS.ProcessEnv, mode: 'loop' | 'tab' | null }> = {
  'the window mark': { env: { [WINDOW_VARIABLE]: WINDOW_MARK }, mode: 'loop' },
  'the loop pid': { env: { [LOOP_PID_VARIABLE]: '4242' }, mode: 'loop' },
  'the exit request': { env: { [EXIT_REQUEST_VARIABLE]: '/tmp/exit' }, mode: 'loop' },
  'the tab launcher mark': { env: { [WINDOW_VARIABLE]: 'tab' }, mode: 'tab' },
  'a card mark beside the window mark': { env: { [CARD_VARIABLE]: '2395', [WINDOW_VARIABLE]: WINDOW_MARK }, mode: null },
  'no mark': { env: {}, mode: null },
}

describe('the session marks', () => {
  it.each(Object.entries(WINDOW_MODES))('%s reads as window mode %s', (_name, { env, mode }) => {
    expect(windowModeOf(env)).toBe(mode)
  })

  it('ports/session hands out the very names the light module holds, not a second copy', () => {
    for (const name of ['CARD_VARIABLE', 'WINDOW_VARIABLE', 'WINDOW_MARK', 'LOOP_PID_VARIABLE', 'EXIT_REQUEST_VARIABLE', 'windowModeOf'] as const)
      expect(session[name], name).toBe(marks[name])
  })
})
