import type * as ChildProcesses from 'node:child_process'
import type { SettingReading, VersionSmokeSetting } from '../../nodes/merge/version-smoke.js'
import type { GitHub } from '../../ports/github.js'
import type { SmokeState } from '../../release/version-pr-guard.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendEvent } from '../../core/db.js'
import { BOARD_ALARM, REVIEW_RECORDED, TASK_LEASED } from '../../core/events.js'
import { MACHINE_DIR_VARIABLE, MACHINE_SMOKE_FILE } from '../../core/machine-sessions.js'
import { liveMergeRun, MergeNode } from '../../nodes/merge/merge-worker.js'
import { CONSUMER_SMOKE_CONTEXT, CONSUMER_SMOKE_SCRIPT, ghSmokeStatusPost, REPOSITORY_OF_THE_CHECKOUT, REQUIRED_SMOKE_FIELDS, RUNNING_DESCRIPTION, smokeArgs, smokeCommand, smokeSettingOf, STALE_PENDING_MS, statusesPath, VERSION_SMOKE_DUTY, VersionSmoke, versionSmokeAlarms, versionSmokeOnTheMachine } from '../../nodes/merge/version-smoke.js'
import { InMemoryGh } from '../../ports/gh.js'
import { guardVersionPr, SMOKE_STATUS_CONTEXT } from '../../release/version-pr-guard.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { sha } from '../bus/github-fake.js'
import { eventsOf, mergeBench } from '../bus/merge-bench.js'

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
const CARD = 2567
const CARD_PR = 2200
const OTHER_PR = 2201
const OTHER_HEAD = sha('b')
const SETTING: VersionSmokeSetting = { scratchRepo: 'scratch/consumer', remote: 'git@example.com:scratch/consumer.git', browserLab: '/opt/browser-lab/cli.js', url: null }

function machineDirWith(setting: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'version-smoke-machine-'))
  if (setting !== null)
    writeFileSync(path.join(dir, MACHINE_SMOKE_FILE), typeof setting === 'string' ? setting : JSON.stringify(setting))
  return dir
}

interface Posted {
  head: string
  state: string
  description: string
}

class Factory {
  statuses = new Map<string, { context: string, state: string, updated_at?: string }[]>()
  posted: Posted[] = []
  started: { head: string, setting: VersionSmokeSetting }[] = []
  reading: SettingReading = { kind: 'set', setting: SETTING }
  startFails = false
  nowMs = Date.parse('2026-12-01T00:00:00.000Z')

  readonly duty = new VersionSmoke({
    setting: () => this.reading,
    post: (head, state, description) => {
      this.posted.push({ head, state, description })
      this.statuses.set(head, [{ context: CONSUMER_SMOKE_CONTEXT, state, updated_at: new Date(this.nowMs).toISOString() }, ...(this.statuses.get(head) ?? [])])
    },
    start: (head, setting) => {
      if (this.startFails)
        throw new Error('spawn node ENOENT')
      this.started.push({ head, setting })
    },
    now: () => this.nowMs,
  })

  statusesOf(head: string): unknown {
    return this.statuses.get(head) ?? []
  }
}

const benches: MergeBench[] = []

afterEach(() => {
  spawns.recording = false
  spawns.seen.splice(0)
  for (const bench of benches.splice(0))
    bench.close()
})

function nodeOver(made: MergeBench, factory: Factory | null): MergeNode {
  const client: GitHub = (endpoint) => {
    if (endpoint === statusesPath(REPOSITORY_OF_THE_CHECKOUT, VERSION_HEAD))
      return { status: 200, headers: { 'x-ratelimit-remaining': '4000' }, body: factory?.statusesOf(VERSION_HEAD) ?? [] }
    return made.gitHub.client(endpoint)
  }
  return new MergeNode({ silentMs: SILENT_MS, db: made.db, gitHub: client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, ...(factory === null ? {} : { versionSmoke: factory.duty }) })
}

async function aNodePassWithAVersionPrOpen(factory: Factory | null, beside: { number: number, head: string, ref: string }[] = []): Promise<MergeBench> {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: CARD, pr: CARD_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  made.gitHub.open({ number: VERSION_PR, head: VERSION_HEAD, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
  for (const pull of beside)
    made.gitHub.open({ ...pull, required: 'pending' })
  const controller = new AbortController()
  await nodeOver(made, factory).run({ pause: async () => controller.abort(), signal: controller.signal })
  return made
}

describe('the merge node starts the consumer smoke on the head of the version pull request', () => {
  it('a new head on changeset-release/main starts one consumer smoke on that sha', async () => {
    const factory = new Factory()

    const made = await aNodePassWithAVersionPrOpen(factory)

    expect(factory.started).toEqual([{ head: VERSION_HEAD, setting: SETTING }])
    expect(factory.posted).toEqual([{ head: VERSION_HEAD, state: 'pending', description: RUNNING_DESCRIPTION }])
    expect(eventsOf(made.db, TASK_LEASED)).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
  })

  it('a pull request that is not the version pull request is neither read nor smoked', async () => {
    const factory = new Factory()

    const made = await aNodePassWithAVersionPrOpen(factory, [{ number: OTHER_PR, head: OTHER_HEAD, ref: 'feat/changeset-release-main-lookalike' }])

    expect(factory.started.map(start => start.head)).toEqual([VERSION_HEAD])
    expect(factory.posted.map(post => post.head)).toEqual([VERSION_HEAD])
    expect(made.gitHub.calls.some(call => call.includes(`/commits/${OTHER_HEAD}/statuses`))).toBe(false)
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([])
  })

  it('the live merge run wires the duty that starts the smoke on this machine', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'version-smoke-live-'))
    expect(liveMergeRun(root, path.join(root, 'bus.db')).versionSmoke).toBeInstanceOf(VersionSmoke)
  })

  it('a started smoke raises no alarm, and only a head that was not started does', () => {
    const factory = new Factory()
    expect(versionSmokeAlarms(factory.duty, [{ pr: VERSION_PR, head: VERSION_HEAD }], head => factory.statusesOf(head))).toEqual([])
    expect(factory.started).toHaveLength(1)
  })

  it('a pending smoke older than the longest run is started again, and a fresh pending is not', () => {
    const factory = new Factory()
    factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))
    factory.nowMs += STALE_PENDING_MS - 1
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'carried', head: VERSION_HEAD, state: 'pending' })
    factory.nowMs += 2
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'started', head: VERSION_HEAD })
    expect(factory.started.map(start => start.head)).toEqual([VERSION_HEAD, VERSION_HEAD])
  })

  it('a head that already carries construct/consumer-smoke is not smoked again', () => {
    const factory = new Factory()
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'started', head: VERSION_HEAD })
    expect(factory.duty.onHead(VERSION_HEAD, () => factory.statusesOf(VERSION_HEAD))).toEqual({ kind: 'carried', head: VERSION_HEAD, state: 'pending' })

    for (const state of ['pending', 'success', 'failure', 'error']) {
      const carried = new Factory()
      carried.statuses.set(VERSION_HEAD, [{ context: 'review', state: 'success' }, { context: CONSUMER_SMOKE_CONTEXT, state }])
      expect(carried.duty.onHead(VERSION_HEAD, () => carried.statusesOf(VERSION_HEAD)), state).toEqual({ kind: 'carried', head: VERSION_HEAD, state })
      expect(carried.started, state).toEqual([])
      expect(carried.posted, state).toEqual([])
    }

    const newHead = sha('e')
    expect(factory.duty.onHead(newHead, () => factory.statusesOf(newHead))).toEqual({ kind: 'started', head: newHead })
    expect(factory.started.map(start => start.head)).toEqual([VERSION_HEAD, newHead])
  })

  it('a node with no version smoke duty reads no statuses of the version head', async () => {
    const made = await aNodePassWithAVersionPrOpen(null)

    expect(made.gitHub.calls.some(call => call.includes('/statuses'))).toBe(false)
  })

  it('a version head the factory cannot smoke starts nothing and raises one board alarm naming why', async () => {
    const unset = new Factory()
    const dir = machineDirWith(null)
    unset.reading = smokeSettingOf(dir)
    const made = await aNodePassWithAVersionPrOpen(unset)

    expect(unset.started).toEqual([])
    expect(unset.posted).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: VERSION_SMOKE_DUTY, detail: expect.stringContaining(path.join(dir, MACHINE_SMOKE_FILE)) })])
  })

  it('a start that fails posts error on the head, so the head never stays pending with nothing running', () => {
    const factory = new Factory()
    factory.startFails = true

    const alarms = versionSmokeAlarms(factory.duty, [{ pr: VERSION_PR, head: VERSION_HEAD }], head => factory.statusesOf(head))

    expect(factory.posted.map(post => post.state)).toEqual(['pending', 'error'])
    expect(factory.posted[1]!.description).toContain('spawn node ENOENT')
    expect(alarms).toEqual([expect.objectContaining({ pr: VERSION_PR, head: VERSION_HEAD, kind: 'not_started' })])
  })

  it('statuses that cannot be read start nothing, because an unread head may already be smoking', () => {
    const factory = new Factory()

    const thrown = factory.duty.onHead(VERSION_HEAD, () => {
      throw new Error('gh api: connection refused')
    })
    const odd = factory.duty.onHead(VERSION_HEAD, () => ({ message: 'Not Found' }))

    expect(thrown).toMatchObject({ kind: 'unread', why: 'gh api: connection refused' })
    expect(odd).toMatchObject({ kind: 'unread' })
    expect(factory.started).toEqual([])
    expect(factory.posted).toEqual([])
  })
})

async function aNodePassOnTheHead(made: MergeBench, duty: VersionSmoke, head: string, statuses: unknown = []): Promise<void> {
  made.gitHub.open({ number: VERSION_PR, head, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
  const client: GitHub = (endpoint) => {
    if (!endpoint.includes(`/commits/${head}/statuses`))
      return made.gitHub.client(endpoint)
    return { status: 200, headers: { 'x-ratelimit-remaining': '4000' }, body: statuses }
  }
  const node = new MergeNode({ silentMs: SILENT_MS, db: made.db, gitHub: client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, versionSmoke: duty })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function aReviewedBench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: CARD, pr: CARD_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return made
}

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

describe('the merge node raises one smoke alarm per cause of an unset setting and one per unread head', () => {
  const detailsOf = (made: MergeBench): string[] => eventsOf(made.db, BOARD_ALARM).map(alarm => (alarm as { detail: string }).detail)

  it('a missing smoke.json raises one alarm across two version heads, and names no smoke variable', async () => {
    const made = aReviewedBench()
    const dir = machineDirWith(null)
    const duty = dutyOver(() => dir)

    await aNodePassOnTheHead(made, duty, VERSION_HEAD)
    await aNodePassOnTheHead(made, duty, REBUILT_HEAD)

    const alarms = eventsOf(made.db, BOARD_ALARM)
    expect(alarms).toEqual([expect.objectContaining({ reason: VERSION_SMOKE_DUTY, detail: expect.stringContaining(path.join(dir, MACHINE_SMOKE_FILE)) })])
    expect(JSON.stringify(alarms)).not.toContain('CONSTRUCT_SMOKE_')
  })

  it('a missing smoke.json, then one lacking a field, then another machine directory raise one alarm per cause', async () => {
    const made = aReviewedBench()
    const first = machineDirWith(null)
    const second = machineDirWith(null)
    let dir = first
    const duty = dutyOver(() => dir)

    await aNodePassOnTheHead(made, duty, VERSION_HEAD)
    writeFileSync(path.join(first, MACHINE_SMOKE_FILE), JSON.stringify({ ...FROM_THE_FILE, browserLab: '' }))
    await aNodePassOnTheHead(made, duty, REBUILT_HEAD)
    dir = second
    await aNodePassOnTheHead(made, duty, sha('d'))

    const details = detailsOf(made)
    expect(details).toHaveLength(3)
    expect(details[0]).toContain(`${path.join(first, MACHINE_SMOKE_FILE)} is missing`)
    expect(details[1]).toContain(`${path.join(first, MACHINE_SMOKE_FILE)} lacks browserLab`)
    expect(details[2]).toContain(`${path.join(second, MACHINE_SMOKE_FILE)} is missing`)
  })

  it('statuses that cannot be read raise one alarm per version head', async () => {
    const made = aReviewedBench()
    const set = machineDirWith(FROM_THE_FILE)
    const duty = dutyOver(() => set)

    await aNodePassOnTheHead(made, duty, VERSION_HEAD, { message: 'Not Found' })
    await aNodePassOnTheHead(made, duty, REBUILT_HEAD, { message: 'Not Found' })

    const details = detailsOf(made)
    expect(details).toHaveLength(2)
    expect(details[0]).toContain(VERSION_HEAD)
    expect(details[1]).toContain(REBUILT_HEAD)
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
    expect(smokeArgs(VERSION_HEAD, SETTING)).toEqual([CONSUMER_SMOKE_SCRIPT, '--head', VERSION_HEAD, '--repo', REPOSITORY_OF_THE_CHECKOUT, '--scratch-repo', SETTING.scratchRepo, '--remote', SETTING.remote, '--browser-lab', SETTING.browserLab])
    expect(smokeArgs(VERSION_HEAD, { ...SETTING, url: 'https://example.org' }).slice(-2)).toEqual(['--url', 'https://example.org'])
  })

  it('the command line the duty spawns loads the smoke script, so a started smoke is a running one', () => {
    const command = smokeCommand(VERSION_HEAD, SETTING)
    const loadOnly = command.args.slice(0, command.args.indexOf('--head'))

    const ran = spawnSync(command.file, loadOnly, { encoding: 'utf8', timeout: 120_000 })

    expect(loadOnly.at(-1)).toBe(CONSUMER_SMOKE_SCRIPT)
    expect(command.args.slice(loadOnly.length)).toEqual(smokeArgs(VERSION_HEAD, SETTING).slice(1))
    expect(ran.stderr).not.toContain('ERR_MODULE_NOT_FOUND')
    expect(ran.stderr).toContain('usage: consumer-smoke --head')
  }, 150_000)

  it('the duty on this machine spawns the smoke command, detached in the checkout, for the head it starts', () => {
    spawns.recording = true
    const cwd = mkdtempSync(path.join(tmpdir(), 'version-smoke-spawn-'))
    const env = { [MACHINE_DIR_VARIABLE]: machineDirWith({ scratchRepo: SETTING.scratchRepo, remote: SETTING.remote, browserLab: SETTING.browserLab }) }
    const gh = new InMemoryGh(() => '{}')
    const head = sha('d')

    const outcome = versionSmokeOnTheMachine(cwd, env, gh.port()).onHead(head, () => [])

    expect(outcome).toEqual({ kind: 'started', head })
    const command = smokeCommand(head, SETTING)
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
