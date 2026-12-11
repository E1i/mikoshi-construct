import type * as ChildProcesses from 'node:child_process'
import type { VersionSmokeSetting } from '../../nodes/merge/version-smoke.js'
import type { SmokeState } from '../../release/version-pr-guard.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MACHINE_DIR_VARIABLE, MACHINE_SMOKE_FILE } from '../../core/machine-sessions.js'
import { checkoutRepository, CONSUMER_SMOKE_CONTEXT, CONSUMER_SMOKE_SCRIPT, ghSmokeStatusPost, PACKED_CHECKOUT_FLAG, REPOSITORY_OF_THE_CHECKOUT, REQUIRED_SMOKE_FIELDS, smokeArgs, smokeCommand, smokeSettingOf, VersionSmoke, versionSmokeAlarms, versionSmokeOnTheMachine } from '../../nodes/merge/version-smoke.js'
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

function dutyOver(dir: () => string, start: () => void = () => {}): VersionSmoke {
  return new VersionSmoke({ setting: () => smokeSettingOf(dir()), post: () => {}, start, now: Date.now })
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
    const [alarm] = versionSmokeAlarms(duty, [{ pr: VERSION_PR, head: VERSION_HEAD }], () => [])
    expect(alarm!.detail).toContain(`${file} lacks remote`)
    expect(alarm!.detail).not.toContain('missing or is not a JSON object')
  })

  it('an unset alarm keeps its cause across heads and changes it with the file and with what the file lacks', () => {
    const first = machineDirWith(null)
    const second = machineDirWith(null)
    let dir = first
    const duty = dutyOver(() => dir)
    const causeOn = (head: string): string => versionSmokeAlarms(duty, [{ pr: VERSION_PR, head }], () => [])[0]!.cause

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

    const unread = versionSmokeAlarms(dutyOver(() => set), heads, () => ({ message: 'Not Found' })).map(alarm => alarm.cause)
    const notStarted = versionSmokeAlarms(dutyOver(() => set, failingStart), heads, () => []).map(alarm => alarm.cause)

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
