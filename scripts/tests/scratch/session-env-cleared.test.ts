import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ENTRYPOINT_VARIABLE } from '../../../.claude/hooks/tab-window.mjs'
import { BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE } from '../../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../../core/layout/session-marks.js'
import { RAISED_VARIABLE } from '../../core/session/roles.js'
import { SESSION_VARIABLE } from '../../ports/client/claude/adapter.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { claudeClient } from '../client/claude-client.js'

const SESSION_MARKS = [CARD_VARIABLE, WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE, ENTRYPOINT_VARIABLE, SESSION_VARIABLE, RAISED_VARIABLE, GH_ACCOUNT_VARIABLE, ...[claudeClient, codexAdapter].flatMap(client => client.envPrefixes.map(prefix => `${prefix}SET_BY_THE_LAUNCHER`))]

function marksLeft(): string[] {
  return SESSION_MARKS.filter(name => name in process.env)
}

describe('the environment a test file starts in', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('the shared test setup clears every variable that names the launching session', async () => {
    vi.stubEnv(BUS_DB_VARIABLE, process.env[BUS_DB_VARIABLE])
    for (const name of SESSION_MARKS)
      vi.stubEnv(name, 'set-by-the-launching-session')
    expect(marksLeft()).toEqual(SESSION_MARKS)

    vi.resetModules()
    await import('../../scratch/vitest-bus.js')

    expect(marksLeft()).toEqual([])
  })
})
