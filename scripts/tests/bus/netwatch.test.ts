import type { GitHub } from '../../ports/github.js'
import type { ProcessBeat } from '../../supervisor/heartbeat.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { PROCESS_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { TICK_MS, WAKE_GAP_MS } from '../../core/session/cadence.js'
import { parseIncluded } from '../../ports/github.js'
import { prBodySha } from '../../ports/identifier-shapes.js'
import { FAILED_READS_TO_SETTLE, NetWatch, NETWATCH_SCRIPT } from '../../ports/netwatch.js'
import { requiredCheckOf, touchesMechanics } from '../../ports/snapshot.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { watchedOn } from './bound-netwatch.js'
import { lastProcessBeatsOn } from './bound-supervisor.js'
import { busOnFakeStore, heartbeatBusOnFakeStore, netWatchBusOnFakeStore } from './bus-fake.js'
import { cardBody, Clock, FakeGitHub, MAIN_1, MAIN_2, MAIN_3, MERGER, REPO, sha } from './github-fake.js'
import { projectionsOnTheFake as busProjections } from './merge-bench.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection, pullRequests), recordProcessBeat: recordProcessHeartbeatOn }
const HEARTBEAT_BUS = heartbeatBusOnFakeStore(DatabaseSync, Rejection)

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function setUp(): { db: ReturnType<typeof openBus>, gitHub: FakeGitHub, clock: Clock, netWatch: NetWatch } {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-netwatch-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  return { db, gitHub, clock, netWatch: realNetWatch(db, gitHub.client, clock.now) }
}

function realNetWatch(db: DatabaseSync, client: GitHub, clock: () => Date, process: string = RUN_SCRIPT): NetWatch {
  return new NetWatch(NETWATCH_BUS, ...watchedOn(NETWATCH_BUS, db), client, clock, process, () => requiredCheckOf(readAttachRecord))
}

function events(db: ReturnType<typeof openBus>, type: string): { pr: number | null, card_id: number | null, head: string | null, dedupe_key: string, payload: Record<string, unknown> }[] {
  return db.prepare('SELECT pr, card_id, head, dedupe_key, payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => ({
    pr: row.pr as number | null,
    card_id: row.card_id as number | null,
    head: row.head as string | null,
    dedupe_key: String(row.dedupe_key),
    payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
  }))
}

describe('netwatch', () => {
  it('an unchanged pr gives no second pr.observed', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 900, review: 'success' })
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', reason: 'start' })
    clock.advance(TICK_MS)
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', reason: 'interval', written: 0 })
    const observed = events(db, 'pr.observed')
    expect(observed).toHaveLength(1)
    expect(observed[0]).toMatchObject({ pr: 900, card_id: 1000, head: sha('a') })
    expect(observed[0]!.payload).toEqual({ card_id: 1000, base: 'main', head: sha('a'), branch: 'feat/card-1000', mergeable: 'clean', ci: 'green', verdict_on_head: 'pass', auto_merge: false, draft: false, body_sha: prBodySha(cardBody(900)), paths: [], pathsTruncated: false })
    expect(observed[0]!.dedupe_key).toMatch(/^pr:900:[0-9a-f]{64}:-$/)

    gitHub.open({ number: 900, mergeable_state: 'behind', review: 'success' })
    clock.advance(TICK_MS)
    netWatch.poll()
    expect(events(db, 'pr.observed').map(event => event.payload.mergeable)).toEqual(['clean', 'behind'])
    db.close()
  })

  // eslint-disable-next-line test/prefer-lowercase-title -- the witness of card #795 names this test with a capital A, and vitest -t matches case-sensitively
  it('A then B then A on the same head gives three events and the projection ends on A, a repeated tick gives one', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    const tick = (): void => {
      clock.advance(TICK_MS)
      netWatch.poll()
    }
    gitHub.open({ number: 911 })
    netWatch.poll()
    tick()
    gitHub.open({ number: 911, mergeable_state: 'behind' })
    tick()
    tick()
    gitHub.open({ number: 911 })
    tick()
    tick()

    const observed = events(db, 'pr.observed')
    expect(observed.map(event => [event.head, event.payload.mergeable])).toEqual([[sha('a'), 'clean'], [sha('a'), 'behind'], [sha('a'), 'clean']])
    const ids = db.prepare(`SELECT id FROM events WHERE type = 'pr.observed' ORDER BY id`).all().map(row => Number(row.id))
    expect(observed.map(event => event.dedupe_key.split(':').at(-1))).toEqual(['-', String(ids[0]), String(ids[1])])
    reduce(db, 'pending', busProjections())
    expect(db.prepare('SELECT head, mergeable FROM prs WHERE pr = 911').get()).toEqual({ head: sha('a'), mergeable: 'clean' })
    db.close()
  })

  it('an edited card line in the pull request body is a new observation and the reducer relinks card and pull request without a push', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 753, body: 'lane-guard witness\nbranch: feat/recorded-lane-guard-witness' })
    netWatch.poll()
    reduce(db, 'pending', busProjections())
    expect(db.prepare('SELECT card_id FROM prs WHERE pr = 753').get()).toEqual({ card_id: null })

    gitHub.open({ number: 753, body: 'card: #764 lane-guard [implement/bus/S/cheap/auto]\nbranch: feat/recorded-lane-guard-witness' })
    clock.advance(TICK_MS)
    netWatch.poll()
    const observed = events(db, 'pr.observed')
    expect(observed.map(event => [event.head, event.card_id, event.payload.card_id])).toEqual([[sha('a'), null, null], [sha('a'), 764, 764]])

    reduce(db, 'pending', busProjections())
    expect(db.prepare('SELECT card_id, head FROM prs WHERE pr = 753').get()).toEqual({ card_id: 764, head: sha('a') })
    expect(db.prepare('SELECT card_id, pr FROM cards WHERE card_id = 764').get()).toEqual({ card_id: 764, pr: 753 })
    db.close()
  })

  it('a known pr missing from the open list is fetched and observed as pr.closed', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 901 })
    netWatch.poll()
    gitHub.close(901, true)
    clock.advance(TICK_MS)
    gitHub.calls = []
    netWatch.poll()
    expect(gitHub.calls).toContain(`${REPO}/pulls/901`)
    expect(events(db, 'pr.closed')).toEqual([{ pr: 901, card_id: 1001, head: null, dedupe_key: 'pr:901:closed', payload: { merged: true, branch: 'feat/card-1001', commit: MAIN_2, merged_by: MERGER.login, merged_at: MERGER.at } }])

    clock.advance(TICK_MS)
    gitHub.calls = []
    netWatch.poll()
    expect(gitHub.calls).not.toContain(`${REPO}/pulls/901`)
    expect(events(db, 'pr.closed')).toHaveLength(1)
    db.close()
  })

  it('a missed tick is caught up on the next tick from the snapshot', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 902, required: 'pending' })
    gitHub.open({ number: 903 })
    gitHub.mainFiles = { [MAIN_1]: ['README.md'], [MAIN_2]: ['scripts/ladder/ladder.ts'], [MAIN_3]: ['docs/index.md'] }
    netWatch.poll()

    gitHub.failing = true
    clock.advance(TICK_MS)
    expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'failed' })

    gitHub.failing = false
    gitHub.open({ number: 902, head: sha('b'), required: 'success' })
    gitHub.pulls.set(903, { ...gitHub.pulls.get(903)!, state: 'closed', merged: true, merge_commit_sha: MAIN_3 })
    gitHub.main = MAIN_3
    clock.advance(TICK_MS)
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', reason: 'interval' })

    expect(events(db, 'pr.observed').filter(event => event.pr === 902).map(event => [event.head, event.payload.ci])).toEqual([[sha('a'), 'pending'], [sha('b'), 'green']])
    expect(events(db, 'pr.closed').map(event => event.pr)).toEqual([903])
    expect(events(db, 'main.advanced').map(event => [event.dedupe_key, event.payload])).toEqual([
      [`main:${MAIN_1}`, { sha: MAIN_1, touches_mechanics: false, paths: ['README.md'], pathsTruncated: false, ci: 'pending' }],
      [`main:${MAIN_3}`, { sha: MAIN_3, touches_mechanics: true, paths: ['scripts/ladder/ladder.ts', 'docs/index.md'], pathsTruncated: false, ci: 'pending' }],
    ])
    expect(events(db, 'netwatch.skipped')).toHaveLength(1)
    db.close()
  })

  it('each tick records its rate-limit spend', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 904 })
    gitHub.open({ number: 905 })
    const first = netWatch.poll()
    expect(first).toMatchObject({ kind: 'ticked', calls: gitHub.calls.length, remaining: 5000 - gitHub.calls.length })
    expect(gitHub.calls).toHaveLength(1 + 2 * 4 + 1 + 1)
    clock.advance(TICK_MS)
    netWatch.poll()
    const ticks = events(db, 'netwatch.tick')
    expect(ticks.map(tick => tick.payload.calls)).toEqual([11, 9])
    expect(ticks.map(tick => tick.payload.rate_remaining)).toEqual([4989, 4980])
    db.close()
  })

  const FAILED_ON_MAIN = 'scripts/tests/a.test.ts > a law > holds'
  const JOB_LOG = `2026-10-09T12:00:00.0000000Z  FAIL  ${FAILED_ON_MAIN}\n2026-10-09T12:00:01.0000000Z  Test Files  1 failed | 3 passed (4)\n2026-10-09T12:00:01.0000000Z       Tests  1 failed | 9 passed (10)\n`

  function withARedShard(gitHub: FakeGitHub, commit: string, ci: { required: 'pending' | 'success' | 'failure' }): GitHub {
    return (endpoint) => {
      const answered = gitHub.client(endpoint.endsWith('/logs') ? `${REPO}/commits/main` : endpoint)
      if (endpoint.endsWith('/actions/jobs/77/logs')) {
        gitHub.calls.splice(-1, 1, endpoint)
        return { ...answered, body: JOB_LOG }
      }
      if (!endpoint.includes(`/commits/${commit}/check-runs`))
        return answered
      const required = { name: 'required', status: ci.required === 'pending' ? 'in_progress' : 'completed', conclusion: ci.required === 'pending' ? null : ci.required }
      return { ...answered, body: { check_runs: [required, ...(ci.required === 'failure' ? [{ id: 77, name: 'vitest 3/8', status: 'completed', conclusion: 'failure' }] : [])] } }
    }
  }

  it('the CI of the current main is read again until it settles, and one main.settled names the failed tests', () => {
    const { db, gitHub, clock } = setUp()
    const ci: { required: 'pending' | 'failure' } = { required: 'pending' }
    const netWatch = realNetWatch(db, withARedShard(gitHub, MAIN_1, ci), clock.now)
    const tick = (): number => {
      gitHub.calls = []
      netWatch.poll()
      clock.advance(TICK_MS)
      return gitHub.calls.filter(call => call.includes(`/commits/${MAIN_1}/check-runs`)).length
    }
    expect([tick(), tick()]).toEqual([1, 1])
    expect(events(db, 'main.settled')).toEqual([])

    ci.required = 'failure'
    expect(tick()).toBe(1)
    expect(events(db, 'main.settled').map(event => [event.dedupe_key, event.payload])).toEqual([[`main:${MAIN_1}:settled`, { sha: MAIN_1, ci: 'red', failures: [FAILED_ON_MAIN] }]])
    expect(events(db, 'main.advanced')).toHaveLength(1)
    expect(tick()).toBe(0)

    const restarted = realNetWatch(db, withARedShard(gitHub, MAIN_1, ci), clock.now)
    restarted.poll()
    expect(events(db, 'main.settled')).toHaveLength(1)
    db.close()
  })

  type LogAnswer = 'served' | 'failed' | 'limited'

  function withALog(client: GitHub, log: { answer: LogAnswer }): GitHub {
    return (endpoint) => {
      const answered = client(endpoint)
      if (!endpoint.endsWith('/logs') || log.answer === 'served')
        return answered
      return log.answer === 'failed' ? { status: 599, headers: {}, body: null } : { status: 429, headers: { 'retry-after': '150' }, body: { message: 'rate limit' } }
    }
  }

  function redAt(commit: string, pr?: number): { db: ReturnType<typeof openBus>, log: { answer: LogAnswer }, tick: () => ReturnType<NetWatch['poll']> } {
    const { db, gitHub, clock } = setUp()
    if (pr !== undefined)
      gitHub.open({ number: pr })
    const log: { answer: LogAnswer } = { answer: 'failed' }
    const netWatch = realNetWatch(db, withALog(withARedShard(gitHub, commit, { required: 'failure' }), log), clock.now)
    return { db, log, tick: () => {
      const poll = netWatch.poll()
      clock.advance(TICK_MS)
      return poll
    } }
  }

  it('a rate limit on a job log of main backs the poll off and settles nothing, and the names are read after it', () => {
    const { db, log, tick } = redAt(MAIN_1)
    log.answer = 'limited'
    expect(tick()).toMatchObject({ kind: 'skipped', cause: 'rate-limited', until: '2026-10-09T12:02:30.000Z' })
    log.answer = 'served'
    expect([tick(), tick()]).toEqual([expect.objectContaining({ cause: 'retry-after' }), expect.objectContaining({ cause: 'retry-after' })])
    expect(events(db, 'main.settled')).toEqual([])
    expect(tick()).toMatchObject({ kind: 'ticked' })
    expect(events(db, 'main.settled').map(event => event.payload.failures)).toEqual([[FAILED_ON_MAIN]])
    db.close()
  })

  it('a failed read of main settles nothing and is read again', () => {
    const { db, log, tick } = redAt(MAIN_1)
    tick()
    expect(events(db, 'main.settled')).toEqual([])
    log.answer = 'served'
    tick()
    expect(events(db, 'main.settled').map(event => event.payload.failures)).toEqual([[FAILED_ON_MAIN]])
    db.close()
  })

  it('a log of main that never reads settles without names at the limit, so the red main is still announced', () => {
    const { db, tick } = redAt(MAIN_1)
    for (let read = 1; read < FAILED_READS_TO_SETTLE; read += 1)
      tick()
    expect(events(db, 'main.settled')).toEqual([])
    tick()
    expect(events(db, 'main.settled').map(event => event.payload)).toEqual([{ sha: MAIN_1, ci: 'red', failures: [] }])
    db.close()
  })

  it('a failed read of a red head records no failures and is read again', () => {
    const { db, log, tick } = redAt(sha('a'), 913)
    tick()
    log.answer = 'served'
    tick()
    expect(events(db, 'pr.observed').map(event => event.payload.failures)).toEqual([undefined, [FAILED_ON_MAIN]])
    db.close()
  })

  it('a red head whose log never reads is recorded without names at the limit', () => {
    const { db, tick } = redAt(sha('a'), 914)
    for (let read = 1; read <= FAILED_READS_TO_SETTLE + 2; read += 1)
      tick()
    expect(events(db, 'pr.observed').map(event => event.payload.failures)).toEqual([undefined, []])
    db.close()
  })

  it('a red head carries the names of its failed tests, read once per head', () => {
    const { db, gitHub, clock } = setUp()
    gitHub.open({ number: 912 })
    const netWatch = realNetWatch(db, withARedShard(gitHub, sha('a'), { required: 'failure' }), clock.now)
    netWatch.poll()
    clock.advance(TICK_MS)
    netWatch.poll()
    expect(events(db, 'pr.observed').map(event => event.payload)).toEqual([expect.objectContaining({ ci: 'red', failed_checks: ['vitest 3/8'], failures: [FAILED_ON_MAIN] })])
    expect(gitHub.calls.filter(call => call.endsWith('/logs'))).toHaveLength(1)
    db.close()
  })

  it('a 403 or 429 waits for Retry-After and records the skipped poll', () => {
    for (const status of [403, 429]) {
      const { db, gitHub, clock, netWatch } = setUp()
      gitHub.open({ number: 906 })
      gitHub.limited = { status, headers: { 'retry-after': '150', 'x-ratelimit-remaining': '0' }, body: { message: 'rate limit' } }
      expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'rate-limited', calls: 1, until: '2026-10-09T12:02:30.000Z' })

      gitHub.limited = null
      gitHub.calls = []
      clock.advance(TICK_MS)
      expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'retry-after', calls: 0 })
      clock.advance(TICK_MS)
      expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'retry-after' })
      expect(gitHub.calls).toEqual([])

      clock.advance(TICK_MS)
      expect(netWatch.poll()).toMatchObject({ kind: 'ticked' })
      expect(events(db, 'netwatch.skipped').map(event => event.payload.cause)).toEqual(['rate-limited', 'retry-after', 'retry-after'])
      expect(events(db, 'pr.observed').map(event => event.pr)).toEqual([906])
      db.close()
    }
  })

  it('every poll that runs beats into the heartbeat table under its process name, the ticked, the rate-limited and the retry-after skipped alike', () => {
    const { db, gitHub, clock } = setUp()
    const netWatch = realNetWatch(db, gitHub.client, clock.now, NETWATCH_SCRIPT)
    const beats = (): ProcessBeat[] => lastProcessBeatsOn(HEARTBEAT_BUS, db)
    const polled: string[] = []
    const seen: ProcessBeat[][] = []
    gitHub.open({ number: 907 })

    gitHub.limited = { status: 429, headers: { 'retry-after': '150', 'x-ratelimit-remaining': '0' }, body: { message: 'rate limit' } }
    polled.push(clock.now().toISOString())
    expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'rate-limited' })
    seen.push(beats())
    gitHub.limited = null
    clock.advance(TICK_MS / 2)
    expect(netWatch.poll()).toBeNull()
    clock.advance(TICK_MS / 2)
    polled.push(clock.now().toISOString())
    expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'retry-after' })
    seen.push(beats())
    clock.advance(2 * TICK_MS)
    polled.push(clock.now().toISOString())
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked' })
    seen.push(beats())

    expect(seen).toEqual(polled.map(ts => [{ process: NETWATCH_SCRIPT, ts }]))
    expect(db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(PROCESS_HEARTBEAT)).toEqual({ n: 0 })
    db.close()
  })

  it('a NetWatch inside bus:run beats as bus:run when no process name is given', () => {
    const { db, netWatch } = setUp()
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked' })
    expect(lastProcessBeatsOn(HEARTBEAT_BUS, db).map(beat => beat.process)).toEqual([RUN_SCRIPT])
    db.close()
  })

  it('after a wake the next tick is an immediate full reconciliation', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 907 })
    gitHub.open({ number: 908 })
    netWatch.poll()
    clock.advance(TICK_MS / 2)
    expect(netWatch.poll()).toBeNull()

    gitHub.pulls.set(907, { ...gitHub.pulls.get(907)!, state: 'closed', merged: false })
    gitHub.open({ number: 908, head: sha('c') })
    gitHub.open({ number: 909 })
    gitHub.main = MAIN_2
    clock.advance(WAKE_GAP_MS + TICK_MS)
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', reason: 'wake' })
    expect(events(db, 'pr.closed').map(event => [event.pr, event.payload])).toEqual([[907, { merged: false, branch: 'feat/card-1007' }]])
    expect(events(db, 'pr.observed').map(event => [event.pr, event.head])).toEqual([[907, sha('a')], [908, sha('a')], [908, sha('c')], [909, sha('a')]])
    expect(events(db, 'main.advanced').map(event => event.payload.sha)).toEqual([MAIN_1, MAIN_2])
    expect(events(db, 'netwatch.tick').at(-1)!.payload).toMatchObject({ reason: 'wake', gap_s: (TICK_MS / 2 + WAKE_GAP_MS + TICK_MS) / 1000 })
    db.close()
  })

  it('a pr whose mergeable state GitHub has not computed yet is observed on a later tick', () => {
    const { db, gitHub, clock, netWatch } = setUp()
    gitHub.open({ number: 910, mergeable_state: 'unknown' })
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', unsettled: [910] })
    expect(events(db, 'pr.observed')).toEqual([])
    gitHub.open({ number: 910, mergeable_state: 'dirty' })
    clock.advance(TICK_MS)
    netWatch.poll()
    expect(events(db, 'pr.observed').map(event => event.payload.mergeable)).toEqual(['dirty'])
    db.close()
  })

  it('main touches the mechanics exactly when a changed path is in the former shift folder', () => {
    expect(touchesMechanics(['scripts/ladder/ladder.ts'])).toBe(true)
    expect(touchesMechanics(['README.md', 'scripts/nodes/launch/prompt.ts'])).toBe(true)
    expect(touchesMechanics(['.claude/agents/review.md'])).toBe(false)
    expect(touchesMechanics(['package.json', 'scripts/core/queue.ts', 'scripts/shifted.ts'])).toBe(false)
    expect(touchesMechanics(['src/program.ts', 'docs/package.json'])).toBe(false)
  })

  it('reads the status, the headers and the body that gh api --include prints', () => {
    expect(parseIncluded('HTTP/2.0 429 Too Many Requests\r\nRetry-After: 30\r\nX-Ratelimit-Remaining: 0\r\n\r\n{"message":"slow down"}\n')).toEqual({
      status: 429,
      headers: { 'retry-after': '30', 'x-ratelimit-remaining': '0' },
      body: { message: 'slow down' },
    })
  })
})
