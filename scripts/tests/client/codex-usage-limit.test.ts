import type { SessionReading } from '../../ports/client/contract.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { limitWaitOf, usageLimitDetail, usageLimitResetIn } from '../../nodes/launch/report-collect.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { UNDATED_LIMIT_RECHECK_MS, usageLimitReachedIn } from '../../ports/client/contract.js'

const RECORDED = path.join(import.meta.dirname, 'fixtures', 'codex-usage-limit.jsonl')
const RECORDED_RESET = 'Jan 9th, 2027 1:49 AM'
const NOW = new Date('2026-12-30T12:00:00.000Z')

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'codex-usage-limit-'))
  vi.stubEnv('TZ', 'America/New_York')
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function read(text: string): SessionReading {
  const stdoutPath = path.join(root, 'out.jsonl')
  writeFileSync(stdoutPath, text)
  return codexAdapter.reading({ session: 's', cwd: '/tree', stdoutPath, stderrPath: null, exitCode: 1 })
}

function saying(reset: string): SessionReading {
  return read(readFileSync(RECORDED, 'utf8').replaceAll(RECORDED_RESET, reset))
}

describe('the recorded answer of an account past its limit', () => {
  it('keeps the first line that is not JSON and the curly apostrophe, and is a limit with its reset in the zone of the machine', () => {
    const text = readFileSync(RECORDED, 'utf8')
    expect(text.split('\n')[0]).toBe('Reading additional input from stdin...')
    expect(text).toContain('You’ve hit your usage limit')
    expect(read(text)).toMatchObject({ end: 'failed', failure: expect.stringContaining('usage limit') as string, usageLimit: { kind: 'reached', resetsAt: '2027-01-09T06:49:00.000Z' } })
  })

  it('the same words on a machine of another zone are another moment', () => {
    vi.stubEnv('TZ', 'Asia/Tokyo')
    expect(read(readFileSync(RECORDED, 'utf8')).usageLimit).toEqual({ kind: 'reached', resetsAt: '2027-01-08T16:49:00.000Z' })
  })

  it.each([
    ['Jan 9th, 2027 12:05 AM', '2027-01-09T05:05:00.000Z'],
    ['Feb 1st, 2027 12:30 PM', '2027-02-01T17:30:00.000Z'],
    ['Jul 22nd, 2027 11:00 PM', '2027-07-23T03:00:00.000Z'],
  ])('%s is %s', (said, reset) => {
    expect(saying(said).usageLimit).toEqual({ kind: 'reached', resetsAt: reset })
  })

  it.each(['1:49 AM', 'Feb 30th, 2027 1:49 AM', 'Foo 9th, 2027 1:49 AM', 'Jan 9th, 2027 13:49 PM', 'Jan 9th, 2027 0:49 AM', 'Mar 14th, 2027 2:30 AM'])('%s is a limit with an unknown reset that carries the message', (said) => {
    expect(saying(said).usageLimit).toEqual({ kind: 'reached', resetsAt: { unmeasured: expect.stringContaining(`try again at ${said}`) as string } })
  })

  it('another failed turn, and a message that only mentions a limit, is no limit', () => {
    for (const message of ['The model is not supported.', 'The tool said: You’ve hit your usage limit.'])
      expect(read(`${JSON.stringify({ type: 'turn.failed', error: { message } })}\n`)).toMatchObject({ end: 'failed', failure: message, usageLimit: { kind: 'not-reached' } })
    expect(usageLimitReachedIn('s', read('{"type":"turn.failed"}\n'))).toBeNull()
  })

  it('a stream with no ended turn says nothing of a limit', () => {
    expect(read('{"type":"turn.started"}\n').usageLimit).toBeUndefined()
  })
})

describe('until when a task waits', () => {
  const recheck = new Date(NOW.getTime() + UNDATED_LIMIT_RECHECK_MS).toISOString()

  it('until the reset, and with an unknown or a past reset until the next look', () => {
    expect(usageLimitReachedIn('s', read(readFileSync(RECORDED, 'utf8')))?.waitUntil(NOW)).toBe('2027-01-09T06:49:00.000Z')
    expect(usageLimitReachedIn('s', saying('1:49 AM'))?.waitUntil(NOW)).toBe(recheck)
    expect(usageLimitReachedIn('s', saying('Jan 9th, 2020 1:49 AM'))?.waitUntil(NOW)).toBe(recheck)
  })

  it('the wait shows what the client said', () => {
    expect(usageLimitReachedIn('sess-1', saying('1:49 AM'))?.message).toMatch(/^usage-limit: session sess-1 .*You’ve hit your usage limit.*try again at 1:49 AM\.$/)
  })

  it('the wait of a launch with an unknown reset names no reset, shows the message and is looked at again', () => {
    const wait = limitWaitOf(saying('1:49 AM').usageLimit!)
    const detail = usageLimitDetail(3547, 's', wait as { undated: string }, NOW)
    expect(detail).not.toContain('resets at')
    expect(detail).toContain('try again at 1:49 AM')
    expect(usageLimitResetIn(detail)).toBe(recheck)
  })
})
