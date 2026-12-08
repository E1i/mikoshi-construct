import type { MachineLimitGiven, MachineLimitPort } from '../src/program.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { runCommand } from 'citty'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LIMIT_FLAGS, MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE, machineDir, machineQuiet, setMachineLimit } from '../scripts/core/machine-sessions.js'
import { LIMIT_DIR_VARIABLE, LIMIT_EXIT, LIMIT_FILE, limitDirOf, printLimit, runLimit } from '../src/commands/limit.js'
import { createMain, MACHINE_LIMIT_FLAGS, machineLimitGiven, printMachineLimit } from '../src/program.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore.js'
import { resolveTheme } from '../src/ui/theme.js'

let dir: string

function recordingInto(asked: MachineLimitGiven[]): MachineLimitPort {
  return (given) => {
    asked.push(given)
    return { kind: 'empty' }
  }
}

function stored(): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(dir, MACHINE_LIMIT_FILE), 'utf8')) as Record<string, unknown>
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'construct-limit-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('construct limit --quiet', () => {
  it('construct limit --quiet on writes quiet true to limit.json and a missing quiet reads as false', () => {
    expect(machineQuiet(dir)).toBe(false)
    setMachineLimit(dir, 3)
    expect(stored()).toEqual({ sessions: 3 })
    expect(machineQuiet(dir)).toBe(false)
    expect(runLimit({ quiet: 'on', env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir })).toEqual({ kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), quiet: true })
    expect(stored()).toEqual({ sessions: 3, quiet: true })
    expect(machineQuiet(dir)).toBe(true)
  })

  it('--quiet off writes quiet false and keeps every other limit', () => {
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 2, loadPerCore: 1.5, workers: 4, quiet: true }))
    const result = runLimit({ quiet: 'off', env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir })
    expect(result).toEqual({ kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), quiet: false })
    expect(stored()).toEqual({ sessions: 2, loadPerCore: 1.5, workers: 4, quiet: false })
    expect(printLimit(createUi(resolveTheme({ plain: true }), silentWriter), result)).toBe(LIMIT_EXIT.written)
  })

  it('refuses a word other than on or off and writes nothing', () => {
    const place = { env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir }
    const result = runLimit({ quiet: 'yes', ...place })
    expect(result).toEqual({ kind: 'refused', given: 'yes' })
    expect(runLimit({ quiet: undefined, ...place })).toEqual({ kind: 'refused', given: undefined })
    expect(() => stored()).toThrow()
    expect(printLimit(createUi(resolveTheme({ plain: true }), silentWriter), result)).toBe(LIMIT_EXIT.refused)
  })

  it('setMachineLimit keeps quiet on and a quiet that is not true reads as false', () => {
    const place = { env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir }
    runLimit({ quiet: 'on', ...place })
    setMachineLimit(dir, 5, 2)
    expect(stored()).toEqual({ sessions: 5, loadPerCore: 2, quiet: true })
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify({ quiet: 'true' }))
    expect(machineQuiet(dir)).toBe(false)
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), '[true]')
    expect(machineQuiet(dir)).toBe(false)
    runLimit({ quiet: 'on', ...place })
    expect(stored()).toEqual({ quiet: true })
  })

  it('--quiet alone hands no machine limit over', async () => {
    const asked: MachineLimitGiven[] = []
    await withMachineDir(() => runCommand(createMain({ machineLimit: recordingInto(asked) }), { rawArgs: ['limit', '--plain', '--quiet', 'on'] }))
    expect(asked).toEqual([])
    expect(stored()).toEqual({ quiet: true })
  })

  it('the CLI names the same file and directory the factory reads', () => {
    expect(LIMIT_FILE).toBe(MACHINE_LIMIT_FILE)
    expect(LIMIT_DIR_VARIABLE).toBe(MACHINE_DIR_VARIABLE)
    for (const env of [{}, { [MACHINE_DIR_VARIABLE]: dir }])
      expect(limitDirOf({ env, home: '/home/someone' })).toBe(machineDir(env, '/home/someone'))
  })
})

async function withMachineDir<T>(run: () => Promise<T>): Promise<number | string | undefined> {
  const before = process.env[MACHINE_DIR_VARIABLE]
  process.env[MACHINE_DIR_VARIABLE] = dir
  process.exitCode = undefined
  try {
    await run()
    return process.exitCode
  }
  finally {
    process.exitCode = undefined
    if (before === undefined)
      delete process.env[MACHINE_DIR_VARIABLE]
    else
      process.env[MACHINE_DIR_VARIABLE] = before
  }
}

describe('construct limit --sessions, --workers, --load-per-core, --review-model', () => {
  const plain = () => createUi(resolveTheme({ plain: true }), silentWriter)

  it('parses the four flags and hands them over to the bus port', async () => {
    const asked: MachineLimitGiven[] = []
    const machineLimit: MachineLimitPort = (given) => {
      asked.push(given)
      return { kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), changes: [{ key: 'sessions', was: null, became: 3 }] }
    }
    const exit = await withMachineDir(() => runCommand(createMain({ machineLimit }), { rawArgs: ['limit', '--plain', '--sessions', '3', '--workers', '4', '--load-per-core', '1.5', '--review-model', 'claude-sonnet-5-5'] }))
    expect(asked).toEqual([{ sessions: '3', workers: '4', loadPerCore: '1.5', reviewModel: 'claude-sonnet-5-5' }])
    expect(exit).toBe(LIMIT_EXIT.written)
  })

  it('names the same flags as the bus request', () => {
    expect(MACHINE_LIMIT_FLAGS).toEqual(LIMIT_FLAGS)
    expect(machineLimitGiven({ 'sessions': 2, 'load-per-core': '0.5', 'plain': true })).toEqual({ sessions: '2', loadPerCore: '0.5' })
  })

  it('refuses with no bus wired, and a refused --quiet hands nothing over', async () => {
    const asked: MachineLimitGiven[] = []
    expect(await withMachineDir(() => runCommand(createMain(), { rawArgs: ['limit', '--plain', '--sessions', '3'] }))).toBe(LIMIT_EXIT.refused)
    expect(await withMachineDir(() => runCommand(createMain({ machineLimit: recordingInto(asked) }), { rawArgs: ['limit', '--plain', '--quiet', 'maybe', '--sessions', '3'] }))).toBe(LIMIT_EXIT.refused)
    expect(asked).toEqual([])
    expect(() => stored()).toThrow()
  })

  it('prints each outcome through lore, with the exit it means', () => {
    expect(printMachineLimit(plain(), null)).toBe(LIMIT_EXIT.refused)
    expect(printMachineLimit(plain(), { kind: 'invalid', key: 'loadPerCore', given: '0' })).toBe(LIMIT_EXIT.refused)
    expect(printMachineLimit(plain(), { kind: 'empty' })).toBe(LIMIT_EXIT.written)
    expect(printMachineLimit(plain(), { kind: 'written', file: 'limit.json', changes: [{ key: 'reviewModel', was: 'a', became: 'b' }] })).toBe(LIMIT_EXIT.written)
  })

  it('every limit string has its PLAIN_LORE twin and names the flag and the values', () => {
    for (const lore of [LORE, PLAIN_LORE]) {
      expect(lore.limitInvalid('load-per-core', '0')).toContain('--load-per-core')
      expect(lore.limitInvalid('workers', '')).toContain('--workers')
      expect(lore.limitWritten([lore.limitChange('sessions', null, '3')], '/m/limit.json')).toMatch(/sessions default → 3.*\/m\/limit\.json/)
      expect(lore.limitChange('review-model', 'a', 'b')).toBe('review-model a → b')
      expect(lore.limitNeedsBus('pnpm bus:request limit')).toContain('pnpm bus:request limit')
    }
    expect(LORE.limitInvalid('workers', 'x')).not.toBe(PLAIN_LORE.limitInvalid('workers', 'x'))
    expect(LORE.limitNeedsBus('c')).not.toBe(PLAIN_LORE.limitNeedsBus('c'))
  })
})
