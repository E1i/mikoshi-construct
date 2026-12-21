import type { TimedShell, WitnessTrees } from '../../nodes/witness/witness-executor.js'
import type { GitAsync } from '../../ports/worktree.js'
import type { QueuedTask } from './bus-fake.js'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { witnessesOf, witnessFieldsLine } from '../../../src/card/witness-fields.js'
import { CARD_ADMITTED, PR_OBSERVED, WITNESS_PHASE, WITNESS_RECORDED } from '../../core/events.js'
import { mergedCards, all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { WITNESS_NODE } from '../../nodes/node-rows.js'
import { witnessCandidates } from '../../nodes/witness/witness-candidates.js'
import { gitWitnessTrees, realTimedShell, WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { witnessScopeOf } from '../../nodes/witness/witness-worker.js'
import { GREEN, RED, witnessDenial, witnessRecordOf, witnessSubjectOf } from '../../policy/policy.js'
import { gitInAsync, SetupTurns, withWorktreeAsync } from '../../ports/worktree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { waitFor } from '../wait-for.js'
import { busOnFakeStore, keyOf, LEASE_MS, nodeSupplyOnFakeStore, registerFakeQueueFunctions, RENEW_MS, witnessBusOnFakeStore, witnessExecutorBusOnFakeStore, WitnessNodeOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, projectionsOnTheFake } from './merge-bench.js'
import { contract, RULES } from './merge-detection.js'

const RULE_READS = BUS_CONTRACT
const WITNESS_BUS = witnessExecutorBusOnFakeStore(Rejection, BUS_CONTRACT)
const WITNESS_READS = { bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: (row: { text?: unknown }) => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }
const WITNESS = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests),
  declared: WITNESS_NODE,
  scopeOf: witnessScopeOf,
  candidates: (db: DatabaseSync, ts: string) => witnessCandidates(db, ts, WITNESS_READS),
  bus: WITNESS_BUS,
  executor: WitnessExecutor,
}

const { appendEvent, expireLeases, leaseQueued, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1301
const PR = 1201
const OTHER_CARD = 1302
const OTHER_PR = 1202
const GRANDCHILD_GONE_WITHIN_MS = 3_000
const TURNS_A_SETUP_COMMAND_HOLDS = 20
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

function commit(repo: string, file: string, message: string): string {
  writeFileSync(path.join(repo, file), `${message}\n`)
  git(repo, 'add', file)
  git(repo, 'commit', '-q', '-m', message)
  return git(repo, 'rev-parse', 'HEAD')
}

interface World {
  repo: string
  db: DatabaseSync
  base: string
  head: string
}

const PROSE_BODY = 'Write done.txt.\n\nWitnesses:\n- `test -f done.txt` exits 0; red on main\n- `test -f README.md` exits 0'

function world(baseFiles: string[], headFile: string, alsoOnHead: string[] = [], body: string = PROSE_BODY): World {
  const root = mkdtempSync(path.join(tmpdir(), 'witness-node-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  execFileSync('git', ['init', '-q', repo])
  let base = commit(repo, 'README.md', 'base')
  for (const file of baseFiles)
    base = commit(repo, file, `base ${file}`)
  for (const file of alsoOnHead)
    commit(repo, file, `head ${file}`)
  const head = commit(repo, headFile, `head ${headFile}`)
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  registerFakeQueueFunctions(Rejection, db, mergedCards)
  const text = parkingFileText({ card: `#${CARD} witnessed [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/witnessed', touches: ['done.txt'], continue: 'stop', who: 'shift', body })
  appendEvent(db, { ts: '2026-10-21T10:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
  appendEvent(db, { ts: '2026-10-21T10:01:00.000Z', type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: PR, head, dedupeKey: `${PR_OBSERVED}:${PR}:${head}`, payload: { card_id: CARD, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, body_sha: 'a'.repeat(64) }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
  return { repo, db, base, head }
}

function treesOver(w: World): WitnessTrees {
  const turns = new SetupTurns()
  return { baseOf: async () => w.base, withTree: (base, run) => withWorktreeAsync(w.repo, base, run, turns) }
}

function otherCardOn(w: World): string {
  const head = commit(w.repo, 'also.txt', 'head also.txt')
  const text = parkingFileText({ card: `#${OTHER_CARD} witnessedtoo [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/witnessedtoo', touches: ['also.txt'], continue: 'stop', who: 'shift', body: 'Write also.txt.\n\nWitnesses:\n- `test -f also.txt` exits 0; red on main' })
  appendEvent(w.db, { ts: '2026-10-21T10:00:30.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: OTHER_CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${OTHER_CARD}`, payload: { card: `#${OTHER_CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
  appendEvent(w.db, { ts: '2026-10-21T10:01:30.000Z', type: PR_OBSERVED, actor: 'netwatch', cardId: OTHER_CARD, pr: OTHER_PR, head, dedupeKey: `${PR_OBSERVED}:${OTHER_PR}:${head}`, payload: { card_id: OTHER_CARD, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, body_sha: 'b'.repeat(64) }, legacy: false })
  reduce(w.db, 'pending', projectionsOnTheFake())
  return head
}

async function witnessRun(w: World, shell: TimedShell = realTimedShell, trees: WitnessTrees = treesOver(w)): Promise<void> {
  const node = new WitnessNodeOnFakeStore(WITNESS, { silentMs: SILENT_MS, db: w.db, clock: () => new Date('2026-10-21T10:02:00.000Z'), session: 'witness-1', mode: 'live', env: {}, shell, trees })
  for (let round = 0; round < 2; round += 1) {
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal })
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch {
    return false
  }
}

async function heldForTurns(turns: number): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1)
    await new Promise(resolve => setImmediate(resolve))
}

function recorded(w: World): string[] {
  return (w.db.prepare(`SELECT dedupe_key FROM events WHERE type = ?`).all(WITNESS_RECORDED) as { dedupe_key: string }[]).map(row => row.dedupe_key)
}

describe('the witness node', () => {
  it('records every card witness red on the base and green on the head as one green record keyed by head, base and card body', async () => {
    const w = world([], 'done.txt')
    await witnessRun(w)

    const cardBody = witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody
    expect(recorded(w)).toEqual([`${WITNESS_RECORDED}:${CARD}:${w.head}:${w.base}:${cardBody}`])
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, w.base)).toBeNull()
  })

  it('a mutant head that leaves a witness red is denied as witness', async () => {
    const w = world([], 'other.txt')
    await witnessRun(w)

    const record = witnessRecordOf(w.db, RULE_READS, CARD, w.head, w.base, witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody)
    expect(record).toEqual(expect.objectContaining({ verdict: RED, base: w.base }))
    expect(record!.detail).toMatch(/^P8: positive control "`test -f done\.txt` exits 0; red on main" exits 1/)
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, w.base)!.detail).toMatch(/is red: P8: positive control/)
  })

  it('a red record keeps the first line of the problem and then the failure excerpt of the last command', async () => {
    const w = world([], 'other.txt')
    await witnessRun(w, async (command, cwd, timeoutMs) => command === 'test -f done.txt'
      ? { status: 1, output: ' RUN  v3\n FAIL  a.test.ts > it\nError: boom\nDuration 1s', timedOut: false }
      : realTimedShell(command, cwd, timeoutMs))

    const detail = witnessRecordOf(w.db, RULE_READS, CARD, w.head, w.base, witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody)!.detail
    const [first, ...excerpt] = detail.split('\n')
    expect(first).toMatch(/^P8: positive control .* exits 1/)
    expect(excerpt).toEqual([' FAIL  a.test.ts > it', 'Error: boom'])
  })

  it('a red record keeps its message unchanged when the failing output names no failure', async () => {
    const w = world([], 'other.txt')
    await witnessRun(w, async (command, cwd, timeoutMs) => command === 'test -f done.txt'
      ? { status: 1, output: 'nothing useful\nDuration 1s', timedOut: false }
      : realTimedShell(command, cwd, timeoutMs))

    const detail = witnessRecordOf(w.db, RULE_READS, CARD, w.head, w.base, witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody)!.detail
    expect(detail).toMatch(/^P8: positive control .* exits 1/)
    expect(detail).not.toContain('\n')
  })

  it('a red record keeps its message unchanged when the last command exited 0, whatever its output says', async () => {
    const w = world(['done.txt'], 'other.txt')
    await witnessRun(w, async () => ({ status: 0, output: 'FAIL a.test.ts\nError: boom', timedOut: false }))

    const detail = witnessRecordOf(w.db, RULE_READS, CARD, w.head, w.base, witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody)!.detail
    expect(detail).toMatch(/^P7: witness .* exits 0 on the clean base/)
    expect(detail).not.toContain('\n')
  })

  it('a witness green on the base is denied as witness', async () => {
    const w = world(['done.txt'], 'other.txt')
    await witnessRun(w)

    const record = witnessRecordOf(w.db, RULE_READS, CARD, w.head, w.base, witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody)
    expect(record).toEqual(expect.objectContaining({ verdict: RED }))
    expect(record!.detail).toMatch(/^P7: witness .* exits 0 on the clean base/)
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, w.base)!.detail).toMatch(/is red: P7/)
  })

  it('a witness judges the witnesses of the body whose sha it records', () => {
    const w = world([], 'done.txt')
    const amended = parkingFileText({ card: `#${CARD} witnessed [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/witnessed', touches: ['amended.txt'], continue: 'stop', who: 'shift', creates: ['amended.txt'], body: 'Write amended.txt.\n\nWitnesses:\n- `test -f amended.txt` exits 0; red on main' })
    const amendedSha = textSha(amended).slice(0, 12)
    appendEvent(w.db, { ts: '2026-10-21T10:01:30.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:amended`, payload: { card: `#${CARD}`, lane: 'lane-1', text: amended, textSha: textSha(amended), bodySha: amendedSha }, legacy: false })

    expect(witnessSubjectOf(w.db, RULE_READS, CARD)).toEqual({ cardId: CARD, cardBody: amendedSha, acceptance: [{ criterion: '`test -f amended.txt` exits 0; red on main', command: 'test -f amended.txt' }], invariants: [], creates: ['amended.txt'] })
  })

  describe('a card with witness fields', () => {
    const field = (id: string, run: string, head: string, base: string): object => ({ id, run, test: null, head, base, proves: 'what it says' })
    const fieldsBody = (...fields: object[]): string => `Write done.txt.\n\n${witnessFieldsLine(fields)}`

    function recordOf(w: World): ReturnType<typeof witnessRecordOf> {
      return witnessRecordOf(w.db, RULE_READS, CARD, w.head, w.base, witnessSubjectOf(w.db, RULE_READS, CARD)!.cardBody)
    }

    it('a card with fields and no prose is judged by the head and base of its fields', async () => {
      const w = world([], 'done.txt', [], fieldsBody(
        field('W1', 'test -f done.txt', 'pass', 'fail'),
        field('W2', 'test -f README.md', 'pass', 'pass'),
        field('W3', 'test -f absent.txt', 'fail', 'fail'),
        field('W4', 'test -f done.txt || exit 3', 'pass', 'exit:3'),
        field('W5', 'test ! -f done.txt || exit 3', 'exit:3', 'pass'),
      ))
      await witnessRun(w)

      expect(recordOf(w)).toEqual(expect.objectContaining({ verdict: GREEN }))
      expect(witnessDenial(w.db, RULE_READS, CARD, w.head, w.base)).toBeNull()
    })

    it('a base that gives another exit than the field states is red, whichever non-zero it is', async () => {
      const w = world([], 'done.txt', [], fieldsBody(field('W1', 'test -f done.txt || exit 3', 'pass', 'exit:4')))
      await witnessRun(w)

      expect(recordOf(w)).toEqual(expect.objectContaining({ verdict: RED }))
      expect(recordOf(w)!.detail).toMatch(/^P7: witness "W1: .*" exits 3 on the base \w+, and its field states base exit:4/)
    })

    it('a head exit over base pass is red when the base does not pass', async () => {
      const w = world([], 'done.txt', [], fieldsBody(field('W1', 'test ! -f done.txt || exit 3; exit 2', 'exit:3', 'pass')))
      await witnessRun(w)

      expect(recordOf(w)!.detail).toMatch(/^P7: witness "W1: .*" exits 2 on the base \w+, and its field states base pass/)
    })

    it('head fail over base exit:3 is judged by the exit of the base, not refused as green on it', async () => {
      const w = world([], 'done.txt', [], fieldsBody(field('W1', 'test -f done.txt && exit 1; exit 3', 'fail', 'exit:3')))
      await witnessRun(w)

      expect(recordOf(w)).toEqual(expect.objectContaining({ verdict: GREEN }))
    })

    it('a head that misses the exit a field states is red', async () => {
      const w = world([], 'other.txt', [], fieldsBody(field('W1', 'test ! -f done.txt || exit 3', 'exit:3', 'pass')))
      await witnessRun(w)

      expect(recordOf(w)).toEqual(expect.objectContaining({ verdict: RED }))
      expect(recordOf(w)!.detail).toMatch(/^P8: positive control "W1: /)
    })

    it('a field whose base is the head it states, on a base already at that head, is refused as green before any change', async () => {
      const w = world(['done.txt'], 'other.txt', [], fieldsBody(field('W1', 'test -f done.txt', 'pass', 'fail')))
      await witnessRun(w)

      expect(recordOf(w)).toEqual(expect.objectContaining({ verdict: RED }))
      expect(recordOf(w)!.detail).toMatch(/^P7: witness "W1: .* exits 0 on the clean base/)
    })
  })

  it('a card with no admitted witnesses is not held by the gate', () => {
    const w = world([], 'done.txt')
    expect(witnessDenial(w.db, RULE_READS, CARD + 1, w.head, w.base)).toBeNull()
  })

  it('a record on one base does not satisfy the gate on another base', async () => {
    const w = world([], 'done.txt')
    await witnessRun(w)

    const elsewhere = 'c'.repeat(40)
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, w.base)).toBeNull()
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, elsewhere)).toEqual({ detail: expect.stringContaining(`at head ${w.head} on the base ${elsewhere}`), base: elsewhere })
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, null)).toEqual({ detail: expect.stringContaining('names no base'), base: null })
  })

  it('a witness command that runs past its budget is witness_unrun and records nothing', async () => {
    const w = world([], 'done.txt')
    await witnessRun(w, async (command, cwd, timeoutMs) => ({ ...await realTimedShell(command, cwd, timeoutMs), timedOut: true }))

    expect(recorded(w)).toEqual([])
    expect(w.db.prepare(`SELECT state, failures FROM tasks WHERE queue = 'witness'`).all()).toEqual([{ state: 'queued', failures: 2 }])
  })

  it('a witness command gets a budget that ends one renewal before the lease does', async () => {
    const w = world([], 'done.txt')
    const budgets: number[] = []
    await witnessRun(w, async (command, cwd, timeoutMs) => {
      budgets.push(timeoutMs)
      return realTimedShell(command, cwd, timeoutMs)
    })

    expect(recorded(w)).toHaveLength(1)
    expect([...new Set(budgets)]).toEqual([LEASE_MS - RENEW_MS])
  })

  it('a witness run that lost its lease is fenced and records nothing', async () => {
    const w = world([], 'done.txt')
    const leasedAt = '2026-10-21T10:02:00.000Z'
    const expiredAt = new Date(Date.parse(leasedAt) + LEASE_MS + 1).toISOString()
    const task: QueuedTask = { queue: 'witness', cardId: CARD, pr: PR, head: w.head }
    queueTask(w.db, leasedAt, task)
    const old = leaseQueued(w.db, leasedAt, keyOf(task), 'worker:witness:old')!
    expect(expireLeases(w.db, cardTransitionsOnTheFake(), expiredAt, SILENT_MS)).toEqual([keyOf(task)])
    const shell = vi.fn(realTimedShell)

    expect(await new WitnessExecutor({ bus: WITNESS_BUS, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: w.db, clock: () => new Date(expiredAt), shell, log: () => {}, trees: treesOver(w) }).run(old)).toEqual({ kind: 'fenced', taskKey: keyOf(task) })
    expect(shell).not.toHaveBeenCalled()
    expect(recorded(w)).toEqual([])
  })

  it('a timed-out witness command leaves no surviving child', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'witness-group-'))
    const pidFile = path.join(dir, 'grandchild.pid')
    try {
      const result = await realTimedShell(`bash -c 'sleep 60' & echo $! > ${pidFile}; wait`, dir, 500)

      expect(result.timedOut).toBe(true)
      const grandchild = Number(readFileSync(pidFile, 'utf8').trim())
      await waitFor(() => !alive(grandchild), () => `the grandchild ${grandchild} of the timed-out command to exit`, GRANDCHILD_GONE_WITHIN_MS)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a witness command that ends within its budget is not timed out and keeps its exit status', async () => {
    const result = await realTimedShell('echo out; exit 3', tmpdir(), 5_000)

    expect(result).toEqual({ status: 3, output: 'out\n', signal: null, timedOut: false })
  })

  it('a witness command over the output buffer reads as timed out, with no status', async () => {
    const result = await realTimedShell('head -c 300000000 /dev/zero', tmpdir(), 30_000)

    expect(result.status).toBeNull()
    expect(result.timedOut).toBe(true)
  })

  it('witnesses two heads at once on two trees, and both are recorded', async () => {
    const w = world([], 'done.txt')
    const otherHead = otherCardOn(w)
    const treesInShell = new Set<string>()
    let met = false
    let meet = (): void => {}
    const meeting = new Promise<void>((resolve) => {
      meet = resolve
    })
    const shell: TimedShell = async (command, cwd, timeoutMs) => {
      treesInShell.add(cwd)
      if (treesInShell.size === 2) {
        met = true
        meet()
      }
      await meeting
      const result = await realTimedShell(command, cwd, timeoutMs)
      treesInShell.delete(cwd)
      return result
    }
    await witnessRun(w, shell)

    expect(met).toBe(true)
    expect(recorded(w).map(key => key.split(':').slice(0, 3).join(':')).sort()).toEqual([`${WITNESS_RECORDED}:${CARD}:${w.head}`, `${WITNESS_RECORDED}:${OTHER_CARD}:${otherHead}`].sort())
  })

  it('serialises worktree setup: no fetch or worktree command of one task overlaps another task\'s', async () => {
    const w = world([], 'done.txt')
    otherCardOn(w)
    const commands: string[] = []
    let running = 0
    let peak = 0
    const git: GitAsync = async (cwd, args) => {
      commands.push(args[0]!)
      running += 1
      peak = Math.max(peak, running)
      await heldForTurns(TURNS_A_SETUP_COMMAND_HOLDS)
      const output = args[0] === 'fetch' ? '' : await gitInAsync(cwd, args)
      running -= 1
      return output
    }
    await witnessRun(w, realTimedShell, gitWitnessTrees(w.repo, { git, baseShaOf: () => w.base }))

    expect(recorded(w)).toHaveLength(2)
    expect([...commands].sort()).toEqual(['fetch', 'fetch', 'worktree', 'worktree', 'worktree', 'worktree', 'worktree', 'worktree'])
    expect(peak).toBe(1)
  })

  it('a head that changes package.json installs again on the staged tree', async () => {
    const w = world(['pnpm-lock.yaml'], 'done.txt', ['package.json'])
    const installs: string[] = []
    await witnessRun(w, async (command, cwd, timeoutMs) => {
      if (!command.startsWith('pnpm install'))
        return realTimedShell(command, cwd, timeoutMs)
      installs.push(command)
      return { status: 0, output: '', timedOut: false }
    })

    expect(installs).toEqual(['pnpm install --frozen-lockfile', 'pnpm install --frozen-lockfile'])
    expect(recorded(w)).toHaveLength(1)
  })

  it('a head that leaves package.json and the lockfile alone installs once', async () => {
    const w = world(['pnpm-lock.yaml'], 'done.txt')
    const installs: string[] = []
    await witnessRun(w, async (command, cwd, timeoutMs) => {
      if (!command.startsWith('pnpm install'))
        return realTimedShell(command, cwd, timeoutMs)
      installs.push(command)
      return { status: 0, output: '', timedOut: false }
    })

    expect(installs).toEqual(['pnpm install --frozen-lockfile'])
  })
})

describe('the steps the witness node records', () => {
  it('records one witness.phase per witness on the base and on the head, with the witness id, under one task key', async () => {
    const w = world([], 'done.txt')
    await witnessRun(w)

    const steps = (w.db.prepare('SELECT ts, payload FROM events WHERE type = ? ORDER BY id').all(WITNESS_PHASE) as { ts: string, payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, string>)
    expect(steps.map(({ phase, witness }) => `${witness} ${phase}`)).toEqual(['W1 base', 'W2 base', 'W1 head', 'W2 head'])
    expect(new Set(steps.map(step => step.task_key)).size).toBe(1)
    expect(recorded(w)).toHaveLength(1)
  })

  function phasesOf(w: World): string[] {
    return (w.db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(WITNESS_PHASE) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, string>).map(({ phase, witness }) => `${witness} ${phase}`)
  }

  it('records the witness id a criterion names, not its position', async () => {
    const w = world([], 'done.txt', [], `Write done.txt.\n\n${witnessFieldsLine([{ id: 'W3', run: 'test -f done.txt', test: null, head: 'pass', base: 'fail', proves: 'what it says' }])}`)
    await witnessRun(w)

    expect(phasesOf(w)).toEqual(['W3 base', 'W3 head'])
  })

  it('records the base step of a witness whose base runs another command than its head under its witness id', async () => {
    const w = world([], 'done.txt', [], `Write done.txt.\n\n${witnessFieldsLine([{ id: 'W4', run: 'test ! -f done.txt || exit 3', test: null, head: 'exit:3', base: 'pass', proves: 'the head exits 3 where the base passes' }])}`)
    await witnessRun(w)

    expect(phasesOf(w)).toEqual(['W4 base', 'W4 head'])
  })

  it('records one head step per witness when the card is witnessed on main without a pull request', async () => {
    const w = world([], 'done.txt')
    const task: QueuedTask = { queue: 'witness', cardId: CARD, head: w.head }
    queueTask(w.db, '2026-10-21T10:02:00.000Z', task)
    const lease = leaseQueued(w.db, '2026-10-21T10:02:00.000Z', keyOf(task), 'worker:witness:on-main')!
    const turns = new SetupTurns()
    const outcome = await new WitnessExecutor({ bus: WITNESS_BUS, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: w.db, clock: () => new Date('2026-10-21T10:02:00.000Z'), shell: realTimedShell, log: () => {}, trees: { baseOf: async () => w.head, withTree: (base, run) => withWorktreeAsync(w.repo, base, run, turns) } }).run(lease)

    expect(outcome).toEqual(expect.objectContaining({ kind: 'recorded', verdict: GREEN, base: w.head }))
    expect(phasesOf(w)).toEqual(['W1 head', 'W2 head'])
  })
})
