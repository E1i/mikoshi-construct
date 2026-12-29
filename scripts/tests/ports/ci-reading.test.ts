import type { ReleaseRun, RollupCheck, RollupState } from '../../ports/ci-reading.js'
import type { GhSpawned } from '../../ports/gh-account.js'
import type { PullRequest } from '../../ports/gh.js'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { annotationTitles, CI_LOG_CEILING, CI_WORKFLOW, ciFieldsOfObservation, ciLogForPrompt, ciWord, failedTestsInLog, failedTestsOf, GhCiRuns, GitHubCommitCi, InMemoryCi, jobLogEndpoint, MUTATIONS_WORKFLOW } from '../../ports/ci-reading.js'
import { GhBudgetWindow, ghPort, InMemoryGh, REQUIRED_CHECK, SECRET_SCAN_CHECK } from '../../ports/gh.js'
import { ghApi } from '../../ports/github.js'
import { Meter, RateLimited } from '../../ports/meter.js'

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12'
const SHORT = HEAD.slice(0, 7)
const PR: PullRequest = { number: 7, headRefName: 'feat/x', headRefOid: HEAD, state: 'OPEN', mergedAt: null, mergeCommit: null }
const RUN = { repository: 'owner/repo', runId: '42' }
const BUDGET = new GhBudgetWindow({ calls: 100_000, windowMs: 1000 }, () => 0)

function ghAnswering(...answers: GhSpawned[]): { port: ReturnType<typeof ghPort>, calls: string[][] } {
  const calls: string[][] = []
  const port = ghPort({
    spawn: (_command, args) => {
      calls.push(args)
      return answers.shift() ?? { status: 0, stdout: '', stderr: '' }
    },
    environment: {},
    attempts: 1,
    budget: BUDGET,
  })
  return { port, calls }
}

function meterAnswering(body: unknown): { meter: Meter, endpoints: string[] } {
  const endpoints: string[] = []
  const meter = new Meter((endpoint) => {
    endpoints.push(endpoint)
    return { status: 200, headers: {}, body }
  }, () => 0)
  return { meter, endpoints }
}

const ROLLUPS: readonly [string, RollupCheck[], RollupState][] = [
  ['no checks', [], 'none'],
  ['the required check not reported', [{ name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }], 'pending'],
  ['the required check in progress', [{ name: REQUIRED_CHECK, status: 'IN_PROGRESS', conclusion: '' }], 'pending'],
  ['the required check failed', [{ name: REQUIRED_CHECK, status: 'COMPLETED', conclusion: 'FAILURE' }], 'red'],
  ['the required check green', [{ name: REQUIRED_CHECK, status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-11-07T10:00:00Z' }], 'green'],
  ['the secret scan still running', [{ name: REQUIRED_CHECK, status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: SECRET_SCAN_CHECK, status: 'QUEUED', conclusion: '' }], 'pending'],
  ['the secret scan failed', [{ name: REQUIRED_CHECK, status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: SECRET_SCAN_CHECK, status: 'COMPLETED', conclusion: 'FAILURE' }], 'red'],
]

describe('the two adapters of the CI reading', () => {
  it('the in-memory adapter answers the same state as the gh adapter for one rollup', () => {
    for (const [label, checks, state] of ROLLUPS) {
      const { port } = ghAnswering({ status: 0, stdout: JSON.stringify({ headRefOid: HEAD, statusCheckRollup: checks, files: [{ path: 'a.ts' }] }), stderr: '' })
      const overGh = new GhCiRuns(port).pullRequest(PR, 'owner/repo')
      const inMemory = new InMemoryCi({ rollups: { [PR.number]: checks } }).pullRequest(PR)

      expect(overGh.ci.state, label).toBe(state)
      expect(inMemory.ci, label).toEqual(overGh.ci)
      expect(overGh.files, label).toEqual(['a.ts'])
    }
  })

  it('the in-memory adapter answers the same state as the metered adapter for one commit', () => {
    const runs = [{ name: 'required', status: 'completed', conclusion: 'failure' }, { name: 'vitest 1/4', status: 'completed', conclusion: 'failure' }, { name: 'lint', status: 'completed', conclusion: 'success' }]
    const metered = new GitHubCommitCi(meterAnswering({ check_runs: runs }).meter).onCommit(HEAD)

    expect(metered).toEqual({ state: 'red', failedChecks: ['vitest 1/4'] })
    expect(new InMemoryCi({ commits: { [HEAD]: runs } }).onCommit(HEAD)).toEqual(metered)
  })

  it('both name an approved run the same way', () => {
    const { meter, endpoints } = meterAnswering({ workflow_runs: [{ conclusion: 'action_required' }, { conclusion: null }] })

    expect(new GitHubCommitCi(meter).approvedRunOn(HEAD)).toBe(true)
    expect(endpoints).toEqual([`repos/{owner}/{repo}/actions/runs?head_sha=${HEAD}&per_page=100`])
    expect(new GitHubCommitCi(meterAnswering({ workflow_runs: [{ conclusion: 'action_required' }] }).meter).approvedRunOn(HEAD)).toBe(false)
    expect(new GitHubCommitCi(meter).approvedRunOn(undefined)).toBe(false)
    expect(new InMemoryCi({ approvedHeads: [HEAD] }).approvedRunOn(HEAD)).toBe(true)
    expect(new InMemoryCi().approvedRunOn(undefined)).toBe(false)
  })

  it('a pull request the gh adapter cannot read is unknown, and a timeout names itself', () => {
    const refused = new GhCiRuns(ghAnswering({ status: 1, stdout: '', stderr: 'boom' }).port).pullRequest(PR, 'owner/repo')
    expect(refused).toEqual({ ci: { state: 'unknown', text: 'UNKNOWN (missing: checks; the gh query failed)', head: SHORT }, files: undefined })

    const timedOut = new GhCiRuns(ghPort({ spawn: () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('late'), { code: 'ETIMEDOUT' }) }), environment: {}, attempts: 1, budget: BUDGET })).pullRequest(PR, 'owner/repo')
    expect(timedOut.ci.text).toContain('timed out')
  })

  it('the runs on main and their jobs read the same over both', () => {
    const runs = [{ databaseId: 1, headSha: HEAD }]
    const jobs = [{ name: 'vitest 1/2', conclusion: 'success', startedAt: 'a', completedAt: 'b' }]
    const { port, calls } = ghAnswering({ status: 0, stdout: JSON.stringify(runs), stderr: '' }, { status: 0, stdout: JSON.stringify({ jobs }), stderr: '' })
    const overGh = new GhCiRuns(port)
    const inMemory = new InMemoryCi({ runsOnMain: runs, jobs: { 1: jobs } })

    expect(overGh.successfulRunsOnMain(60)).toEqual(inMemory.successfulRunsOnMain(60))
    expect(overGh.jobsOfRun(1)).toEqual(inMemory.jobsOfRun(1))
    expect(calls).toEqual([
      ['run', 'list', '--workflow', 'CI', '--branch', 'main', '--event', 'push', '--status', 'success', '--limit', '60', '--json', 'databaseId,headSha'],
      ['run', 'view', '1', '--json', 'jobs'],
    ])
  })

  it('the CI and the Mutations run of a pull request on a head read the same over both, and no other workflow or event stands for them', () => {
    const listed = { id: 7, name: 'CI', event: 'pull_request', status: 'in_progress', conclusion: null }
    const others = [{ ...listed, id: 4, name: 'Mutations', event: 'schedule' }, { ...listed, id: 5, event: 'push' }, { ...listed, id: 6, name: 'Release' }]
    const answering = (runs: object[]): GhCiRuns => new GhCiRuns(ghAnswering({ status: 0, stdout: JSON.stringify({ workflow_runs: runs }), stderr: '' }).port)
    const runOf = (databaseId: number): ReleaseRun => ({ databaseId, status: 'in_progress', conclusion: null })
    const inMemory = new InMemoryCi({ pullRequestRuns: { [CI_WORKFLOW]: { [HEAD]: runOf(7) }, [MUTATIONS_WORKFLOW]: { [HEAD]: runOf(8) } } })

    for (const [workflow, id] of [[CI_WORKFLOW, 7], [MUTATIONS_WORKFLOW, 8]] as const) {
      expect(inMemory.pullRequestRunOn(HEAD, workflow)).toEqual({ kind: 'read', value: runOf(id) })
      expect(answering([...others, listed, { ...listed, id: 8, name: 'Mutations' }]).pullRequestRunOn(HEAD, workflow)).toEqual(inMemory.pullRequestRunOn(HEAD, workflow))
      expect(answering(others).pullRequestRunOn(HEAD, workflow)).toEqual(inMemory.pullRequestRunOn('other', workflow))
    }
  })

  it('the stored artifacts are read page by page, newest first, without the expired ones, and read the same over both', () => {
    const run = { id: 42, head_sha: HEAD, head_branch: 'main', repository_id: 1, head_repository_id: 1 }
    const answered = { id: 1, expired: false, created_at: 'a', workflow_run: run }
    const first = Array.from({ length: 100 }, () => ({ ...answered, expired: true }))
    const second = [answered, { ...answered, id: 3, workflow_run: { ...run, head_repository_id: 2 } }, { ...answered, id: 2, workflow_run: { ...run, head_branch: 'feat/x' } }, { ...answered, id: 4, workflow_run: null }]
    const { port, calls } = ghAnswering({ status: 0, stdout: JSON.stringify({ artifacts: first }), stderr: '' }, { status: 0, stdout: JSON.stringify({ artifacts: second }), stderr: '' })
    const artifact = { id: 1, run: 42, head: HEAD, createdAt: 'a', fromMain: true }
    const inMemory = new InMemoryCi({ stored: { night: [artifact, { ...artifact, id: 3, fromMain: false }, { ...artifact, id: 2, fromMain: false }] } })

    expect(new GhCiRuns(port).artifactsStored('night')).toEqual(inMemory.artifactsStored('night'))
    expect(calls).toEqual([1, 2].map(page => ['api', `repos/{owner}/{repo}/actions/artifacts?name=night&per_page=100&page=${page}`]))
    expect(new GhCiRuns(ghAnswering({ status: 1, stdout: '', stderr: 'boom' }).port).artifactsStored('night')).toMatchObject({ kind: 'failed' })
  })

  it('the closed pull requests are read up to the page that ends with the last one asked for', () => {
    const answered = (number: number): object => ({ number, updated_at: 'u', merged_at: number % 2 === 0 ? 'm' : null, merge_commit_sha: HEAD, head: { sha: HEAD } })
    const page = (from: number): GhSpawned => ({ status: 0, stdout: JSON.stringify(Array.from({ length: 100 }, (_, at) => answered(from - at))), stderr: '' })
    const { port, calls } = ghAnswering(page(400), page(300), page(200))
    const read = new GhCiRuns(port).closedPulls('created', ({ number }) => number <= 250)

    expect(read.kind === 'read' && [read.value.length, read.value[0], read.value[1]]).toEqual([200, { number: 400, head: HEAD, merge: HEAD, updatedAt: 'u' }, { number: 399, head: HEAD, merge: null, updatedAt: 'u' }])
    expect(calls).toEqual([1, 2].map(at => ['api', `repos/{owner}/{repo}/pulls?state=closed&base=main&sort=created&direction=desc&per_page=100&page=${at}`]))
  })

  it('a repository whose default branch is not main is read by that branch', () => {
    const artifact = (id: number, branch: string): object => ({ id, expired: false, created_at: 'c', workflow_run: { id, head_sha: HEAD, head_branch: branch, repository_id: 1, head_repository_id: 1 } })
    const answer = (stdout: object): GhSpawned => ({ status: 0, stdout: JSON.stringify(stdout), stderr: '' })
    const { port, calls } = ghAnswering(answer({ default_branch: 'release/next' }), answer({ artifacts: [artifact(2, 'release/next'), artifact(1, 'main')] }), answer([]))
    const branch = new GhCiRuns(port).defaultBranch()
    const ci = new GhCiRuns(port, branch.kind === 'read' ? branch.value : undefined)
    const stored = ci.artifactsStored('night')
    ci.closedPulls('updated', () => true)

    expect(branch).toEqual({ kind: 'read', value: 'release/next' })
    expect(stored.kind === 'read' && stored.value.map(({ id, fromMain }) => [id, fromMain])).toEqual([[2, true], [1, false]])
    expect(calls[0]).toEqual(['api', 'repos/{owner}/{repo}'])
    expect(calls.at(-1)![1]).toContain('&base=release%2Fnext&')
    expect(new GhCiRuns(ghAnswering({ status: 1, stdout: '', stderr: 'boom' }).port).defaultBranch()).toMatchObject({ kind: 'failed' })
  })

  it('a download that failed says by which cause', () => {
    const { port } = ghAnswering({ status: 1, stdout: '', stderr: 'no artifact matches any of the names' })

    expect(new GhCiRuns(port).downloadArtifact(42, { name: 'absent', dir: 'out' })).toMatchObject({ done: false, cause: 'failed' })
  })

  it('an artifact and a cancellation read the same over both', () => {
    const { port, calls } = ghAnswering({ status: 0, stdout: '{"total_count":1}', stderr: '' })
    const overGh = new GhCiRuns(port)
    const inMemory = new InMemoryCi({ artifacts: { 42: ['stage'] } })

    expect(overGh.artifactsNamed(RUN, 'stage')).toEqual(inMemory.artifactsNamed(RUN, 'stage'))
    expect(overGh.downloadArtifact(42, { name: 'stage', dir: 'out' })).toEqual(inMemory.downloadArtifact(42, { name: 'stage', dir: 'out' }))
    expect(overGh.cancel(RUN)).toBe(inMemory.cancel(RUN))
    expect(calls.slice(1)).toEqual([['run', 'download', '42', '--name', 'stage', '--dir', 'out'], ['run', 'cancel', '42', '--repo', 'owner/repo']])
    expect(inMemory.cancelled).toEqual([RUN])
    expect(inMemory.downloadArtifact(42, { name: 'absent', dir: 'out' })).toEqual({ done: false, reason: 'no artifact absent on run 42' })
  })

  it('the in-memory adapter holds a failed job log per head', () => {
    const log = { log: 'FAIL x', jobLink: null }
    const ci = new InMemoryCi({ failedLogs: { [HEAD]: log } })

    expect(ci.failureLogOn(HEAD)).toEqual(log)
    expect(ci.failureLogOn('other')).toBeNull()
  })

  it('an observation carries the CI word, and the failed checks only when there are some, in the order its digest was taken', () => {
    expect(JSON.stringify(ciFieldsOfObservation({ state: 'green', failedChecks: [] }))).toBe('{"ci":"green"}')
    expect(JSON.stringify(ciFieldsOfObservation({ state: 'red', failedChecks: ['vitest 1/4'] }))).toBe('{"ci":"red","failed_checks":["vitest 1/4"]}')
  })

  it('a CI word a record carries reads as that word and anything else as no reading', () => {
    expect(['pending', 'green', 'red'].map(ciWord)).toEqual(['pending', 'green', 'red'])
    expect([null, undefined, 'success', 3].map(ciWord)).toEqual([null, null, null, null])
  })
})

describe('a long failed-job log', () => {
  const PREFIX = 'vitest 2/4\tUNKNOWN STEP\t2026-11-05T10:00:00.1234567Z '
  const REAL_FAILURE = 'FAIL  scripts/tests/bus/queue.test.ts > the queue > expected 1 to be 2'
  const FILLER = 'compiling a module nobody asked about'
  const logged = (lines: readonly string[]): string => lines.map(line => `${PREFIX}${line}`).join('\n')
  const fill = (count: number, line = FILLER): string[] => Array.from<string>({ length: count }).fill(line)

  it('a log longer than the bound keeps its failure block', () => {
    const noisyMarkers = fill(2_000, 'ERROR a retried request that later passed')
    const log = logged([...noisyMarkers, ...fill(100), 'context before', REAL_FAILURE, 'the stack under it', ...fill(5_000), 'the last line'])

    const text = ciLogForPrompt({ log, jobLink: null })

    expect(log.length).toBeGreaterThan(5 * CI_LOG_CEILING)
    expect(text.length).toBeLessThanOrEqual(CI_LOG_CEILING)
    expect(text).toContain('context before')
    expect(text).toContain(REAL_FAILURE)
    expect(text).toContain('the stack under it')
    expect(text).toContain('the last line')
    expect(text).toContain('ERROR a retried request')
  })

  it('kept blocks stay in the order of the log', () => {
    const log = logged(['ERROR the first', ...fill(100), 'ERROR the second', ...fill(5_000), 'the last line'])

    const text = ciLogForPrompt({ log, jobLink: null })

    expect(text.indexOf('ERROR the first')).toBeLessThan(text.indexOf('ERROR the second'))
    expect(text.indexOf('ERROR the second')).toBeLessThan(text.indexOf('the last line'))
  })

  it('a gh output over a mebibyte reads whole', () => {
    const bytes = 2 * 1024 * 1024
    const port = ghPort({ command: process.execPath, environment: {}, attempts: 1, budget: BUDGET })

    const read = port.call(['-e', `process.stdout.write('x'.repeat(${bytes}))`])

    expect(read.kind === 'ran' && read.stdout.length).toBe(bytes)
  })
})

describe('the failed tests of a job log', () => {
  const [HOLDS, WORKS] = ['tests/a.test.ts > a law > holds', 'tests/b.test.ts > it > works']
  const log = (...lines: string[]): string => lines.map(line => `2026-12-29T10:00:00.1234567Z ${line}\n`).join('')
  const summary = (files: number, tests: number): string[] => [` Test Files  ${files} failed | 9 passed (${files + 9})`, `      Tests  ${tests} failed | 90 passed (${tests + 90})`]

  it('names each failed test once, sorted, through the colours vitest prints', () => {
    expect(failedTestsInLog(log(`\u001B[41m\u001B[1m FAIL \u001B[22m\u001B[49m ${WORKS}`, ` FAIL  ${HOLDS}`, ` FAIL  ${HOLDS}`, ...summary(2, 2)))).toEqual({ names: [HOLDS, WORKS], complete: true })
  })

  it('names a file that failed to load by its path', () => {
    expect(failedTestsInLog(log(' FAIL  tests/a.test.ts [ tests/a.test.ts ]', ' Test Files  1 failed (1)', '      Tests  no tests'))).toEqual({ names: ['tests/a.test.ts'], complete: true })
  })

  it.each([
    { name: 'counts more failed tests than it names', lines: [` FAIL  ${HOLDS}`, ...summary(1, 2)] },
    { name: 'counts more failed files than it names', lines: [` FAIL  ${HOLDS}`, ...summary(2, 1)] },
    { name: 'holds an unhandled error', lines: [` FAIL  ${HOLDS}`, ...summary(1, 1), '     Errors  1 error'] },
    { name: 'ends before the summary', lines: [` FAIL  ${HOLDS}`] },
  ])('a log that $name is not complete', ({ lines }) => {
    expect(failedTestsInLog(log(...lines))).toEqual({ names: [HOLDS], complete: false })
  })

  it('a failed job with no failed test, or a cancelled one, leaves the names incomplete', () => {
    const { meter, endpoints } = meterAnswering(log(` FAIL  ${HOLDS}`, ...summary(1, 1)))
    expect(failedTestsOf(meter, [{ id: 7, name: 'vitest 1/8', conclusion: 'failure' }])).toEqual({ names: [HOLDS], complete: true })
    expect(failedTestsOf(meter, [{ id: 7, name: 'vitest 1/8', conclusion: 'failure' }, { id: 8, name: 'vitest 2/8', conclusion: 'cancelled' }])).toEqual({ names: [HOLDS], complete: false })
    expect(endpoints).toEqual([jobLogEndpoint(7), jobLogEndpoint(7)])
    expect(failedTestsOf(meterAnswering(log('error TS2322')).meter, [{ id: 9, name: 'typecheck', conclusion: 'failure' }])).toEqual({ names: [], complete: false })
    expect(failedTestsOf(meter, [])).toEqual({ names: [], complete: false })
  })
})

describe('the log of a failed job over the gh call', () => {
  const FLAG = '--allow-escape-sequences'
  const JOB = [{ id: 7, name: 'vitest 1/8', conclusion: 'failure' }]
  const HOLDS = 'tests/a.test.ts > a law > holds'
  const LOG = `2026-12-29T10:00:00.1234567Z \u001B[41m FAIL \u001B[49m ${HOLDS}\n2026-12-29T10:00:00.1234567Z  Test Files  1 failed (1)\n2026-12-29T10:00:00.1234567Z       Tests  1 failed (1)\n`
  const OK_HEADERS = 'HTTP/2.0 200 OK\nContent-Type: text/plain\n\n'
  const REFUSED: GhSpawned = { status: 1, stdout: OK_HEADERS, stderr: 'the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway' }

  function read(answer: (args: readonly string[]) => string | GhSpawned): { gh: InMemoryGh, failed: () => ReturnType<typeof failedTestsOf> } {
    const gh = new InMemoryGh(answer)
    return { gh, failed: () => failedTestsOf(new Meter(ghApi('.', gh.port()), () => 0), JOB) }
  }

  it('asks gh for the escape sequences a job log holds, which gh refuses to print without the flag', () => {
    const { gh, failed } = read(args => args.includes(FLAG) ? `${OK_HEADERS}${LOG}` : REFUSED)
    expect(failed()).toEqual({ names: [HOLDS], complete: true })
    expect(gh.calls.map(call => call.args)).toEqual([['api', '--include', '--method', 'GET', FLAG, jobLogEndpoint(7)]])
  })

  it.each([
    { name: 'gh refuses to print', answer: REFUSED },
    { name: 'is empty', answer: OK_HEADERS },
    { name: 'GitHub fails to serve', answer: { status: 1, stdout: 'HTTP/2.0 502 Bad Gateway\n\n', stderr: 'gh: HTTP 502' } },
  ])('a log that $name is a failed read, not a log with no failed test', ({ answer }) => {
    expect(read(() => answer).failed()).toBeNull()
  })

  it.each([
    { name: 'a 429', stdout: 'HTTP/2.0 429 Too Many Requests\nRetry-After: 90\n\n{}' },
    { name: 'a 403 with retry-after', stdout: 'HTTP/2.0 403 Forbidden\nRetry-After: 90\n\n{}' },
  ])('$name reaches the caller with its retry-after', ({ stdout }) => {
    const { failed } = read(() => ({ status: 1, stdout, stderr: 'gh: refused' }))
    expect(failed).toThrow(RateLimited)
    expect(failed).toThrow('retry after 90 s')
  })

  it.each([
    { name: 'a 403 that names no rate limit', stdout: 'HTTP/2.0 403 Forbidden\nX-Ratelimit-Remaining: 4000\n\n{"message":"Must have admin rights to Repository."}' },
    { name: 'an expired log', stdout: 'HTTP/2.0 410 Gone\n\n{"message":"Gone"}' },
  ])('$name leaves the names incomplete and is no rate limit', ({ stdout }) => {
    expect(read(() => ({ status: 1, stdout, stderr: 'gh: refused' })).failed()).toEqual({ names: [], complete: false })
  })
})

describe('the annotations of a check run', () => {
  const URL = 'https://api.github.com/repos/owner/repo/check-runs/77/annotations'

  it('reads the titles over the annotations url GitHub gave the failed check run', () => {
    const { meter, endpoints } = meterAnswering([{ title: 'CI abandoned', message: 'a rerun is due' }, { message: 'Process completed with exit code 1.' }])

    expect(annotationTitles(meter, { conclusion: 'failure', output: { annotations_count: 2, annotations_url: URL } })).toEqual(['CI abandoned'])
    expect(endpoints).toEqual(['repos/owner/repo/check-runs/77/annotations'])
  })

  it('reads nothing for a check run that did not fail, has no annotation, or names no API url', () => {
    const { meter, endpoints } = meterAnswering([{ title: 'CI abandoned' }])

    expect(annotationTitles(meter, { conclusion: 'success', output: { annotations_count: 1, annotations_url: URL } })).toEqual([])
    expect(annotationTitles(meter, { conclusion: 'failure', output: { annotations_count: 0, annotations_url: URL } })).toEqual([])
    expect(annotationTitles(meter, { conclusion: 'failure', output: { annotations_count: 1, annotations_url: 'file:///etc/passwd' } })).toEqual([])
    expect(annotationTitles(meter, undefined)).toEqual([])
    expect(endpoints).toEqual([])
  })
})
