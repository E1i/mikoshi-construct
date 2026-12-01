import type { GitHub } from '../../ports/github.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../core/db.js'
import { BOARD_ALARM, REVIEW_RECORDED } from '../../core/events.js'
import { MACHINE_DIR_VARIABLE, MACHINE_SMOKE_FILE } from '../../core/machine-sessions.js'
import { MergeNode } from '../../nodes/merge/merge-worker.js'
import { smokeSettingOf, VERSION_SMOKE_DUTY, VersionSmoke, versionSmokeAlarms, versionSmokeOnTheMachine } from '../../nodes/merge/version-smoke.js'
import { InMemoryGh } from '../../ports/gh.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { sha } from '../bus/github-fake.js'
import { eventsOf, mergeBench } from '../bus/merge-bench.js'

const VERSION_PR = 2114
const CARD = 2585
const CARD_PR = 2200
const FIRST_HEAD = sha('f')
const REBUILT_HEAD = sha('e')
const FROM_THE_FILE = { scratchRepo: 'scratch/consumer', remote: 'https://example.com/scratch/consumer.git', browserLab: '/opt/browser-lab/cli.js' }
const SMOKE_VARIABLES = { CONSTRUCT_SMOKE_SCRATCH_REPO: 'env/scratch', CONSTRUCT_SMOKE_REMOTE: 'https://example.com/env.git', CONSTRUCT_SMOKE_BROWSER_LAB: '/env/browser-lab.js', CONSTRUCT_SMOKE_URL: 'https://example.com/env' }

function machineDirWith(setting: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'smoke-machine-'))
  if (setting !== undefined)
    writeFileSync(path.join(dir, MACHINE_SMOKE_FILE), typeof setting === 'string' ? setting : JSON.stringify(setting))
  return dir
}

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function aReviewedBench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: CARD, pr: CARD_PR, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return made
}

async function aNodePassOnTheVersionHead(made: MergeBench, duty: VersionSmoke, head: string, read: string[], statuses: unknown = []): Promise<void> {
  made.gitHub.open({ number: VERSION_PR, head, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
  const client: GitHub = (endpoint) => {
    if (!endpoint.includes(`/commits/${head}/statuses`))
      return made.gitHub.client(endpoint)
    read.push(head)
    return { status: 200, headers: { 'x-ratelimit-remaining': '4000' }, body: statuses }
  }
  const node = new MergeNode({ silentMs: SILENT_MS, db: made.db, gitHub: client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, versionSmoke: duty })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

describe('the merge node reads the smoke setting from the machine file', () => {
  it('the smoke setting is read from smoke.json in the machine directory', () => {
    const dir = machineDirWith({ ...FROM_THE_FILE, url: 'https://example.org' })

    expect(smokeSettingOf(dir)).toEqual({ kind: 'set', setting: { ...FROM_THE_FILE, url: 'https://example.org' } })
    expect(smokeSettingOf(machineDirWith(FROM_THE_FILE))).toEqual({ kind: 'set', setting: { ...FROM_THE_FILE, url: null } })
    expect(smokeSettingOf(machineDirWith({ ...FROM_THE_FILE, remote: ' ', browserLab: 7 }))).toEqual({ kind: 'unset', file: expect.stringMatching(/smoke\.json$/), absent: false, missing: ['remote', 'browserLab'] })
    expect(smokeSettingOf(machineDirWith('not json'))).toMatchObject({ kind: 'unset', absent: true, missing: ['scratchRepo', 'remote', 'browserLab'] })

    const gh = new InMemoryGh(() => '{}')
    const empty = machineDirWith(undefined)
    const outcome = versionSmokeOnTheMachine(empty, { [MACHINE_DIR_VARIABLE]: empty, ...SMOKE_VARIABLES }, gh.port()).onHead(FIRST_HEAD, () => [])
    expect(outcome).toEqual({ kind: 'unset', head: FIRST_HEAD, file: path.join(empty, MACHINE_SMOKE_FILE), absent: true, missing: ['scratchRepo', 'remote', 'browserLab'] })
    expect(gh.calls).toEqual([])
  })

  it('a missing smoke.json raises one alarm across two version heads', async () => {
    const made = aReviewedBench()
    const dir = machineDirWith(undefined)
    const started: string[] = []
    const duty = new VersionSmoke({ setting: () => smokeSettingOf(dir), post: () => {}, start: head => started.push(head), now: Date.now })

    const read: string[] = []
    await aNodePassOnTheVersionHead(made, duty, FIRST_HEAD, read)
    await aNodePassOnTheVersionHead(made, duty, REBUILT_HEAD, read)

    expect(new Set(read)).toEqual(new Set([FIRST_HEAD, REBUILT_HEAD]))
    const file = path.join(dir, MACHINE_SMOKE_FILE)
    const alarms = eventsOf(made.db, BOARD_ALARM)
    expect(alarms).toEqual([expect.objectContaining({ reason: VERSION_SMOKE_DUTY, detail: expect.stringContaining(file) })])
    expect(JSON.stringify(alarms)).not.toContain('CONSTRUCT_SMOKE_')
    expect(started).toEqual([])
  })

  it('a smoke.json holding a JSON array reads as absent', () => {
    expect(smokeSettingOf(machineDirWith([FROM_THE_FILE]))).toMatchObject({ kind: 'unset', absent: true, missing: ['scratchRepo', 'remote', 'browserLab'] })
  })

  it('a smoke.json that exists and lacks a field alarms naming the file and the field, not a missing file', () => {
    const dir = machineDirWith({ ...FROM_THE_FILE, remote: '' })
    const file = path.join(dir, MACHINE_SMOKE_FILE)
    const duty = new VersionSmoke({ setting: () => smokeSettingOf(dir), post: () => {}, start: () => {}, now: Date.now })

    expect(duty.onHead(FIRST_HEAD, () => [])).toEqual({ kind: 'unset', head: FIRST_HEAD, file, absent: false, missing: ['remote'] })
    const [alarm] = versionSmokeAlarms(duty, [{ pr: VERSION_PR, head: FIRST_HEAD }], () => [])
    expect(alarm!.detail).toContain(`${file} lacks remote`)
    expect(alarm!.detail).not.toContain('missing or is not a JSON object')
  })

  it('a missing smoke.json, then one lacking a field, then another machine directory raise one alarm per cause', async () => {
    const made = aReviewedBench()
    const first = machineDirWith(undefined)
    const second = machineDirWith(undefined)
    let dir = first
    const duty = new VersionSmoke({ setting: () => smokeSettingOf(dir), post: () => {}, start: () => {}, now: Date.now })

    await aNodePassOnTheVersionHead(made, duty, FIRST_HEAD, [])
    writeFileSync(path.join(first, MACHINE_SMOKE_FILE), JSON.stringify({ ...FROM_THE_FILE, browserLab: '' }))
    await aNodePassOnTheVersionHead(made, duty, REBUILT_HEAD, [])
    dir = second
    await aNodePassOnTheVersionHead(made, duty, sha('d'), [])

    const details = eventsOf(made.db, BOARD_ALARM).map(alarm => (alarm as { detail: string }).detail)
    expect(details).toHaveLength(3)
    expect(details[0]).toContain(`${path.join(first, MACHINE_SMOKE_FILE)} is missing`)
    expect(details[1]).toContain(`${path.join(first, MACHINE_SMOKE_FILE)} lacks browserLab`)
    expect(details[2]).toContain(`${path.join(second, MACHINE_SMOKE_FILE)} is missing`)
  })

  it('statuses that cannot be read raise one alarm per version head', async () => {
    const made = aReviewedBench()
    const duty = new VersionSmoke({ setting: () => smokeSettingOf(machineDirWith(FROM_THE_FILE)), post: () => {}, start: () => {}, now: Date.now })

    await aNodePassOnTheVersionHead(made, duty, FIRST_HEAD, [], { message: 'Not Found' })
    await aNodePassOnTheVersionHead(made, duty, REBUILT_HEAD, [], { message: 'Not Found' })

    const alarms = eventsOf(made.db, BOARD_ALARM)
    expect(alarms).toHaveLength(2)
    expect(JSON.stringify(alarms[0])).toContain(FIRST_HEAD)
    expect(JSON.stringify(alarms[1])).toContain(REBUILT_HEAD)
    const failingStart = (): void => {
      throw new Error('ENOENT')
    }
    const causes = versionSmokeAlarms(new VersionSmoke({ setting: () => smokeSettingOf(machineDirWith(FROM_THE_FILE)), post: () => {}, start: failingStart, now: Date.now }), [{ pr: VERSION_PR, head: FIRST_HEAD }, { pr: VERSION_PR, head: REBUILT_HEAD }], () => []).map(alarm => alarm.cause)
    expect(new Set(causes).size).toBe(2)
  })
})
