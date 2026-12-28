import type { Prompter } from '../../../src/ui/prompts.js'
import type { GhResponse } from '../../ports/github.js'
import type { Lease } from '../bus/bus-fake.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readAttachRecord, runAttach } from '../../../src/commands/attach/index.js'
import { createUi, silentWriter } from '../../../src/ui/console.js'
import { resolveTheme } from '../../../src/ui/theme.js'
import { useIsolatedHome } from '../../../tests/isolated-home.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { freshDenial } from '../../nodes/review/record-verdict.js'
import { Meter } from '../../ports/meter.js'
import { NetWatch, NETWATCH_SCRIPT } from '../../ports/netwatch.js'
import { ciOf, requiredCheckOf } from '../../ports/snapshot.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { watchedOn } from '../bus/bound-netwatch.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, netWatchBusOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { Clock, FakeGitHub, sha } from '../bus/github-fake.js'
import { liveBench, projectionsOnTheFake } from '../bus/merge-bench.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection, pullRequests), recordProcessBeat: recordProcessHeartbeatOn }
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../..')
const NETWATCH_ROOT = 'scripts/supervisor/netwatch-root.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'

function requiredCheckAt(root?: string): string {
  return requiredCheckOf(readAttachRecord, root)
}

function sourceOf(file: string): string {
  return readFileSync(path.join(REPOSITORY_ROOT, file), 'utf8')
}

const ui = createUi(resolveTheme({ plain: true }), silentWriter)
useIsolatedHome()

afterEach(() => {
  vi.restoreAllMocks()
})

const WORKFLOW = [
  'jobs:',
  '  build:',
  '    name: Build and test',
  '    steps:',
  '      - run: pnpm test',
  '',
].join('\n')

function repository(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-attach-required-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  mkdirSync(path.join(dir, '.github/workflows'), { recursive: true })
  writeFileSync(path.join(dir, '.github/workflows/ci.yml'), WORKFLOW)
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'host', private: true, scripts: { test: 'vitest run' } }))
  return dir
}

function choosingFirst(): Prompter {
  return {
    preset: () => Promise.resolve(undefined),
    aiTarget: () => Promise.resolve(undefined),
    projectName: () => Promise.resolve(undefined),
    review: () => Promise.resolve(undefined),
    lanes: () => Promise.resolve(3),
    mutations: () => Promise.resolve('off'),
    harnessCommand: candidates => Promise.resolve(candidates[0]),
    confirm: () => Promise.resolve(true),
  }
}

function meterOf(runs: { name: string, status: string, conclusion: string | null }[]): Meter {
  const respond = (): GhResponse => ({ status: 200, headers: {}, body: { check_runs: runs } })
  return new Meter(respond, () => 0)
}

describe('attach records the job of the gate candidate and the bus reads it as the required check', () => {
  it('writes the job name into attach.json', async () => {
    const dir = repository()

    expect((await runAttach(ui, { dir, yes: false }, choosingFirst())).status).toBe('done')

    expect(readAttachRecord(dir)?.harness).toEqual({ command: 'pnpm test', job: 'Build and test' })
    expect(requiredCheckAt(dir)).toBe('Build and test')
  })

  it('reads green under attach.json when the check run of that job is success', async () => {
    const dir = repository()
    await runAttach(ui, { dir, yes: false }, choosingFirst())
    const meter = meterOf([{ name: 'Build and test', status: 'completed', conclusion: 'success' }])

    expect(ciOf(meter, 'a'.repeat(40), requiredCheckAt(dir))).toBe('green')
    expect(ciOf(meter, 'a'.repeat(40))).toBe('pending')
  })

  it('keeps the check named required when attach recorded no job', async () => {
    const dir = repository()
    writeFileSync(path.join(dir, '.github/workflows/ci.yml'), 'name: ci\n')
    expect((await runAttach(ui, { dir, yes: false }, choosingFirst())).status).toBe('done')

    expect(readAttachRecord(dir)?.harness).not.toHaveProperty('job')
    expect(requiredCheckAt(dir)).toBe('required')
  })

  it('netwatch observes ci from the recorded job, not from the check named required', async () => {
    const attached = repository()
    await runAttach(ui, { dir: attached, yes: false }, choosingFirst())
    const plain = repository()
    const observedCi = (root: string): unknown => {
      const dir = mkdtempSync(path.join(tmpdir(), 'bus-attach-required-'))
      const db = openBus(path.join(dir, 'bus.db'))
      const gitHub = new FakeGitHub()
      gitHub.open({ number: 900, review: 'success' })
      new NetWatch(NETWATCH_BUS, ...watchedOn(NETWATCH_BUS, db), gitHub.client, new Clock().now, NETWATCH_SCRIPT, () => requiredCheckAt(root)).poll()
      const row = db.prepare('SELECT payload FROM events WHERE type = ?').get('pr.observed')
      db.close()
      return (JSON.parse(String(row?.payload)) as { ci: unknown }).ci
    }

    expect(observedCi(plain)).toBe('green')
    expect(observedCi(attached)).toBe('pending')
  })
})

async function attachedRepository(): Promise<string> {
  const dir = repository()
  await runAttach(ui, { dir, yes: false }, choosingFirst())
  return dir
}

function watching(dir: string): void {
  vi.spyOn(process, 'cwd').mockReturnValue(dir)
}

describe('the bus reads the recorded job from the root of the repository it watches', () => {
  it('requiredCheckOf without a root reads attach.json of the working directory repository', async () => {
    const dir = await attachedRepository()
    watching(dir)

    expect(requiredCheckAt()).toBe('Build and test')
  })

  it('requiredCheckOf without a root finds the repository root from a subdirectory', async () => {
    const dir = await attachedRepository()
    mkdirSync(path.join(dir, 'packages/app'), { recursive: true })
    watching(path.join(dir, 'packages/app'))

    expect(requiredCheckAt()).toBe('Build and test')
  })

  it('requiredCheckOf without a root keeps the check named required in a repository attach.json does not name a job for', () => {
    watching(repository())

    expect(requiredCheckAt()).toBe('required')
  })

  it('the standalone bus:netwatch entry runs from a composition root and reads the recorded job of the working directory', async () => {
    const scripts = (JSON.parse(sourceOf('package.json')) as { scripts: Record<string, string> }).scripts
    expect(scripts['bus:netwatch']).toBe(`node --import tsx ${NETWATCH_ROOT}`)
    expect(sourceOf(NETWATCH_ROOT)).toContain('export function standaloneRequiredCheck(): string {\n  return requiredCheckAt()\n}')
    expect(sourceOf(NETWATCH_ROOT)).toContain('await watchTheNetwork(NETWATCH_BUS, watchedBusAt, standaloneRequiredCheck,')
    expect(sourceOf(COMPOSITION)).toContain('export function requiredCheckAt(root?: string): string {\n  return requiredCheckOf(readAttachRecord, root)\n}')

    watching(await attachedRepository())
    expect(requiredCheckAt()).toBe('Build and test')

    watching(repository())
    expect(requiredCheckAt()).toBe('required')
  })

  it('the review verdict freshness check passes on the recorded job and holds on the check named required', async () => {
    const gitHub = new FakeGitHub()
    gitHub.checkName = 'Build and test'
    gitHub.open({ number: 951, review: 'success' })
    const lease = { pr: 951, head: sha('a') } as Lease

    watching(await attachedRepository())
    expect(freshDenial(gitHub.client, lease, () => 0, requiredCheckAt())).toBeNull()

    watching(repository())
    expect(freshDenial(gitHub.client, lease, () => 0, requiredCheckAt())).toMatchObject({ kind: 'technical', reason: 'ci_not_ready' })
  })

  it('the merge executor merges on the recorded job and waits on the check named required', async () => {
    const attached = await attachedRepository()
    const plain = repository()
    const outcome = (mergingFrom: string): unknown => {
      watching(attached)
      const bench = liveBench()
      bench.gitHub.checkName = 'Build and test'
      recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: 121, text: '[owner] allow-live merge', cards: [] }, DECISION_READS)
      reduce(bench.db, 'pending', projectionsOnTheFake())
      bench.gitHub.open({ number: 960, review: 'success' })
      bench.tick()
      const lease = bench.lease()!
      watching(mergingFrom)
      const merged = bench.merge(lease)
      bench.close()
      return merged
    }

    expect(outcome(attached)).toMatchObject({ kind: 'merged' })
    expect(outcome(plain)).toMatchObject({ kind: 'denied', denial: { reason: 'ci_not_ready' } })
  })
})
