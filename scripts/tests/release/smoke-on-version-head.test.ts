import type { SettingReading, VersionSmokeSetting } from '../../nodes/merge/version-smoke.js'
import type { GitHub } from '../../ports/github.js'
import type { SmokeState } from '../../release/version-pr-guard.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../core/db.js'
import { BOARD_ALARM, CARD_ADMITTED, WITNESS_RECORDED } from '../../core/events.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { CONSUMER_SMOKE_CONTEXT, CONSUMER_SMOKE_SCRIPT, ghSmokeStatusPost, REPOSITORY_OF_THE_CHECKOUT, RUNNING_DESCRIPTION, SMOKE_SETTING_ENV, SMOKE_URL_ENV, smokeArgs, smokeSettingOf, statusesPath, VERSION_SMOKE_DUTY, VersionSmoke, versionSmokeAlarms } from '../../nodes/merge/version-smoke.js'
import { InMemoryGh } from '../../ports/gh.js'
import { guardVersionPr, SMOKE_STATUS_CONTEXT } from '../../release/version-pr-guard.js'
import { busContract, candidateRules, cardTransitions, requiredCheckAt } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { MAIN_1, sha } from '../bus/github-fake.js'
import { eventsOf, liveBench, RUN } from '../bus/merge-bench.js'

const VERSION_HEAD = sha('f')
const VERSION_PR = 2114
const CARD = 2567
const CARD_PR = 2200
const CARD_HEAD = sha('b')
const WITNESS = 'scripts/tests/bus/witness-of-2567.test.ts'
const SETTING: VersionSmokeSetting = { scratchRepo: 'scratch/consumer', remote: 'git@example.com:scratch/consumer.git', browserLab: '/opt/browser-lab/cli.js', url: null }

interface Posted {
  head: string
  state: string
  description: string
}

class Factory {
  statuses = new Map<string, { context: string, state: string }[]>()
  posted: Posted[] = []
  started: { head: string, setting: VersionSmokeSetting }[] = []
  reading: SettingReading = { kind: 'set', setting: SETTING }
  startFails = false

  readonly duty = new VersionSmoke({
    setting: () => this.reading,
    post: (head, state, description) => {
      this.posted.push({ head, state, description })
      this.statuses.set(head, [{ context: CONSUMER_SMOKE_CONTEXT, state }, ...(this.statuses.get(head) ?? [])])
    },
    start: (head, setting) => {
      if (this.startFails)
        throw new Error('spawn node ENOENT')
      this.started.push({ head, setting })
    },
  })

  statusesOf(head: string): unknown {
    return this.statuses.get(head) ?? []
  }
}

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function cardLine(): string {
  return `#${CARD} version-smoke-fixture [implement/netwatch/S/cheap/auto] · depends — · blocks —`
}

function admitted(made: MergeBench): void {
  const witnesses = [{ id: 'W1', run: `pnpm exec vitest run ${WITNESS}`, test: null, head: 'pass', base: 'fail', proves: 'the fixture' }]
  const text = `card: ${cardLine()}\nbranch: feat/card-${CARD}\ntouches: ${WITNESS}\ncontinue: stop\nwho: shift\n\nwitnesses: ${JSON.stringify(witnesses)}\n`
  const ts = made.clock.now().toISOString()
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: `lane-${CARD}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, bodySha: `body-${CARD}`, text }, legacy: false })
  appendEvent(made.db, { ts, type: WITNESS_RECORDED, actor: 'worker:witness:witness-1', cardId: CARD, pr: CARD_PR, head: CARD_HEAD, dedupeKey: `${WITNESS_RECORDED}:${CARD}`, payload: { head: CARD_HEAD, base: MAIN_1, cardBody: `body-${CARD}`, verdict: 'green', detail: 'green' }, legacy: false })
  made.gitHub.open({ number: CARD_PR, head: CARD_HEAD, review: 'success', files: [WITNESS], body: cardLine() })
  made.tick()
}

function executorWith(made: MergeBench, factory: Factory | null): MergeExecutor {
  const client: GitHub = (endpoint) => {
    if (endpoint === statusesPath(REPOSITORY_OF_THE_CHECKOUT, VERSION_HEAD))
      return { status: 200, headers: { 'x-ratelimit-remaining': '4000' }, body: factory?.statusesOf(VERSION_HEAD) ?? [] }
    return made.gitHub.client(endpoint)
  }
  return new MergeExecutor({ bus: busContract(), cards: cardTransitions(), rules: candidateRules(), silentMs: SILENT_MS, db: made.db, gitHub: client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, run: RUN, overlaps: () => false, requiredCheck: () => requiredCheckAt(), ...(factory === null ? {} : { versionSmoke: factory.duty }) })
}

function mergedWithAVersionPrOpen(factory: Factory | null): MergeBench {
  const made = liveBench()
  benches.push(made)
  admitted(made)
  const lease = made.lease()!
  made.gitHub.open({ number: VERSION_PR, head: VERSION_HEAD, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
  expect(executorWith(made, factory).merge(lease)).toMatchObject({ kind: 'merged' })
  return made
}

describe('the merge node starts the consumer smoke on the head of the version pull request', () => {
  it('a new head on changeset-release/main starts one consumer smoke on that sha', () => {
    const factory = new Factory()

    mergedWithAVersionPrOpen(factory)

    expect(factory.started).toEqual([{ head: VERSION_HEAD, setting: SETTING }])
    expect(factory.posted).toEqual([{ head: VERSION_HEAD, state: 'pending', description: RUNNING_DESCRIPTION }])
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

  it('a merge with no version smoke duty wired reads no statuses of the version head', () => {
    const made = mergedWithAVersionPrOpen(null)

    expect(made.gitHub.calls.some(call => call.includes('/statuses'))).toBe(false)
  })

  it('a version head the factory cannot smoke starts nothing and raises one board alarm naming why', () => {
    const unset = new Factory()
    unset.reading = smokeSettingOf({})
    const made = mergedWithAVersionPrOpen(unset)

    expect(unset.started).toEqual([])
    expect(unset.posted).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: VERSION_SMOKE_DUTY, detail: expect.stringContaining(SMOKE_SETTING_ENV.scratchRepo) })])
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

  it('reads its setting from the environment and names every variable that is unset', () => {
    expect(smokeSettingOf({})).toEqual({ kind: 'unset', missing: Object.values(SMOKE_SETTING_ENV) })
    expect(smokeSettingOf({ [SMOKE_SETTING_ENV.scratchRepo]: 'a/b', [SMOKE_SETTING_ENV.remote]: ' ', [SMOKE_SETTING_ENV.browserLab]: '/x' })).toEqual({ kind: 'unset', missing: [SMOKE_SETTING_ENV.remote] })
    const env = { [SMOKE_SETTING_ENV.scratchRepo]: SETTING.scratchRepo, [SMOKE_SETTING_ENV.remote]: SETTING.remote, [SMOKE_SETTING_ENV.browserLab]: SETTING.browserLab }
    expect(smokeSettingOf(env)).toEqual({ kind: 'set', setting: SETTING })
    expect(smokeSettingOf({ ...env, [SMOKE_URL_ENV]: 'https://example.org' })).toEqual({ kind: 'set', setting: { ...SETTING, url: 'https://example.org' } })
  })

  it('starts the smoke on the head it saw and posts its verdict to the repository of the checkout', () => {
    expect(smokeArgs(VERSION_HEAD, SETTING)).toEqual([CONSUMER_SMOKE_SCRIPT, '--head', VERSION_HEAD, '--repo', REPOSITORY_OF_THE_CHECKOUT, '--scratch-repo', SETTING.scratchRepo, '--remote', SETTING.remote, '--browser-lab', SETTING.browserLab])
    expect(smokeArgs(VERSION_HEAD, { ...SETTING, url: 'https://example.org' }).slice(-2)).toEqual(['--url', 'https://example.org'])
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
