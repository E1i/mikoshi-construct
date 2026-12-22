import type * as ChildProcesses from 'node:child_process'
import type { VersionHeadReads, VersionSmokeAlarm, VersionSmokeSetting } from '../../nodes/merge/version-smoke.js'
import type { SmokeState } from '../../release/version-pr-guard.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MACHINE_DIR_VARIABLE, MACHINE_SMOKE_FILE } from '../../core/machine-sessions.js'
import { checkoutRepository, CONSUMER_SMOKE_CONTEXT, CONSUMER_SMOKE_SCRIPT, ghFailedJobsRerun, ghSmokeStatusPost, OPEN_PULLS_PATH, PACKED_CHECKOUT_FLAG, REPOSITORY_OF_THE_CHECKOUT, REQUIRED_SMOKE_FIELDS, SMOKE_ERRORS_PER_HEAD, smokeArgs, smokeCommand, smokeSettingOf, statusesPath, VersionHeadWatch, VersionSmoke, versionSmokeAlarms, versionSmokeOnTheMachine } from '../../nodes/merge/version-smoke.js'
import { rerunFailedJobsEndpoint, runsOnHeadEndpoint } from '../../ports/ci-reading.js'
import { InMemoryGh } from '../../ports/gh.js'
import { guardVersionPr, SMOKE_STATUS_CONTEXT } from '../../release/version-pr-guard.js'
import { sha } from '../bus/github-fake.js'

interface Spawned {
  file: string
  args: readonly string[]
  options: ChildProcesses.SpawnOptions
}

const spawns = vi.hoisted(() => ({ recording: false, seen: [] as Spawned[] }))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcesses>()
  const spawn = (file: string, args: readonly string[], options: ChildProcesses.SpawnOptions): ChildProcesses.ChildProcess => {
    if (!spawns.recording)
      return actual.spawn(file, args, options)
    spawns.seen.push({ file, args, options })
    return { pid: 4242, on: () => undefined, unref: () => undefined } as unknown as ChildProcesses.ChildProcess
  }
  return { ...actual, spawn }
})

const VERSION_HEAD = sha('f')
const VERSION_PR = 2114
const CHECKOUT_REPOSITORY = 'owner/product'
const CHECKOUT = '/factory/checkout'
const SETTING: VersionSmokeSetting = { scratchRepo: 'scratch/consumer', remote: 'git@example.com:scratch/consumer.git', browserLab: '/opt/browser-lab/cli.js', url: null }

function machineDirWith(setting: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'version-smoke-machine-'))
  if (setting !== null)
    writeFileSync(path.join(dir, MACHINE_SMOKE_FILE), typeof setting === 'string' ? setting : JSON.stringify(setting))
  return dir
}

afterEach(() => {
  spawns.recording = false
  spawns.seen.splice(0)
})

const REBUILT_HEAD = sha('e')
const FROM_THE_FILE = { scratchRepo: SETTING.scratchRepo, remote: SETTING.remote, browserLab: SETTING.browserLab }
const SMOKE_VARIABLES = { CONSTRUCT_SMOKE_SCRATCH_REPO: 'env/scratch', CONSTRUCT_SMOKE_REMOTE: 'https://example.com/env.git', CONSTRUCT_SMOKE_BROWSER_LAB: '/env/browser-lab.js', CONSTRUCT_SMOKE_URL: 'https://example.com/env' }

const NOTHING_ON_THE_HEAD: VersionHeadReads = { statusesOf: () => [], runsOf: () => ({ workflow_runs: [] }) }

function dutyOver(dir: () => string, start: () => void = () => {}): VersionSmoke {
  return new VersionSmoke({ setting: () => smokeSettingOf(dir()), post: () => {}, start, rerun: () => {}, now: Date.now })
}

describe('the duty reads the smoke setting from smoke.json in the machine directory', () => {
  it('the smoke setting is read from smoke.json, and the smoke variables are not read', () => {
    expect(smokeSettingOf(machineDirWith({ ...FROM_THE_FILE, url: 'https://example.org' }))).toEqual({ kind: 'set', setting: { ...FROM_THE_FILE, url: 'https://example.org' } })
    expect(smokeSettingOf(machineDirWith({ ...FROM_THE_FILE, remote: ' ', browserLab: 7 }))).toEqual({ kind: 'unset', file: expect.stringMatching(/smoke\.json$/), absent: false, missing: ['remote', 'browserLab'] })
    expect(smokeSettingOf(machineDirWith('not json'))).toMatchObject({ kind: 'unset', absent: true, missing: [...REQUIRED_SMOKE_FIELDS] })

    const gh = new InMemoryGh(() => '{}')
    const empty = machineDirWith(null)
    const outcome = versionSmokeOnTheMachine(empty, { [MACHINE_DIR_VARIABLE]: empty, ...SMOKE_VARIABLES }, gh.port()).onHead(VERSION_HEAD, () => [])
    expect(outcome).toEqual({ kind: 'unset', head: VERSION_HEAD, file: path.join(empty, MACHINE_SMOKE_FILE), absent: true, missing: [...REQUIRED_SMOKE_FIELDS] })
    expect(gh.calls).toEqual([])
  })

  it('a smoke.json holding a JSON array reads as absent', () => {
    expect(smokeSettingOf(machineDirWith([FROM_THE_FILE]))).toMatchObject({ kind: 'unset', absent: true, missing: [...REQUIRED_SMOKE_FIELDS] })
  })

  it('a smoke.json that exists and lacks a field alarms naming the file and the field, not a missing file', () => {
    const dir = machineDirWith({ ...FROM_THE_FILE, remote: '' })
    const file = path.join(dir, MACHINE_SMOKE_FILE)
    const duty = dutyOver(() => dir)

    expect(duty.onHead(VERSION_HEAD, () => [])).toEqual({ kind: 'unset', head: VERSION_HEAD, file, absent: false, missing: ['remote'] })
    const [alarm] = versionSmokeAlarms(duty, [{ pr: VERSION_PR, head: VERSION_HEAD }], NOTHING_ON_THE_HEAD)
    expect(alarm!.detail).toContain(`${file} lacks remote`)
    expect(alarm!.detail).not.toContain('missing or is not a JSON object')
  })

  it('an unset alarm keeps its cause across heads and changes it with the file and with what the file lacks', () => {
    const first = machineDirWith(null)
    const second = machineDirWith(null)
    let dir = first
    const duty = dutyOver(() => dir)
    const causeOn = (head: string): string => versionSmokeAlarms(duty, [{ pr: VERSION_PR, head }], NOTHING_ON_THE_HEAD)[0]!.cause

    const absentInFirst = causeOn(VERSION_HEAD)
    expect(causeOn(REBUILT_HEAD)).toBe(absentInFirst)
    writeFileSync(path.join(first, MACHINE_SMOKE_FILE), JSON.stringify({ ...FROM_THE_FILE, browserLab: '' }))
    const lackingInFirst = causeOn(REBUILT_HEAD)
    dir = second
    const absentInSecond = causeOn(REBUILT_HEAD)

    expect(new Set([absentInFirst, lackingInFirst, absentInSecond]).size).toBe(3)
  })

  it('unread and not-started alarms stay one per version head', () => {
    const set = machineDirWith(FROM_THE_FILE)
    const heads = [{ pr: VERSION_PR, head: VERSION_HEAD }, { pr: VERSION_PR, head: REBUILT_HEAD }]
    const failingStart = (): void => {
      throw new Error('ENOENT')
    }

    const unread = versionSmokeAlarms(dutyOver(() => set), heads, { ...NOTHING_ON_THE_HEAD, statusesOf: () => ({ message: 'Not Found' }) }).map(alarm => alarm.cause)
    const notStarted = versionSmokeAlarms(dutyOver(() => set, failingStart), heads, NOTHING_ON_THE_HEAD).map(alarm => alarm.cause)

    expect(new Set(unread).size).toBe(2)
    expect(new Set(notStarted).size).toBe(2)
  })
})

describe('the version-pr guard reads a missing or pending smoke as the factory running it', () => {
  const CHANGESET_DIR_WITH_NOTHING_PENDING = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'construct-smoke-head-'))
    for (const name of ['README.md', 'config.json'])
      writeFileSync(path.join(dir, name), '')
    return dir
  }
  const release = (): { version: string, changelog: string } => ({ version: '9.9.9', changelog: '# pkg\n\n## 9.9.9\n\n### Patch Changes\n\n- Short.\n' })
  const linesOn = (state: Exclude<SmokeState, 'success'>): string => guardVersionPr('changeset-release/main', CHANGESET_DIR_WITH_NOTHING_PENDING(), release, { state, note: 'a note' }).lines.join('\n')

  it('the version-pr guard no longer tells the owner to run consumer-smoke.ts by hand', () => {
    for (const state of ['missing', 'pending', 'failure', 'error', 'unread'] as const) {
      const lines = linesOn(state)
      expect(lines, state).not.toContain('consumer-smoke.ts')
      expect(lines, state).not.toMatch(/\brun scripts\//)
      expect(lines, state).toContain(`${SMOKE_STATUS_CONTEXT} is ${state}`)
    }
    expect(linesOn('missing')).toContain('The factory is running it')
    expect(linesOn('pending')).toContain('The factory is running it')
    expect(linesOn('failure')).toContain('A capability with no green smoke run is not shipped as working.')
  })

  it('an error tells the reader that the same head is retried by itself, and when the retries are spent', () => {
    const lines = linesOn('error')
    expect(lines).toContain(`It starts the smoke again on this same head until ${SMOKE_ERRORS_PER_HEAD} error statuses stand on it, and reruns the failed CI jobs once the smoke is green`)
    expect(lines).toContain('after the third error it does not retry this head, so fix what the status names, and the next head the release bot pushes is smoked.')
    expect(lines).not.toContain('is smoked again')
  })
})

describe('the duty and the smoke speak of one status and one script', () => {
  it('the duty posts the context the guard reads and starts a script that exists', () => {
    expect(CONSUMER_SMOKE_CONTEXT).toBe(SMOKE_STATUS_CONTEXT)
    expect(existsSync(CONSUMER_SMOKE_SCRIPT)).toBe(true)
  })

  it('reads its setting from the machine file and names every field that is missing', () => {
    const empty = machineDirWith(null)
    expect(smokeSettingOf(empty)).toEqual({ kind: 'unset', file: path.join(empty, MACHINE_SMOKE_FILE), absent: true, missing: [...REQUIRED_SMOKE_FIELDS] })
    expect(smokeSettingOf(machineDirWith({ scratchRepo: 'a/b', remote: ' ', browserLab: '/x' }))).toMatchObject({ kind: 'unset', absent: false, missing: ['remote'] })
    const fields = { scratchRepo: SETTING.scratchRepo, remote: SETTING.remote, browserLab: SETTING.browserLab }
    expect(smokeSettingOf(machineDirWith(fields))).toEqual({ kind: 'set', setting: SETTING })
    expect(smokeSettingOf(machineDirWith({ ...fields, url: 'https://example.org' }))).toEqual({ kind: 'set', setting: { ...SETTING, url: 'https://example.org' } })
  })

  it('starts the smoke on the head it saw and posts its verdict to the repository of the checkout', () => {
    expect(smokeArgs(VERSION_HEAD, SETTING, CHECKOUT_REPOSITORY, CHECKOUT)).toEqual([CONSUMER_SMOKE_SCRIPT, '--head', VERSION_HEAD, '--repo', CHECKOUT_REPOSITORY, '--scratch-repo', SETTING.scratchRepo, '--remote', SETTING.remote, '--browser-lab', SETTING.browserLab, PACKED_CHECKOUT_FLAG, CHECKOUT])
    expect(smokeArgs(VERSION_HEAD, { ...SETTING, url: 'https://example.org' }, CHECKOUT_REPOSITORY, CHECKOUT).slice(-2)).toEqual(['--url', 'https://example.org'])
  })

  it('the smoke is handed the checkout to pack, never its dist/cli.js nor construct on PATH', () => {
    spawns.recording = true
    const cwd = mkdtempSync(path.join(tmpdir(), 'version-smoke-build-'))
    const env = { [MACHINE_DIR_VARIABLE]: machineDirWith({ scratchRepo: SETTING.scratchRepo, remote: SETTING.remote, browserLab: SETTING.browserLab }) }

    versionSmokeOnTheMachine(cwd, env, new InMemoryGh(() => '{}').port(), () => `git@github.com:${CHECKOUT_REPOSITORY}.git`).onHead(sha('c'), () => [])

    const args = spawns.seen.at(-1)!.args
    expect(args[args.indexOf(PACKED_CHECKOUT_FLAG) + 1]).toBe(path.resolve(cwd))
    expect(args).not.toContain('--construct')
    expect(args.join(' ')).not.toContain(path.join('dist', 'cli.js'))
    expect(args).not.toContain('construct')
  })

  it('passes the smoke the explicit repository its origin remote names, never the placeholder gh resolves in the smoke folder', () => {
    for (const origin of ['git@github.com:owner/product.git\n', 'https://github.com/owner/product.git', 'https://github.com/owner/product', 'ssh://git@github.com/owner/product.git'])
      expect(checkoutRepository('/repo', () => origin), origin).toBe(CHECKOUT_REPOSITORY)
    expect(() => checkoutRepository('/repo', () => 'https://example.com/owner/product.git')).toThrow(/names no GitHub repository/)
    expect(CHECKOUT_REPOSITORY).not.toBe(REPOSITORY_OF_THE_CHECKOUT)
  })

  it('the command line the duty spawns loads the smoke script, so a started smoke is a running one', () => {
    const command = smokeCommand(VERSION_HEAD, SETTING, CHECKOUT_REPOSITORY, CHECKOUT)
    const loadOnly = command.args.slice(0, command.args.indexOf('--head'))

    const ran = spawnSync(command.file, loadOnly, { encoding: 'utf8', timeout: 120_000 })

    expect(loadOnly.at(-1)).toBe(CONSUMER_SMOKE_SCRIPT)
    expect(command.args.slice(loadOnly.length)).toEqual(smokeArgs(VERSION_HEAD, SETTING, CHECKOUT_REPOSITORY, CHECKOUT).slice(1))
    expect(ran.stderr).not.toContain('ERR_MODULE_NOT_FOUND')
    expect(ran.stderr).toContain('usage: consumer-smoke --head')
  }, 150_000)

  it('the duty on this machine spawns the smoke command, detached in the checkout, for the head it starts', () => {
    spawns.recording = true
    const cwd = mkdtempSync(path.join(tmpdir(), 'version-smoke-spawn-'))
    const env = { [MACHINE_DIR_VARIABLE]: machineDirWith({ scratchRepo: SETTING.scratchRepo, remote: SETTING.remote, browserLab: SETTING.browserLab }) }
    const gh = new InMemoryGh(() => '{}')
    const head = sha('d')

    const outcome = versionSmokeOnTheMachine(cwd, env, gh.port(), () => `git@github.com:${CHECKOUT_REPOSITORY}.git`).onHead(head, () => [])

    expect(outcome).toEqual({ kind: 'started', head })
    const command = smokeCommand(head, SETTING, CHECKOUT_REPOSITORY, cwd)
    expect(spawns.seen.map(({ file, args }) => ({ file, args }))).toEqual([{ file: command.file, args: command.args }])
    expect(spawns.seen[0]!.options).toMatchObject({ cwd, env, detached: true })
    expect(gh.calls.map(call => call.args.find(arg => arg.startsWith('state=')))).toEqual(['state=pending'])
  })

  it('posts the pending and error statuses through gh in the checkout', () => {
    const gh = new InMemoryGh(() => '{}')

    ghSmokeStatusPost('/repo', gh.port())(VERSION_HEAD, 'pending', 'x'.repeat(300))

    expect(gh.calls[0]!.args).toEqual(['api', '--method', 'POST', `repos/${REPOSITORY_OF_THE_CHECKOUT}/statuses/${VERSION_HEAD}`, '-f', 'state=pending', '-f', `context=${CONSUMER_SMOKE_CONTEXT}`, '-f', `description=${'x'.repeat(140)}`])
    expect(gh.calls[0]!.options.cwd).toBe('/repo')
    const refused = new InMemoryGh(() => ({ status: 1, stdout: '', stderr: 'HTTP 403' }))
    expect(() => ghSmokeStatusPost('/repo', refused.port({ attempts: 1 }))(VERSION_HEAD, 'error', 'why')).toThrow(/was not posted/)
  })
})

const SMOKE_POSTED_AT = '2026-12-21T12:07:36Z'
const BEFORE_THE_SMOKE = '2026-12-21T12:02:59Z'
const JUST_BEFORE_THE_SMOKE = '2026-12-21T12:07:35Z'
const AFTER_THE_SMOKE = '2026-12-21T12:07:37Z'
const CI_RUN = 700

interface HeadStatus {
  context: string
  state: string
  description: string
  created_at: string
  updated_at: string
}

interface HeadRun {
  id: number
  name: string
  status: string
  conclusion: string | null
  run_attempt: number
  run_started_at: string
}

function ciRun(over: Partial<HeadRun> = {}): HeadRun {
  return { id: CI_RUN, name: 'CI', status: 'completed', conclusion: 'failure', run_attempt: 1, run_started_at: BEFORE_THE_SMOKE, ...over }
}

class VersionHeadOnGitHub {
  statuses: HeadStatus[] = []
  runs: unknown = []
  runsAnswer = 200
  rerunRefusal: string | null = null
  readonly starts: string[] = []
  readonly reruns: number[] = []
  readonly reads: string[] = []

  private readonly watched = new VersionHeadWatch(new VersionSmoke({
    setting: () => ({ kind: 'set', setting: SETTING }),
    post: (_head, state, description) => this.posts(state, description),
    start: (head) => {
      this.starts.push(head)
    },
    rerun: (run) => {
      this.reruns.push(run)
      if (this.rerunRefusal !== null)
        throw new Error(this.rerunRefusal)
    },
    now: () => Date.parse(SMOKE_POSTED_AT),
  }), endpoint => this.answer(endpoint), () => Date.parse(SMOKE_POSTED_AT))

  posts(state: string, description = 'a verdict', context = CONSUMER_SMOKE_CONTEXT): void {
    this.statuses.unshift({ context, state, description, created_at: SMOKE_POSTED_AT, updated_at: SMOKE_POSTED_AT })
  }

  tick(): VersionSmokeAlarm[] {
    return this.watched.watch()
  }

  answer(endpoint: string): { status: number, headers: Record<string, string>, body: unknown } {
    this.reads.push(endpoint)
    const answers: Record<string, { status: number, body: unknown }> = {
      [OPEN_PULLS_PATH]: { status: 200, body: [{ number: VERSION_PR, head: { sha: VERSION_HEAD, ref: 'changeset-release/main' } }] },
      [statusesPath(REPOSITORY_OF_THE_CHECKOUT, VERSION_HEAD)]: { status: 200, body: this.statuses },
      [runsOnHeadEndpoint(VERSION_HEAD)]: { status: this.runsAnswer, body: { workflow_runs: this.runs } },
    }
    return { headers: {}, ...(answers[endpoint] ?? { status: 404, body: null }) }
  }
}

describe('an environment red of the smoke is rerun on the same head', () => {
  it('an error status starts the smoke again on the same head until three errors stand on it', () => {
    const gitHub = new VersionHeadOnGitHub()
    for (const errors of [1, 2]) {
      gitHub.posts('error', `environment: git push never ran, ${errors}`)
      gitHub.posts('error', 'another context', 'review')
      expect(gitHub.tick(), `${errors} errors`).toEqual([])
      expect(gitHub.starts, `${errors} errors`).toHaveLength(errors)
      gitHub.tick()
      expect(gitHub.starts, 'a running smoke is not started beside itself').toHaveLength(errors)
    }
    gitHub.posts('error', 'environment: browser tool missing (exit 127)')

    const first = gitHub.tick()
    const second = gitHub.tick()

    expect(gitHub.starts).toEqual([VERSION_HEAD, VERSION_HEAD])
    expect(first).toEqual([{ pr: VERSION_PR, head: VERSION_HEAD, kind: 'exhausted', cause: `${VERSION_HEAD}:exhausted`, detail: `the consumer smoke is not started again on ${VERSION_HEAD}, the head of version pull request #${VERSION_PR}: 3 error statuses stand on it; the last says: environment: browser tool missing (exit 127)` }])
    expect(second).toEqual(first)
  })

  it('a failure status is final for its head', () => {
    const gitHub = new VersionHeadOnGitHub()
    gitHub.posts('error')
    gitHub.posts('failure')
    gitHub.runs = [ciRun()]

    expect(gitHub.tick()).toEqual([])

    expect(gitHub.starts).toEqual([])
    expect(gitHub.reruns).toEqual([])
    expect(gitHub.reads).not.toContain(runsOnHeadEndpoint(VERSION_HEAD))
  })
})

describe('ci rereads the smoke until the smoke is final', () => {
  function afterTheGreenSmoke(...runs: Partial<HeadRun>[]): VersionHeadOnGitHub {
    const gitHub = new VersionHeadOnGitHub()
    gitHub.posts('success')
    gitHub.runs = runs.map(ciRun)
    return gitHub
  }

  it('a green smoke reruns the failed first attempt of CI on its head once', () => {
    const gitHub = afterTheGreenSmoke({})
    expect(gitHub.tick()).toEqual([])
    expect(gitHub.reruns).toEqual([CI_RUN])

    gitHub.runs = [ciRun({ run_attempt: 2, status: 'in_progress', conclusion: null, run_started_at: AFTER_THE_SMOKE })]
    gitHub.tick()
    gitHub.runs = [ciRun({ run_attempt: 2, run_started_at: AFTER_THE_SMOKE })]
    gitHub.tick()

    expect(gitHub.reruns).toEqual([CI_RUN])
    expect(gitHub.starts).toEqual([])
  })

  it('a failed second attempt of CI that started before the smoke was final is rerun too', () => {
    const gitHub = afterTheGreenSmoke({ run_attempt: 2, run_started_at: JUST_BEFORE_THE_SMOKE })
    gitHub.tick()
    expect(gitHub.reruns).toEqual([CI_RUN])
  })

  it('a failed CI attempt that started after the green smoke is not rerun', () => {
    for (const startedAt of [SMOKE_POSTED_AT, AFTER_THE_SMOKE, 'no moment']) {
      const gitHub = afterTheGreenSmoke({ run_started_at: startedAt })
      expect(gitHub.tick(), startedAt).toEqual([])
      expect(gitHub.reruns, startedAt).toEqual([])
    }
  })

  it('a run still in progress is read again on the next tick and rerun once it has failed', () => {
    const gitHub = afterTheGreenSmoke({ status: 'in_progress' })
    gitHub.tick()
    expect(gitHub.reruns).toEqual([])
    gitHub.runs = [ciRun()]
    gitHub.tick()
    expect(gitHub.reruns).toEqual([CI_RUN])
  })

  it.each<[string, Partial<HeadRun>[], number[]]>([
    ['a green run of CI', [{ conclusion: 'success' }], []],
    ['a failed run of another workflow', [{ name: 'Security' }], []],
    ['no run at all', [], []],
    ['a failed run under a newer green run of CI', [{}, { id: CI_RUN + 1, conclusion: 'success' }], []],
    ['two failed runs of CI', [{}, { id: CI_RUN + 1 }], [CI_RUN + 1]],
    ['a failed run of CI under a newer run of another workflow', [{ id: CI_RUN + 1, name: 'Security', conclusion: 'success' }, {}], [CI_RUN]],
  ])('beside a green smoke only the newest run of CI is rerun, and only when it failed: %s', (_name, runs, reruns) => {
    const gitHub = afterTheGreenSmoke(...runs)
    expect(gitHub.tick()).toEqual([])
    expect(gitHub.reruns).toEqual(reruns)
  })

  it('a green smoke that names no moment reruns nothing', () => {
    const gitHub = afterTheGreenSmoke({})
    gitHub.statuses[0]!.created_at = ''
    expect(gitHub.tick()).toEqual([])
    expect(gitHub.reruns).toEqual([])
  })

  it('a refused rerun, runs that cannot be read and runs that are no list each raise an alarm naming why', () => {
    const refused = afterTheGreenSmoke({})
    refused.rerunRefusal = 'GitHub answered 403'
    expect(refused.tick()).toEqual([{ pr: VERSION_PR, head: VERSION_HEAD, kind: 'ci_not_rerun', cause: `${VERSION_HEAD}:ci_not_rerun`, detail: `CI on ${VERSION_HEAD}, the head of version pull request #${VERSION_PR}, was not made to read the green consumer smoke again: GitHub answered 403` }])

    const unread = afterTheGreenSmoke({})
    unread.runsAnswer = 502
    expect(unread.tick()).toMatchObject([{ kind: 'ci_not_rerun', detail: expect.stringContaining('GitHub answered 502') }])

    const odd = afterTheGreenSmoke()
    odd.runs = null
    expect(odd.tick()).toMatchObject([{ kind: 'ci_not_rerun', detail: expect.stringContaining('the runs came back as no list') }])
  })

  it('the duty on this machine posts the rerun of the failed jobs through gh for a green head CI read too early', () => {
    const gitHub = afterTheGreenSmoke({})
    const gh = new InMemoryGh(() => 'HTTP/2.0 201 Created\n\n{}')

    const alarms = new VersionHeadWatch(versionSmokeOnTheMachine('/repo', {}, gh.port()), endpoint => gitHub.answer(endpoint), Date.now).watch()

    expect(alarms).toEqual([])
    expect(gh.calls.map(({ args, options }) => ({ args, cwd: options.cwd }))).toEqual([{ args: ['api', '--include', '--method', 'POST', rerunFailedJobsEndpoint(CI_RUN)], cwd: '/repo' }])
  })

  it('the rerun is posted through gh in the checkout, and an answer other than 201 throws', () => {
    const accepted = new InMemoryGh(() => 'HTTP/2.0 201 Created\n\n{}')
    ghFailedJobsRerun('/repo', accepted.port())(CI_RUN)
    expect(accepted.calls.map(({ args, options }) => ({ args, cwd: options.cwd }))).toEqual([{ args: ['api', '--include', '--method', 'POST', rerunFailedJobsEndpoint(CI_RUN)], cwd: '/repo' }])

    const refused = new InMemoryGh(() => 'HTTP/2.0 403 Forbidden\n\n{}')
    expect(() => ghFailedJobsRerun('/repo', refused.port())(CI_RUN)).toThrow(`GitHub answered 403 to the rerun of the failed jobs of run ${CI_RUN}`)
  })
})
