import type { Launched } from '../../client/nodes-on-a-stream.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, CARD_CONTINUED, CARD_STOPPED, CARD_WAITING, POLICY_DENIED } from '../../../core/events/events.js'
import { spawnDetached } from '../../../nodes/launch/launch-starter.js'
import { launchLogPath, REPORT_MISSING, usageLimitAtTheEnd } from '../../../nodes/launch/report-collect.js'
import { codexAdapter } from '../../../ports/client/codex/adapter.js'
import { UNDATED_LIMIT_RECHECK_MS } from '../../../ports/client/contract.js'
import { eventsOf, taskState } from '../../bus/merge-bench.js'
import { NodesOnAStream } from '../../client/nodes-on-a-stream.js'

const CARD = 3547
const SESSION = 's-3547'
const RESET_SAID = 'Jan 9th, 2027 1:49 AM'
const RESET = '2027-01-09T01:49:00.000Z'
const LIMIT = readFileSync(path.join(import.meta.dirname, '..', '..', 'client', 'fixtures', 'codex-usage-limit.jsonl'), 'utf8')

const nodes = new NodesOnAStream(codexAdapter, CARD, SESSION)

beforeEach(() => nodes.open())
afterEach(() => nodes.close())

function expectNoFailure({ made }: Pick<Launched, 'made'>): void {
  expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
}

describe('a launched session that ended on the limit', () => {
  it('waits until the reset and is continued after it, with no failure', () => {
    const launched = nodes.launched(LIMIT)
    expect(launched.pass()).toEqual([])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([expect.objectContaining({ code: 'usage-limit', detail: expect.stringContaining(`resets at ${RESET}`) as string })])
    launched.made.clock.advance(Date.parse(RESET) - launched.made.clock.now().getTime() - 1000)
    launched.pass()
    expect(launched.continued).toEqual([])
    launched.made.clock.advance(2000)
    launched.pass()
    expect(launched.continued).toEqual([SESSION])
    expect(eventsOf(launched.made.db, CARD_CONTINUED)).toHaveLength(1)
    expectNoFailure(launched)
  })

  it('waits with no date when it cannot read one, shows the message and is looked at again', () => {
    const launched = nodes.launched(LIMIT.replaceAll(RESET_SAID, 'some time soon'))
    expect(launched.pass()).toEqual([])
    const [wait] = eventsOf(launched.made.db, CARD_WAITING)
    expect(wait?.detail).toContain('try again at some time soon')
    expect(wait?.detail).not.toContain('resets at')
    launched.pass()
    expect(launched.continued).toEqual([])
    launched.made.clock.advance(UNDATED_LIMIT_RECHECK_MS + 1000)
    launched.pass()
    expect(launched.continued).toEqual([SESSION])
    expectNoFailure(launched)
  })

  it('with a handoff written it waits too, and spends no continuation on the limit', () => {
    const launched = nodes.launched(LIMIT, { missing: null, handedOff: true })
    launched.pass()
    expect(launched.continued).toEqual([])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toHaveLength(1)
    expectNoFailure(launched)
  })

  it('a limit an earlier session of the log hit, whose reset has passed, holds nothing', () => {
    const launched = nodes.launched(LIMIT.replaceAll(RESET_SAID, 'Jan 9th, 2020 1:49 AM'))
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_STOPPED)).toMatchObject([{ code: REPORT_MISSING }])
  })

  it.each([RESET_SAID, 'some time soon'])('a session that never started after one the limit (%s) ended is a fault, and waits for nothing', async (said) => {
    const log = launchLogPath(nodes.root, CARD)
    const session = async (id: string, prints: string): Promise<void> => new Promise((resolve) => {
      spawnDetached({ command: 'sh', args: ['-c', 'cat'], cwd: nodes.root, env: { PATH: process.env.PATH }, input: prints, log, session: id, ended: () => resolve() })
    })
    await session('s-earlier', LIMIT.replaceAll(RESET_SAID, said))
    const limitOf = usageLimitAtTheEnd(nodes.root, codexAdapter, process.env)
    expect(limitOf({ session: 's-earlier', worktree: nodes.tree }, { cardId: CARD })).toEqual(said === RESET_SAID ? RESET : { undated: expect.stringContaining(said) as string })
    await session(SESSION, 'error: not logged in\n')
    const launched = nodes.launched(readFileSync(log, 'utf8'))
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([])
    expect(eventsOf(launched.made.db, CARD_STOPPED)).toMatchObject([{ code: REPORT_MISSING }])
  })

  it('another failed turn is a fault as before', () => {
    const launched = nodes.launched('{"type":"thread.started","thread_id":"t"}\n{"type":"turn.failed","error":{"message":"The model is not supported."}}\n')
    expect(launched.pass()).toEqual([CARD])
    expect(eventsOf(launched.made.db, CARD_WAITING)).toEqual([])
  })
})

describe.each(['answered', 'reviewed'] as const)('a session that is %s and ended on the limit', (node) => {
  it('releases its task until the reset and counts no failure', async () => {
    const { made, step, taskKey } = await nodes[node](LIMIT)
    expect(step).toMatchObject({ kind: 'waiting', taskKey })
    expect(JSON.stringify(step)).toContain(RESET)
    expect(JSON.stringify(step)).toContain('You’ve hit your usage limit')
    expect(taskState(made.db, taskKey)).toMatchObject({ state: 'queued', failures: 0 })
    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([])
  })

  it('another failed turn counts as a failure as before', async () => {
    const { made, step, taskKey } = await nodes[node]('{"type":"turn.failed","error":{"message":"The model is not supported."}}\n')
    expect(step).toMatchObject({ kind: 'denied' })
    expect(taskState(made.db, taskKey)).toMatchObject({ failures: 1 })
  })
})
