import type { MachineLimitGiven, MachineLimitPort } from '../src/commands/limit.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE, machineDir, machineQuiet, setMachineLimit } from '../scripts/core/quality/machine-sessions.js'
import { LIMIT_DIR_VARIABLE, LIMIT_EXIT, LIMIT_FILE, limitDirOf, printLimit, runLimit, runLimitCommand } from '../src/commands/limit.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { LIMIT_WRITER_COMMAND } from '../src/ui/limit-lore.js'
import { PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'

let dir: string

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

  it('a bare construct limit with a bus wired refuses through limitQuietInvalid and hands the port nothing', () => {
    const asked: MachineLimitGiven[] = []
    const printed: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), text => printed.push(text))
    const port: MachineLimitPort = (given) => {
      asked.push(given)
      return { kind: 'empty' }
    }
    const exit = runLimitCommand(ui, {}, { machineLimit: port, busRequest: LIMIT_WRITER_COMMAND, env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir })
    expect(exit).toBe(LIMIT_EXIT.refused)
    expect(asked).toEqual([])
    expect(printed.join('')).toContain(PLAIN_LORE.limitQuietInvalid(undefined))
    expect(() => stored()).toThrow()
  })

  it('--quiet on beside a valid --sessions 3 writes quiet and prints the limitWritten line', () => {
    const printed: string[] = []
    const ui = createUi(resolveTheme({ plain: true }), text => printed.push(text))
    const file = path.join(dir, MACHINE_LIMIT_FILE)
    const port: MachineLimitPort = () => ({ kind: 'written', file, changes: [{ key: 'sessions', was: null, became: 3 }] })
    const exit = runLimitCommand(ui, { quiet: 'on', sessions: '3' }, { machineLimit: port, busRequest: LIMIT_WRITER_COMMAND, env: { [MACHINE_DIR_VARIABLE]: dir }, home: dir })
    expect(exit).toBe(LIMIT_EXIT.written)
    expect(stored()).toEqual({ quiet: true })
    const output = printed.join('')
    expect(output).toContain(PLAIN_LORE.limitQuietWritten(true, file))
    expect(output).toContain(PLAIN_LORE.limitWritten([PLAIN_LORE.limitChange('sessions', null, '3')], file))
  })

  it('the CLI names the same file and directory the factory reads', () => {
    expect(LIMIT_FILE).toBe(MACHINE_LIMIT_FILE)
    expect(LIMIT_DIR_VARIABLE).toBe(MACHINE_DIR_VARIABLE)
    for (const env of [{}, { [MACHINE_DIR_VARIABLE]: dir }])
      expect(limitDirOf({ env, home: '/home/someone' })).toBe(machineDir(env, '/home/someone'))
  })
})
