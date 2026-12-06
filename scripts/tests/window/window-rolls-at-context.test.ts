import type { ExitReadings } from '../../window/eddies-measure.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EDDIES_CONFIG_FILE } from '../../ports/client/claude/adapter.js'
import { CARD_SIZE_VARIABLE, CARD_VARIABLE } from '../../ports/session.js'
import { realExitReadings, WINDOW_CONTEXT_LINE } from '../../window/eddies-measure.js'
import { stopReasonOf } from '../../window/exit.js'

const LIMITS = { contextLimit: 250000, cardContextLine: 150000, sessionSpend: 3000000, agentSpend: 2000000, runSpend: 3000000, warnRatio: 0.8 }
const WINDOW_LINE = 100000
const SPEND_BELOW_WARN = 1000000
const noSession = { ownSession: () => null }
const scratches: string[] = []

afterEach(() => {
  for (const dir of scratches.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function rootWith(config: Record<string, number>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'window-rolls-'))
  scratches.push(root)
  mkdirSync(path.join(root, path.dirname(EDDIES_CONFIG_FILE)), { recursive: true })
  writeFileSync(path.join(root, EDDIES_CONFIG_FILE), `${JSON.stringify(config)}\n`)
  return root
}

function readingsAt(config: Record<string, number>, env: NodeJS.ProcessEnv, context: number): ExitReadings {
  const root = rootWith(config)
  return { ...realExitReadings(noSession, env, root, root, path.join(root, 'bus.db')), context, spent: SPEND_BELOW_WARN }
}

describe('the window rolls at its context line, not at the spend warn', () => {
  it('the window roll check reports exit due at a context of 100k tokens with spend below the Eddies warning', () => {
    const readings = readingsAt({ ...LIMITS, [WINDOW_CONTEXT_LINE]: WINDOW_LINE }, {}, WINDOW_LINE)
    expect(readings.contextWarn).toBe(WINDOW_LINE)
    expect(readings.contextWarnSource).toBe(`${EDDIES_CONFIG_FILE} ${WINDOW_CONTEXT_LINE}`)
    expect(stopReasonOf(null, readings)).toBe('context')
  })

  it('below the window line with spend below the warn the window is not at a stop', () => {
    expect(stopReasonOf(null, readingsAt({ ...LIMITS, [WINDOW_CONTEXT_LINE]: WINDOW_LINE }, {}, WINDOW_LINE - 1))).toBeNull()
  })

  it('a card session keeps its card line and ignores the window line', () => {
    const readings = readingsAt({ ...LIMITS, [WINDOW_CONTEXT_LINE]: WINDOW_LINE }, { [CARD_VARIABLE]: '2739', [CARD_SIZE_VARIABLE]: 'S' }, WINDOW_LINE)
    expect(readings.contextWarn).toBe(LIMITS.cardContextLine)
    expect(stopReasonOf(null, readings)).toBeNull()
  })

  it('without a window line the window falls back to contextLimit × warnRatio', () => {
    const readings = readingsAt(LIMITS, {}, WINDOW_LINE)
    expect(readings.contextWarn).toBe(LIMITS.contextLimit * LIMITS.warnRatio)
    expect(stopReasonOf(null, readings)).toBeNull()
  })

  it('a window line that is not a positive number is not read as a line', () => {
    expect(readingsAt({ ...LIMITS, [WINDOW_CONTEXT_LINE]: 0 }, {}, WINDOW_LINE).contextWarn).toBe(LIMITS.contextLimit * LIMITS.warnRatio)
  })
})
