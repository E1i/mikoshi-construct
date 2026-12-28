import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { GitHub, GitHubPut } from '../../ports/github.js'
import type { FakeJob, FakeRun } from './github-fake.js'
import type { MergeBench } from './merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { MERGED_CARD } from '../../core/card/card-automaton.js'
import { BOARD_ALARM, COMMAND_EXECUTED, POLICY_ALLOWED, POLICY_DENIED, PR_CLOSED, PR_OBSERVED, REQUEST_REFUSED, WINDOW_REQUEST } from '../../core/events/events.js'
import { CLOSED_WAIT, QUEUE_ACTOR, Rejection } from '../../core/events/stored-event.js'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { pullRequestRecordsOf } from '../../core/repositories/pull-request-repository.js'
import { HUNG_JOB_MINUTES } from '../../nodes/review/ci-rerun-runs.js'
import { PrCloser } from '../../nodes/review/pr-close.js'
import { CiRerunner, NO_RUN_ALARM, NO_RUN_BOUND_MS, PrBodyFileAppender } from '../../nodes/review/pr-rerun.js'
import { requestOf } from '../../window/window-requests.js'
import { openOwnerWaitOnFakeStore, OWNER_WAITS_TABLE, reviewBusOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { cardBody, sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'

const REVIEW_BUS = reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)

const PR = 995
const CARD = PR + 100
const HEAD = sha('a')
const REPORT = 'verification: run\n■ 3 □ 0 · 2'

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
})

function refuse(): never {
  throw new Error('not used by an owner GitHub action')
}

function benchWithOpenPr(pull: { ref?: string, body?: string, runs?: FakeRun[] } = {}): MergeBench {
  const bench = mergeBench()
  cleanups.push(() => bench.close())
  bench.gitHub.open({ number: PR, head: HEAD, ...pull })
  bench.tick()
  return bench
}

function cardTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-actions-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const tree = path.join(root, String(CARD))
  mkdirSync(tree)
  writeFileSync(path.join(tree, 'report.md'), REPORT)
  writeFileSync(path.join(root, 'outside.md'), 'not in the card tree')
  return tree
}

function requests(bench: MergeBench, tree = '/nowhere', pushPolicy: () => PushPolicy = () => 'bus', gitHub: GitHub = bench.gitHub.client, patch: GitHubPut = bench.gitHub.patch): WindowRequests {
  const repository = pullRequestRecordsOf(bench.db, REVIEW_BUS)
  const closer = new PrCloser(repository, bench.gitHub.client, bench.gitHub.patch, bench.clock.now)
  const parts = { repository, gitHub, clock: bench.clock.now, pushPolicy }
  const appender = new PrBodyFileAppender(parts, bench.gitHub.patch, cardId => cardId === CARD ? tree : '/nowhere')
  const rerunner = new CiRerunner(parts, bench.gitHub.post, patch)
  return new WindowRequests(bench.db, bench.clock.now, {
    treeOf: refuse,
    exists: refuse,
    cutTree: refuse,
    dryRunOf: refuse,
    addDecision: refuse,
    causeHolds: refuse,
    closePr: request => closer.close(request),
    closeDropped: () => closer.closeDropped(),
    appendBodyFile: (attempt, pr, file) => appender.append(attempt, pr, file),
    rerunCi: (attempt, pr) => rerunner.rerun(attempt, pr),
  }, WINDOW_REQUEST_BUS)
}

function firstSeen(bench: MergeBench, head: string): number {
  const row = bench.db.prepare('SELECT ts FROM events WHERE type = ? AND pr = ? AND head = ? ORDER BY id LIMIT 1').get(PR_OBSERVED, PR, head) as { ts: string }
  return Date.parse(row.ts)
}

function ask(bench: MergeBench, request: Record<string, unknown>): number {
  return requestFromWindow(WINDOW_REQUEST_BUS, bench.db, bench.clock.now().toISOString(), 'window-1', request)
}

function commandEvents(bench: MergeBench, type: string, command: string): Record<string, unknown>[] {
  return eventsOf(bench.db, type).filter(payload => payload.command === command)
}

function deniedRules(bench: MergeBench, command: string): unknown[] {
  return commandEvents(bench, POLICY_DENIED, command).map(payload => payload.rule)
}

const FAILED_RUN: FakeRun = { id: 7, run_attempt: 1, status: 'completed', conclusion: 'failure' }
const GREEN_RUN: FakeRun = { id: 8, run_attempt: 1, status: 'completed', conclusion: 'success' }

function withJob(bench: MergeBench, run: FakeRun, status: FakeJob['status'], minutes: number): FakeRun {
  return { ...run, jobs: [{ name: 'Secret scan', status, started_at: new Date(bench.clock.ms - minutes * 60_000).toISOString() }] }
}

describe('the owner\'s GitHub actions go through bus:request', () => {
  it('pr.body with a file appends it to the body of a card pull request', () => {
    const bench = benchWithOpenPr()
    const tree = cardTree()
    const file = path.join(tree, 'report.md')
    const request = ask(bench, { kind: 'pr.body', pr: PR, file })
    expect(requests(bench, tree).run()).toMatchObject([{ kind: 'done', request }])
    expect(bench.gitHub.pulls.get(PR)?.body).toBe(`${cardBody(PR)}\n\n${REPORT}`)
    expect(commandEvents(bench, POLICY_ALLOWED, 'body')).toMatchObject([{ command: 'body', rule: 'card_pr' }])
    expect(commandEvents(bench, COMMAND_EXECUTED, 'body')).toMatchObject([{ command: 'body', ok: true, status: 200 }])
    expect(requestOf(['pr.body', '--pr', String(PR), '--file', file])).toEqual({ kind: 'pr.body', pr: PR, file })
    expect(requestOf(['pr.body', '--pr', String(PR)])).toEqual({ kind: 'pr.body', pr: PR })
  })

  it('pr.body refuses a file outside the card tree and a text the body already holds', () => {
    const tree = cardTree()
    const bench = benchWithOpenPr({ body: `${cardBody(PR)}\n\n${REPORT}` })
    const outside = ask(bench, { kind: 'pr.body', pr: PR, file: path.join(path.dirname(tree), 'outside.md') })
    const escaping = ask(bench, { kind: 'pr.body', pr: PR, file: path.join(tree, '..', 'outside.md') })
    const held = ask(bench, { kind: 'pr.body', pr: PR, file: path.join(tree, 'report.md') })
    expect(requests(bench, tree).run()).toMatchObject([{ kind: 'refused', request: outside }, { kind: 'refused', request: escaping }, { kind: 'refused', request: held }])
    expect(deniedRules(bench, 'body')).toEqual(['outside_tree', 'outside_tree', 'already_held'])
    expect(bench.gitHub.closes).toEqual([])
    expect(commandEvents(bench, COMMAND_EXECUTED, 'body')).toEqual([])

    const version = benchWithOpenPr({ ref: 'changeset-release/main' })
    ask(version, { kind: 'pr.body', pr: PR, file: path.join(tree, 'report.md') })
    expect(requests(version, tree).run()).toMatchObject([{ kind: 'refused' }])
    expect(deniedRules(version, 'body')).toEqual(['version_pr'])

    const none = benchWithOpenPr()
    ask(none, { kind: 'pr.body', pr: PR, file: path.join(tree, 'report.md') })
    expect(requests(none, tree, () => 'none').run()).toMatchObject([{ kind: 'refused', detail: `push policy none: the bus does not change the body of PR #${PR}` }])
    expect(none.gitHub.closes).toEqual([])
  })

  it('ci.rerun re-runs the failed jobs on the current head of a card pull request', () => {
    const bench = benchWithOpenPr({ runs: [FAILED_RUN, GREEN_RUN] })
    const request = ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'done', request }])
    expect(bench.gitHub.reruns).toEqual([7])
    expect(commandEvents(bench, POLICY_ALLOWED, 'rerun')).toMatchObject([{ command: 'rerun', rule: 'card_pr' }])
    expect(commandEvents(bench, COMMAND_EXECUTED, 'rerun')).toMatchObject([{ command: 'rerun', ok: true, status: 201, runs: [7] }])
    expect(requestOf(['ci.rerun', '--pr', String(PR)])).toEqual({ kind: 'ci.rerun', pr: PR })

    const forbidden = benchWithOpenPr({ runs: [FAILED_RUN] })
    forbidden.gitHub.rerunStatus = 403
    ask(forbidden, { kind: 'ci.rerun', pr: PR })
    expect(requests(forbidden).run()).toMatchObject([{ kind: 'refused', detail: `GitHub answered 403 to the re-run of the failed jobs of run 7 on PR #${PR}: Resource not accessible by integration` }])
  })

  it('ci.rerun refuses with no failed run and on a run already re-run', () => {
    const green = benchWithOpenPr({ runs: [GREEN_RUN] })
    ask(green, { kind: 'ci.rerun', pr: PR })
    expect(requests(green).run()).toMatchObject([{ kind: 'refused' }])
    expect(deniedRules(green, 'rerun')).toEqual(['no_failed_run'])

    const again = benchWithOpenPr({ runs: [{ ...FAILED_RUN, run_attempt: 2 }] })
    ask(again, { kind: 'ci.rerun', pr: PR })
    expect(requests(again).run()).toMatchObject([{ kind: 'refused' }])
    expect(deniedRules(again, 'rerun')).toEqual(['already_rerun'])

    const once = benchWithOpenPr({ runs: [FAILED_RUN] })
    ask(once, { kind: 'ci.rerun', pr: PR })
    requests(once).run()
    once.gitHub.pulls.get(PR)!.runs = [{ ...FAILED_RUN, run_attempt: 2 }]
    ask(once, { kind: 'ci.rerun', pr: PR })
    expect(requests(once).run()).toMatchObject([{ kind: 'refused' }])
    expect(once.gitHub.reruns).toEqual([7])

    const noCard = benchWithOpenPr({ body: 'An owner pull request with no card line.', runs: [FAILED_RUN] })
    ask(noCard, { kind: 'ci.rerun', pr: PR })
    requests(noCard).run()
    expect(deniedRules(noCard, 'rerun')).toEqual(['no_card'])

    for (const bench of [green, again, noCard])
      expect(bench.gitHub.reruns).toEqual([])
  })

  it('ci.rerun cancels and re-runs a completed run whose job has stayed in progress longer than N minutes', () => {
    const bench = benchWithOpenPr()
    bench.gitHub.pulls.get(PR)!.runs = [withJob(bench, GREEN_RUN, 'in_progress', HUNG_JOB_MINUTES + 1)]
    const request = ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'done', request, detail: expect.stringContaining('8 (Secret scan)') }])
    expect(bench.gitHub).toMatchObject({ cancels: [8], wholeReruns: [8], reruns: [] })
    expect(commandEvents(bench, COMMAND_EXECUTED, 'rerun')).toMatchObject([{ ok: true, status: 201, runs: [8] }])
    expect(commandEvents(bench, POLICY_ALLOWED, 'rerun')).toMatchObject([{ detail: expect.stringContaining('8 (Secret scan)') }])

    bench.gitHub.pulls.get(PR)!.runs = [{ ...withJob(bench, GREEN_RUN, 'in_progress', HUNG_JOB_MINUTES + 1), run_attempt: 2 }]
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'refused' }])
    expect(deniedRules(bench, 'rerun')).toEqual(['already_rerun'])
    expect(bench.gitHub).toMatchObject({ cancels: [8], wholeReruns: [8] })
  })

  it('ci.rerun still refuses a run whose jobs are all finished and none failed', () => {
    const bench = benchWithOpenPr()
    for (const [status, minutes] of [['completed', HUNG_JOB_MINUTES + 1], ['in_progress', HUNG_JOB_MINUTES]] as const) {
      bench.gitHub.pulls.get(PR)!.runs = [withJob(bench, GREEN_RUN, status, minutes)]
      ask(bench, { kind: 'ci.rerun', pr: PR })
      expect(requests(bench).run()).toMatchObject([{ kind: 'refused' }])
    }
    expect(deniedRules(bench, 'rerun')).toEqual(['no_failed_run', 'no_failed_run'])
    expect(bench.gitHub.calls.filter(call => call.includes('/actions/runs/8/jobs'))).toHaveLength(2)
    expect(bench.gitHub).toMatchObject({ cancels: [], wholeReruns: [], reruns: [] })
  })

  it('a hung run still going is cancelled first, and is re-run on the next ask when GitHub has not ended it yet', () => {
    const going: FakeRun = { ...GREEN_RUN, status: 'in_progress', conclusion: null }
    const ended = benchWithOpenPr()
    ended.gitHub.pulls.get(PR)!.runs = [withJob(ended, going, 'in_progress', HUNG_JOB_MINUTES + 1)]
    ask(ended, { kind: 'ci.rerun', pr: PR })
    expect(requests(ended).run()).toMatchObject([{ kind: 'done' }])
    expect(ended.gitHub).toMatchObject({ cancels: [8], wholeReruns: [8] })

    const ending = benchWithOpenPr()
    ending.gitHub.aCancelEndsTheRun = false
    ending.gitHub.pulls.get(PR)!.runs = [withJob(ending, going, 'in_progress', HUNG_JOB_MINUTES + 1)]
    ask(ending, { kind: 'ci.rerun', pr: PR })
    expect(requests(ending).run()).toMatchObject([{ kind: 'refused', detail: expect.stringContaining('ask ci.rerun again once the run has ended') }])
    ending.gitHub.pulls.get(PR)!.runs = [{ ...GREEN_RUN, conclusion: 'cancelled' }]
    ask(ending, { kind: 'ci.rerun', pr: PR })
    expect(requests(ending).run()).toMatchObject([{ kind: 'done' }])
    expect(ending.gitHub).toMatchObject({ cancels: [8], wholeReruns: [], reruns: [8] })
  })

  it('a cancel GitHub refuses re-runs nothing, and a jobs read GitHub refuses cancels nothing', () => {
    const bench = benchWithOpenPr()
    bench.gitHub.pulls.get(PR)!.runs = [withJob(bench, GREEN_RUN, 'in_progress', HUNG_JOB_MINUTES + 1)]
    const unreadable: GitHub = endpoint => endpoint.includes('/jobs?') ? { status: 502, headers: {}, body: { message: 'Bad gateway' } } : bench.gitHub.client(endpoint)
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench, '/nowhere', () => 'bus', unreadable).run()).toMatchObject([{ kind: 'refused', detail: expect.stringContaining('GitHub answered 502 to the read of the jobs of run 8: Bad gateway') }])
    expect(bench.gitHub.cancels).toEqual([])

    bench.gitHub.cancelStatus = 403
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'refused', detail: expect.stringContaining('GitHub answered 403 to the cancel of run 8') }])
    expect(bench.gitHub.wholeReruns).toEqual([])
  })

  it('a card PR head with no workflow run past the bound gets CI started', () => {
    const bench = benchWithOpenPr({ runs: [] })
    const seen = firstSeen(bench, HEAD)
    bench.clock.ms = seen + NO_RUN_BOUND_MS - 1
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'refused', detail: expect.stringContaining(HEAD) }])
    expect(deniedRules(bench, 'rerun')).toEqual(['no_run_yet'])
    expect(bench.gitHub.closes).toEqual([])

    bench.clock.ms = seen + NO_RUN_BOUND_MS
    const started = ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'done', request: started, detail: expect.stringContaining(HEAD) }])
    expect(bench.gitHub.closes).toEqual([{ pr: PR, fields: { state: 'closed' } }, { pr: PR, fields: { state: 'open' } }])
    expect(bench.gitHub.pulls.get(PR)?.state).toBe('open')
    expect(commandEvents(bench, COMMAND_EXECUTED, 'rerun')).toMatchObject([{ command: 'rerun', ok: true, status: 200 }])
    expect(bench.gitHub.reruns).toEqual([])

    ask(bench, { kind: 'ci.rerun', pr: PR })
    requests(bench).run()
    expect(deniedRules(bench, 'rerun')).toEqual(['no_run_yet', 'no_run_yet'])
    expect(bench.gitHub.closes).toHaveLength(2)
    expect(eventsOf(bench.db, BOARD_ALARM)).toEqual([])

    bench.clock.advance(NO_RUN_BOUND_MS)
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'refused', detail: expect.stringContaining(`PR #${PR} head ${HEAD}`) }])
    expect(deniedRules(bench, 'rerun')).toEqual(['no_run_yet', 'no_run_yet', 'no_run_on_head'])
    expect(bench.gitHub.closes).toHaveLength(2)
    expect(bench.db.prepare('SELECT pr, head FROM events WHERE type = ?').all(BOARD_ALARM)).toEqual([{ pr: PR, head: HEAD }])
    expect(eventsOf(bench.db, BOARD_ALARM)).toMatchObject([{ reason: NO_RUN_ALARM, ref: HEAD }])

    bench.clock.advance(NO_RUN_BOUND_MS)
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'refused' }])
    expect(eventsOf(bench.db, BOARD_ALARM)).toHaveLength(1)
    expect(bench.gitHub.closes).toHaveLength(2)
  })

  it('the bound counts from the first sight of the current head, not of the pull request', () => {
    const bench = benchWithOpenPr({ runs: [] })
    bench.clock.advance(2 * NO_RUN_BOUND_MS)
    bench.tick()
    const pushed = sha('b')
    bench.gitHub.pulls.get(PR)!.head = pushed
    bench.tick()
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'refused', detail: expect.stringContaining(pushed) }])
    expect(deniedRules(bench, 'rerun')).toEqual(['no_run_yet'])
    expect(bench.gitHub.closes).toEqual([])

    bench.clock.ms = firstSeen(bench, pushed) + NO_RUN_BOUND_MS
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'done' }])
    expect(bench.gitHub.closes).toHaveLength(2)
  })

  it('a reopen GitHub refuses after the close raises the alarm naming the PR and the head it left closed', () => {
    const bench = benchWithOpenPr({ runs: [] })
    bench.clock.advance(NO_RUN_BOUND_MS)
    const refusing: GitHubPut = (endpoint, fields) => fields.state === 'open' ? { status: 422, headers: {}, body: { message: 'state cannot be changed' } } : bench.gitHub.patch(endpoint, fields)
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench, '/nowhere', () => 'bus', bench.gitHub.client, refusing).run()).toMatchObject([{ kind: 'refused', detail: `GitHub answered 422 to setting PR #${PR} open to start CI on the head ${HEAD}: state cannot be changed` }])
    expect(commandEvents(bench, COMMAND_EXECUTED, 'rerun')).toMatchObject([{ ok: false, status: 422 }])
    expect(bench.gitHub.pulls.get(PR)?.state).toBe('closed')
    expect(bench.db.prepare('SELECT pr, head FROM events WHERE type = ?').all(BOARD_ALARM)).toEqual([{ pr: PR, head: HEAD }])
    expect(eventsOf(bench.db, BOARD_ALARM)).toMatchObject([{ reason: NO_RUN_ALARM, cause: 'left_closed', ref: HEAD, detail: expect.stringContaining(`PR #${PR} head ${HEAD} was closed to start CI and is left closed`) }])
  })

  it('a close GitHub refuses leaves the PR open, raises no alarm and records no restart', () => {
    const bench = benchWithOpenPr({ runs: [] })
    bench.clock.advance(NO_RUN_BOUND_MS)
    const refusing: GitHubPut = () => ({ status: 403, headers: {}, body: { message: 'Resource not accessible by integration' } })
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench, '/nowhere', () => 'bus', bench.gitHub.client, refusing).run()).toMatchObject([{ kind: 'refused' }])
    expect(eventsOf(bench.db, BOARD_ALARM)).toEqual([])
    ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench).run()).toMatchObject([{ kind: 'done' }])
  })

  it('a directory in the card tree and a runs read that throws are refused answers, not unanswered requests', () => {
    const tree = cardTree()
    const bench = benchWithOpenPr({ runs: [FAILED_RUN] })
    const directory = ask(bench, { kind: 'pr.body', pr: PR, file: tree })
    const nested = path.join(tree, 'nested')
    mkdirSync(nested)
    const inner = ask(bench, { kind: 'pr.body', pr: PR, file: nested })
    expect(requests(bench, tree).run()).toMatchObject([{ kind: 'refused', request: directory }, { kind: 'refused', request: inner }])
    expect(deniedRules(bench, 'body')).toEqual(['outside_tree', 'outside_tree'])

    const throwing: GitHub = (endpoint) => {
      if (endpoint.includes('/actions/runs'))
        throw new Error('socket hang up')
      return bench.gitHub.client(endpoint)
    }
    const rerun = ask(bench, { kind: 'ci.rerun', pr: PR })
    expect(requests(bench, tree, () => 'bus', throwing).run()).toMatchObject([{ kind: 'refused', request: rerun, detail: expect.stringContaining('socket hang up') }])
    for (const request of [directory, inner, rerun])
      expect(bench.db.prepare('SELECT type FROM events WHERE dedupe_key = ?').get(`${WINDOW_REQUEST}:${request}:answered`)).toEqual({ type: REQUEST_REFUSED })
    expect(requests(bench, tree).run()).toEqual([])
    expect(bench.gitHub.reruns).toEqual([])
    expect(bench.gitHub.closes).toEqual([])
  })

  it('a pull request closed, reopened and merged ends its card and closes its merge wait', () => {
    const bench = benchWithOpenPr()
    bench.gitHub.close(PR, false)
    bench.tick()
    bench.gitHub.reopen(PR)
    bench.tick()
    const wait = openOwnerWait(bench.db, bench.clock.now().toISOString(), QUEUE_ACTOR, { need: 'merge', text: `merge PR #${PR}`, card: CARD, pr: PR })
    bench.tick()

    bench.gitHub.close(PR, true)
    bench.tick()
    expect(eventsOf(bench.db, PR_CLOSED).map(payload => payload.merged)).toEqual([false, true])
    expect(bench.db.prepare('SELECT state FROM prs WHERE pr = ?').get(PR)).toEqual({ state: 'merged' })
    expect(bench.db.prepare('SELECT state FROM cards WHERE card_id = ?').get(CARD)).toEqual({ state: MERGED_CARD })
    expect(bench.db.prepare(`SELECT state FROM ${OWNER_WAITS_TABLE} WHERE id = ?`).get(wait)).toEqual({ state: CLOSED_WAIT })
  })
})
