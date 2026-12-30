import type { SessionReading } from '../../ports/client/contract.js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, CARD_STOPPED, CARD_WAITING, POLICY_DENIED } from '../../core/events/events.js'
import { REPORT_MISSING } from '../../nodes/launch/report-collect.js'
import { UNDATED_LIMIT_RECHECK_MS, waitWithNoFailureIn } from '../../ports/client/contract.js'
import { eventsOf, taskState } from '../bus/merge-bench.js'
import { recordedStream, verifiedClient } from './described-clients.js'
import { NodesOnAStream } from './nodes-on-a-stream.js'

const CARD = 3599
const SESSION = 's-3599'
const DROPPED = recordedStream('opencode-dropped')
const SAID = 'Cannot connect to API: ECONNRESET'
const NOT_RETRYABLE = DROPPED.replace('"isRetryable":true', '"isRetryable":false')
const NAMES_A_LIMIT = /usage.limit/i

const openCode = verifiedClient('described-opencode')
const nodes = new NodesOnAStream(openCode, CARD, SESSION)

beforeEach(() => nodes.open())
afterEach(() => nodes.close())

function read(text: string): SessionReading {
  const stdoutPath = path.join(nodes.root, 'out.jsonl')
  writeFileSync(stdoutPath, text)
  return openCode.reading({ session: '', cwd: '', stdoutPath, stderrPath: null, exitCode: 1 })
}

describe('the reading of an error event', () => {
  it('the recorded one is failed with its text and may be tried again', () => {
    expect(NOT_RETRYABLE).not.toBe(DROPPED)
    expect(read(DROPPED)).toMatchObject({ end: 'failed', failure: expect.stringContaining(SAID) as string, mayBeTriedAgain: true, clientSession: 'ses_d3a00e0feffejP2yvPMeb40huA' })
  })

  it('one that is not retryable, or does not say, is a plain failure', () => {
    for (const text of [NOT_RETRYABLE, DROPPED.replace('"isRetryable":true,', '')]) {
      const reading = read(text)
      expect(reading).toMatchObject({ end: 'failed', failure: expect.stringContaining(SAID) as string })
      expect(reading).not.toHaveProperty('mayBeTriedAgain')
      expect(waitWithNoFailureIn(SESSION, reading)).toBeNull()
    }
  })

  it('one with a later end of the same start is no failure, and one after the end is', () => {
    const recovered = read(`${DROPPED}${recordedStream('opencode-write')}`)
    expect(recovered).toMatchObject({ end: 'completed', failure: null })
    expect(waitWithNoFailureIn(SESSION, recovered)).toBeNull()
    expect(read(`${recordedStream('opencode-write')}${DROPPED}`).end).toBe('failed')
  })
})

describe('a launched session that lost its connection', () => {
  it('waits, says dropped connection and not limit, and is continued by the real starter after the next look with no failure', () => {
    const launched = nodes.launched(DROPPED, { changed: ['src/shared.ts'] })
    expect(launched.pass()).toEqual([])
    const [wait] = eventsOf(launched.made.db, CARD_WAITING)
    expect(wait).toMatchObject({ reason: 'dropped-connection', code: 'dropped-connection', detail: expect.stringContaining(SAID) as string })
    expect(JSON.stringify(wait)).not.toMatch(NAMES_A_LIMIT)
    launched.pass()
    expect(launched.continued).toEqual([])
    launched.made.clock.advance(UNDATED_LIMIT_RECHECK_MS + 1000)
    launched.pass()
    expect(launched.continued).toEqual([SESSION])
    expect(launched.spawned).toMatchObject([{ session: `${SESSION}-next`, cwd: nodes.tree }])
    expect([...eventsOf(launched.made.db, CARD_STOPPED), ...eventsOf(launched.made.db, BOARD_ALARM)]).toEqual([])
  })

  it('one that is not retryable stops the card as a fault', () => {
    const launched = nodes.launched(NOT_RETRYABLE)
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([])
    expect(eventsOf(launched.made.db, CARD_STOPPED)).toMatchObject([{ code: REPORT_MISSING }])
  })
})

describe.each(['answered', 'reviewed'] as const)('a session that is %s and lost its connection', (node) => {
  it('releases its task with the text and counts no failure', async () => {
    const { made, step, taskKey } = await nodes[node](DROPPED)
    expect(step).toMatchObject({ kind: 'waiting', taskKey })
    expect(JSON.stringify(step)).toContain(SAID)
    expect(JSON.stringify(step)).toContain('dropped-connection')
    expect(JSON.stringify(step)).not.toMatch(NAMES_A_LIMIT)
    expect(taskState(made.db, taskKey)).toMatchObject({ state: 'queued', failures: 0 })
    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([])
  })

  it('one that is not retryable counts a failure', async () => {
    const { made, step, taskKey } = await nodes[node](NOT_RETRYABLE)
    expect(step).toMatchObject({ kind: 'denied' })
    expect(taskState(made.db, taskKey)).toMatchObject({ failures: 1 })
  })
})
