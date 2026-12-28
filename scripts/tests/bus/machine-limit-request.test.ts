import type { LimitEvent } from '../../window/requests/limit.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MACHINE_LIMIT_CHANGED } from '../../core/events/events.js'
import { MACHINE_LIMIT_FILE, machineLimits } from '../../core/quality/machine-sessions.js'
import { applyLimit, LIMIT_USAGE, limitEventKey, limitGivenOf, limitPortOf } from '../../window/requests/limit.js'

const NOW = new Date('2026-12-09T10:00:00.000Z')

let dir: string
let recorded: LimitEvent[]

function stored(): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(dir, MACHINE_LIMIT_FILE), 'utf8')) as Record<string, unknown>
}

function parts(who: 'owner' | 'miko') {
  return { dir, who, now: NOW, record: (event: LimitEvent) => recorded.push(event) }
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'machine-limit-request-'))
  recorded = []
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('the limit request', () => {
  it('writes sessions, workers, loadPerCore and reviewModel into limit.json and keeps quiet', () => {
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 2, quiet: true }))
    const applied = applyLimit(limitGivenOf(['--sessions', '3', '--workers', '4', '--load-per-core', '1.5', '--review-model', 'sonnet']), parts('owner'))
    expect(applied).toEqual({ kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), changes: [
      { key: 'sessions', was: 2, became: 3 },
      { key: 'workers', was: null, became: 4 },
      { key: 'loadPerCore', was: null, became: 1.5 },
      { key: 'reviewModel', was: null, became: 'sonnet' },
    ] })
    expect(stored()).toEqual({ sessions: 3, workers: 4, loadPerCore: 1.5, reviewModel: 'sonnet', quiet: true })
    expect(machineLimits(dir)).toEqual({ present: true, values: { sessions: 3, workers: 4, loadPerCore: 1.5, reviewModel: 'sonnet' } })
  })

  it('appends one event per changed key naming who, the key, was, became and the time', () => {
    applyLimit({ sessions: '3' }, parts('owner'))
    applyLimit({ sessions: '5', reviewModel: 'opus' }, parts('miko'))
    expect(recorded).toEqual([
      { type: MACHINE_LIMIT_CHANGED, ts: NOW.toISOString(), payload: { who: 'owner', key: 'sessions', was: null, became: 3 } },
      { type: MACHINE_LIMIT_CHANGED, ts: NOW.toISOString(), payload: { who: 'miko', key: 'sessions', was: 3, became: 5 } },
      { type: MACHINE_LIMIT_CHANGED, ts: NOW.toISOString(), payload: { who: 'miko', key: 'reviewModel', was: null, became: 'opus' } },
    ])
    expect(new Set(recorded.map(limitEventKey)).size).toBe(recorded.length)
  })

  it('records no event for a value that did not change', () => {
    applyLimit({ workers: '2' }, parts('owner'))
    applyLimit({ workers: '2' }, parts('miko'))
    expect(recorded).toHaveLength(1)
  })

  it.each([
    ['sessions', '0'],
    ['sessions', '2.5'],
    ['workers', '-1'],
    ['workers', 'many'],
    ['loadPerCore', '0'],
    ['loadPerCore', '1e1'],
    ['reviewModel', ''],
    ['reviewModel', ' sonnet'],
  ] as const)('refuses %s %j and writes nothing', (key, given) => {
    expect(applyLimit({ sessions: '3', [key]: given }, parts('owner'))).toEqual({ kind: 'invalid', key, given })
    expect(() => stored()).toThrow()
    expect(recorded).toEqual([])
  })

  it('a request with no limit writes nothing', () => {
    expect(applyLimit(limitGivenOf([]), parts('miko'))).toEqual({ kind: 'empty' })
    expect(machineLimits(dir)).toEqual({ present: false, values: {} })
  })

  it('a flag with no value is refused, and the usage names every flag', () => {
    expect(applyLimit(limitGivenOf(['--workers']), parts('miko'))).toEqual({ kind: 'invalid', key: 'workers', given: '' })
    for (const flag of ['--sessions', '--workers', '--load-per-core', '--review-model'])
      expect(LIMIT_USAGE).toContain(flag)
  })

  it('the construct-intake port records owner outside a session and miko inside one', () => {
    const at = () => NOW
    const record = (event: LimitEvent) => recorded.push(event)
    expect(limitPortOf({ dir, inSession: false, now: at, record })({ sessions: '3' })).toMatchObject({ kind: 'written' })
    expect(limitPortOf({ dir, inSession: true, now: at, record })({ sessions: '4' })).toMatchObject({ kind: 'written' })
    expect(recorded.map(event => [event.payload.who, event.payload.became])).toEqual([['owner', 3], ['miko', 4]])
    expect(stored()).toEqual({ sessions: 4 })
  })
})
