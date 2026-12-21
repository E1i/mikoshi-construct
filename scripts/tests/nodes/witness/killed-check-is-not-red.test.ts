import type { TimedShell, TimedShellResult } from '../../../nodes/witness/witness-executor.js'
import type { TreeTask } from '../../../ports/witnesses.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { textSha } from '../../../../src/card/text-sha.js'
import { witnessesOf } from '../../../../src/card/witness-fields.js'
import { CARD_ADMITTED, CHILD_ENDED, OWNER_WAIT_OPENED, PR_OBSERVED, WITNESS_RECORDED } from '../../../core/events.js'
import { mergedCards, all as pullRequests } from '../../../core/pr-readings.js'
import { Rejection } from '../../../core/stored-event.js'
import { WITNESS_NODE } from '../../../nodes/node-rows.js'
import { witnessCandidates } from '../../../nodes/witness/witness-candidates.js'
import { realTimedShell, WitnessExecutor } from '../../../nodes/witness/witness-executor.js'
import { witnessScopeOf } from '../../../nodes/witness/witness-worker.js'
import { GREEN, RED, UNCHECKED } from '../../../policy/policy.js'
import { runOnTreeAsync } from '../../../ports/witnesses.js'
import { SetupTurns, withWorktreeAsync } from '../../../ports/worktree.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { BusFakeStore, nodeSupplyOnFakeStore, registerFakeQueueFunctions, witnessBusOnFakeStore, witnessExecutorBusOnFakeStore, WitnessNodeOnFakeStore } from '../../bus/bus-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, projectionsOnTheFake } from '../../bus/merge-bench.js'
import { contract, RULES } from '../../bus/merge-detection.js'

const WITNESS_READS = { bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: (row: { text?: unknown }) => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }
const WITNESS = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests),
  declared: WITNESS_NODE,
  scopeOf: witnessScopeOf,
  candidates: (db: DatabaseSync, ts: string) => witnessCandidates(db, ts, WITNESS_READS),
  bus: witnessExecutorBusOnFakeStore(Rejection, BUS_CONTRACT),
  executor: WitnessExecutor,
  identity: (pid: number) => ({ pid, pgid: pid, lstart: 'Mon Dec 21 10:00:00 2026' }),
}

const CARD = 3027
const PR = 4027
const NOW = '2026-12-21T10:02:00.000Z'
const DONE_FILE = 'done.txt'
const COMMAND = `test -f ${DONE_FILE}`
const KILLED_TOOL: TimedShellResult = { status: 137, output: '', signal: null, timedOut: false }
const KILLED_RUNNER: TimedShellResult = { status: null, output: '', signal: 'SIGKILL', timedOut: false }
const roots: string[] = []
const dbs: DatabaseSync[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

function commit(repo: string, file: string): string {
  writeFileSync(path.join(repo, file), 'text\n')
  git(repo, 'add', file)
  git(repo, 'commit', '-q', '-m', file)
  return git(repo, 'rev-parse', 'HEAD')
}

interface Trees { root: string, repo: string, base: string, head: string }

function trees(): Trees {
  const root = mkdtempSync(path.join(tmpdir(), 'killed-check-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  execFileSync('git', ['init', '-q', repo])
  const base = commit(repo, 'README.md')
  return { root, repo, base, head: commit(repo, DONE_FILE) }
}

interface World extends Trees { db: DatabaseSync }

function world(command = COMMAND): World {
  const made = trees()
  const store = new BusFakeStore(new DatabaseSync(path.join(made.root, 'bus.db')), Rejection)
  const { db } = store
  dbs.push(db)
  const body = `Add the file.\n\nwitnesses: ${JSON.stringify([{ id: 'W1', run: command, test: null, head: 'pass', base: 'fail', proves: 'the file is there' }])}`
  const text = parkingFileText({ card: `#${CARD} killed [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/killed', touches: [DONE_FILE], continue: 'stop', who: 'shift', body })
  store.append({ ts: '2026-12-21T10:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
  store.append({ ts: '2026-12-21T10:01:00.000Z', type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: PR, head: made.head, dedupeKey: `${PR_OBSERVED}:${PR}:${made.head}`, payload: { card_id: CARD, base: 'main', head: made.head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, body_sha: 'a'.repeat(64) }, legacy: false })
  registerFakeQueueFunctions(Rejection, db, mergedCards)
  store.reduce('pending', projectionsOnTheFake())
  return { ...made, db }
}

async function witnessRun(w: World, shell: TimedShell): Promise<void> {
  const turns = new SetupTurns()
  const node = new WitnessNodeOnFakeStore(WITNESS, { silentMs: SILENT_MS, db: w.db, clock: () => new Date(NOW), session: 'witness-1', mode: 'live', env: {}, shell, trees: { baseOf: async () => w.base, withTree: (base, run) => withWorktreeAsync(w.repo, base, run, turns) } })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function payloadsOf(w: World, type: string): Record<string, unknown>[] {
  return (w.db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
}

function onHeadAnswering(results: readonly TimedShellResult[]): { shell: TimedShell, headRuns: () => number } {
  let runs = 0
  return {
    headRuns: () => runs,
    shell: async (_command, cwd) => {
      if (!existsSync(path.join(cwd, DONE_FILE)))
        return { status: 1, output: '', signal: null, timedOut: false }
      runs += 1
      return results[runs - 1] ?? { status: 0, output: '', signal: null, timedOut: false }
    },
  }
}

describe('a check the host kills is not a red one', () => {
  it('a witness the host kills once is run again and takes the second verdict', async () => {
    const green = world()
    const once = onHeadAnswering([KILLED_TOOL])
    await witnessRun(green, once.shell)
    expect(payloadsOf(green, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([GREEN])
    expect(once.headRuns()).toBe(2)

    const red = world()
    await witnessRun(red, onHeadAnswering([KILLED_RUNNER, { status: 1, output: '', signal: null, timedOut: false }]).shell)
    expect(payloadsOf(red, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([RED])
  })

  it('a witness the host kills twice is unchecked and names the kill', async () => {
    for (const [killed, named] of [[KILLED_TOOL, 'exit 137'], [KILLED_RUNNER, 'SIGKILL']] as const) {
      const w = world()
      const twice = onHeadAnswering([killed, killed])
      await witnessRun(w, twice.shell)
      const recorded = payloadsOf(w, WITNESS_RECORDED)
      expect(recorded.map(payload => payload.verdict)).toEqual([UNCHECKED])
      expect(recorded[0]!.detail).toBe(`the host killed the witness command twice (${named}), so it has no verdict: ${COMMAND}`)
      expect(twice.headRuns()).toBe(2)
    }
  })

  function launcherKilledOnTheHead(kills: number): { shell: TimedShell, inodes: number[] } {
    const inodes: number[] = []
    return {
      inodes,
      shell: async (_command, cwd) => {
        if (!existsSync(path.join(cwd, DONE_FILE)))
          return { status: 1, output: '', signal: null, timedOut: false }
        const launcher = path.join(cwd, 'node_modules', '.bin', 'tool')
        if (!existsSync(launcher)) {
          mkdirSync(path.dirname(launcher), { recursive: true })
          writeFileSync(launcher, '#!/bin/sh\n', { mode: 0o755 })
        }
        inodes.push(statSync(launcher).ino)
        return inodes.length <= kills ? KILLED_TOOL : { status: 0, output: '', signal: null, timedOut: false }
      },
    }
  }

  it('the second run of a killed run comes after its launcher is recreated', async () => {
    const w = world('pnpm exec tool')
    const once = launcherKilledOnTheHead(1)
    await witnessRun(w, once.shell)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([GREEN])
    expect(once.inodes).toHaveLength(2)
    expect(new Set(once.inodes).size).toBe(2)
    expect(payloadsOf(w, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('a witness whose launcher is killed again after the repair is unchecked and opens one owner wait', async () => {
    const w = world('pnpm exec tool')
    await witnessRun(w, launcherKilledOnTheHead(2).shell)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([UNCHECKED])
    expect(payloadsOf(w, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'command', card: CARD, command: 'pnpm exec tool --version', text: expect.stringMatching(/node_modules\/\.bin\/tool \(exit 137\); .* 137 again$/) })])
  })

  it('a witness that exits non-zero by itself is red after one run', async () => {
    const w = world()
    const failing = onHeadAnswering([{ status: 1, output: '', signal: null, timedOut: false }])
    await witnessRun(w, failing.shell)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([RED])
    expect(failing.headRuns()).toBe(1)
  })

  it('a kill at the limit is a timeout, not run again and not recorded as a verdict', async () => {
    const w = world()
    const late = onHeadAnswering([{ ...KILLED_RUNNER, timedOut: true }])
    await witnessRun(w, late.shell)
    expect(payloadsOf(w, WITNESS_RECORDED)).toEqual([])
    expect(late.headRuns()).toBe(1)
  })

  it('an outside kill of the runner is recorded as SIGKILL and its second run as its own end', async () => {
    const w = world()
    let killed = false
    await witnessRun(w, (command, cwd, timeoutMs, started) => realTimedShell(command, cwd, timeoutMs, (pid) => {
      started?.(pid)
      if (!killed)
        process.kill(pid, 'SIGKILL')
      killed = true
    }))
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([GREEN])
    expect(payloadsOf(w, CHILD_ENDED).map(({ exit, signal }) => ({ exit, signal }))).toEqual([{ exit: null, signal: 'SIGKILL' }, { exit: 1, signal: null }, { exit: 0, signal: null }])
  })
})

describe('the timed shell tells its own limit from a kill from outside', () => {
  it('a kill before the limit is not a timeout and keeps its signal', async () => {
    const result = await realTimedShell('true', tmpdir(), 60_000, pid => void process.kill(pid, 'SIGKILL'))
    expect(result).toMatchObject({ status: null, signal: 'SIGKILL', timedOut: false })
  })

  it('a command whose tool is killed exits 137 and is not a timeout', async () => {
    expect(await realTimedShell('kill -9 $$', tmpdir(), 60_000)).toMatchObject({ status: 137, signal: null, timedOut: false })
  })

  it('a command past the limit is a timeout and keeps its signal', async () => {
    expect(await realTimedShell('sleep 30', tmpdir(), 300)).toMatchObject({ status: null, signal: 'SIGKILL', timedOut: true })
  })
})

describe('the witness port reads a killed run as not run', () => {
  const NAMED = { criterion: 'W1', command: COMMAND }

  async function refusals(task: Partial<TreeTask>, killedOn: 'base' | 'head', output = ''): Promise<string[]> {
    const { repo, base, head } = trees()
    const said: string[] = []
    await withWorktreeAsync(repo, base, tree => runOnTreeAsync({
      tree,
      base,
      log: () => {},
      refuse: (_step, problem) => {
        if (problem !== null)
          said.push(problem)
      },
      shell: async () => {
        const onHead = existsSync(path.join(tree, DONE_FILE))
        return onHead === (killedOn === 'head') ? { status: 137, output } : { status: onHead ? 0 : 1, output: '' }
      },
    }, { acceptance: [], invariants: [], harnessCommand: null, sketchSha: head, changed: [], witnessesDir: tree, creates: [], ...task }), new SetupTurns())
    return said
  }

  it('a run killed on the head is not run, whatever its output says', async () => {
    const said = await refusals({ acceptance: [NAMED] }, 'head', 'No test files found')
    expect(said).toEqual([expect.stringMatching(/^positive control "W1" did not run on the sketch .*: the host killed it \(exit 137\)/)])
  })

  it('a run killed on the base is not red for a reason', async () => {
    const said = await refusals({ acceptance: [NAMED] }, 'base')
    expect(said).toEqual([expect.stringMatching(/^witness "W1" did not run on the base .*: the host killed it \(exit 137\)/)])
  })

  it('an invariant over a created path killed on the base is not taken for a change witness', async () => {
    const said = await refusals({ invariants: [NAMED] }, 'base')
    expect(said).toEqual([expect.stringMatching(/^invariant "W1" did not run on the clean base .*: the host killed it \(exit 137\)/)])
  })
})
