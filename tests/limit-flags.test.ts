import type { MachineLimitGiven, MachineLimitPort } from '../src/commands/limit.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'citty'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LIMIT_KEYS, MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE } from '../scripts/core/quality/machine-sessions.js'
import { LIMIT_EXIT, MACHINE_LIMIT_ARGS, machineLimitGiven, printMachineLimit, runLimitCommand } from '../src/commands/limit.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { LIMIT_WRITER_COMMAND, MACHINE_LIMIT_FLAGS } from '../src/ui/limit-lore.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'

const BUS_REQUEST = LIMIT_WRITER_COMMAND
const QUIET_ARG = { quiet: { type: 'string' } } as const

let dir: string

function plain() {
  return createUi(resolveTheme({ plain: true }), silentWriter)
}

function recordingInto(asked: MachineLimitGiven[], result: ReturnType<MachineLimitPort> = { kind: 'empty' }): MachineLimitPort {
  return (given) => {
    asked.push(given)
    return result
  }
}

function stored(): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(dir, MACHINE_LIMIT_FILE), 'utf8')) as Record<string, unknown>
}

function run(rawArgs: string[], machineLimit: MachineLimitPort | undefined): number {
  const args = parseArgs(rawArgs, { ...QUIET_ARG, ...MACHINE_LIMIT_ARGS }) as Record<string, unknown> & { quiet?: string }
  return runLimitCommand(plain(), args, { machineLimit, busRequest: BUS_REQUEST, env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir })
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'construct-limit-flags-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('construct limit --sessions, --workers, --load-per-core, --review-model', () => {
  it('parses the four flags and hands them over to the bus port', () => {
    const asked: MachineLimitGiven[] = []
    const written = { kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), changes: [{ key: 'sessions', was: null, became: 3 }] } as const
    const exit = run(['--sessions', '3', '--workers', '4', '--load-per-core', '1.5', '--review-model', 'claude-sonnet-5-5'], recordingInto(asked, written))
    expect(asked).toEqual([{ sessions: '3', workers: '4', loadPerCore: '1.5', reviewModel: 'claude-sonnet-5-5' }])
    expect(exit).toBe(LIMIT_EXIT.written)
  })

  it('--quiet alone hands no machine limit over', () => {
    const asked: MachineLimitGiven[] = []
    expect(run(['--quiet', 'on'], recordingInto(asked))).toBe(LIMIT_EXIT.written)
    expect(asked).toEqual([])
    expect(stored()).toEqual({ quiet: true })
  })

  it('takes its flags from the one list in limit-lore.ts', () => {
    expect(Object.keys(MACHINE_LIMIT_FLAGS)).toEqual(LIMIT_KEYS)
    expect(Object.keys(MACHINE_LIMIT_ARGS)).toEqual(Object.values(MACHINE_LIMIT_FLAGS))
    expect(machineLimitGiven({ 'sessions': 2, 'load-per-core': '0.5', 'plain': true })).toEqual({ sessions: '2', loadPerCore: '0.5' })
  })

  it('refuses with no bus wired, and a refused --quiet hands nothing over', () => {
    const asked: MachineLimitGiven[] = []
    expect(run(['--sessions', '3'], undefined)).toBe(LIMIT_EXIT.refused)
    expect(run(['--quiet', 'on', '--sessions', '3'], undefined)).toBe(LIMIT_EXIT.refused)
    expect(run(['--quiet', 'maybe', '--sessions', '3'], recordingInto(asked))).toBe(LIMIT_EXIT.refused)
    expect(asked).toEqual([])
    expect(() => stored()).toThrow()
  })

  it('an invalid limit beside --quiet refuses before quiet is written', () => {
    const asked: MachineLimitGiven[] = []
    const invalid = recordingInto(asked, { kind: 'invalid', key: 'sessions', given: 'abc' })
    expect(run(['--quiet', 'on', '--sessions', 'abc'], invalid)).toBe(LIMIT_EXIT.refused)
    expect(asked).toEqual([{ sessions: 'abc' }])
    expect(() => stored()).toThrow()
    const written = { kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), changes: [{ key: 'sessions', was: null, became: 3 }] } as const
    expect(run(['--quiet', 'on', '--sessions', '3'], recordingInto(asked, written))).toBe(LIMIT_EXIT.written)
    expect(stored()).toEqual({ quiet: true })
  })

  it('prints each outcome through lore, with the exit it means', () => {
    expect(printMachineLimit(plain(), null, BUS_REQUEST)).toBe(LIMIT_EXIT.refused)
    expect(printMachineLimit(plain(), { kind: 'invalid', key: 'loadPerCore', given: '0' }, BUS_REQUEST)).toBe(LIMIT_EXIT.refused)
    expect(printMachineLimit(plain(), { kind: 'empty' }, BUS_REQUEST)).toBe(LIMIT_EXIT.written)
    expect(printMachineLimit(plain(), { kind: 'written', file: 'limit.json', changes: [{ key: 'reviewModel', was: 'a', became: 'b' }] }, BUS_REQUEST)).toBe(LIMIT_EXIT.written)
  })

  it('every limit string has its PLAIN_LORE twin and names the flag and the values', () => {
    for (const lore of [LORE, PLAIN_LORE]) {
      expect(lore.limitInvalid('load-per-core', '0')).toContain('--load-per-core')
      expect(lore.limitInvalid('workers', '')).toContain('--workers')
      expect(lore.limitWritten([lore.limitChange('sessions', null, '3')], '/m/limit.json')).toMatch(/sessions default → 3.*\/m\/limit\.json/)
      expect(lore.limitChange('review-model', 'a', 'b')).toBe('review-model a → b')
      expect(lore.limitNeedsBus(BUS_REQUEST)).toContain('construct-intake limit')
      expect(lore.limitInvalid('workers', 'x')).toContain('construct-intake limit --workers <value>')
    }
    expect(LORE.limitInvalid('workers', 'x')).not.toBe(PLAIN_LORE.limitInvalid('workers', 'x'))
    expect(LORE.limitNeedsBus('c')).not.toBe(PLAIN_LORE.limitNeedsBus('c'))
  })
})
