import type { TimedShellResult } from '../../nodes/witness/witness-executor.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { CARD_ADMITTED, CARD_STOPPED, PR_OBSERVED, QUESTION_AGENT, WITNESS_RECORDED } from '../../core/events.js'
import { mergedCards, all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { WITNESS_NODE } from '../../nodes/node-rows.js'
import { witnessCandidates } from '../../nodes/witness/witness-candidates.js'
import { UNFIT, WITNESS_UNFIT, WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { witnessScopeOf } from '../../nodes/witness/witness-worker.js'
import { GREEN, RED, UNCHECKED, witnessDenial } from '../../policy/policy.js'
import { cardScopeOfAdmitted, namedOutsideTheCard, redOnMainProposal, witnessesFindingNoTest } from '../../ports/witnesses.js'
import { SetupTurns, withWorktreeAsync } from '../../ports/worktree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { BusFakeStore, nodeSupplyOnFakeStore, registerFakeQueueFunctions, witnessBusOnFakeStore, witnessExecutorBusOnFakeStore, WitnessNodeOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, projectionsOnTheFake } from '../bus/merge-bench.js'
import { contract, RULES } from '../bus/merge-detection.js'

const RULE_READS = BUS_CONTRACT
const WITNESS_READS = { bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: (row: { text?: unknown }) => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }
const WITNESS = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests),
  declared: WITNESS_NODE,
  scopeOf: witnessScopeOf,
  candidates: (db: DatabaseSync, ts: string) => witnessCandidates(db, ts, WITNESS_READS),
  bus: witnessExecutorBusOnFakeStore(Rejection, BUS_CONTRACT),
  executor: WitnessExecutor,
}

const CARD = 1759
const PR = 2759
const NOW = '2026-11-10T10:02:00.000Z'
const ADDED_TEST = 'tests/newdir/a.test.ts'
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

function commit(repo: string, files: Record<string, string>, message: string): string {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), text)
    git(repo, 'add', file)
  }
  git(repo, 'commit', '-q', '-m', message)
  return git(repo, 'rev-parse', 'HEAD')
}

const VITEST_RUN = /vitest run (\S+)/

async function vitestLike(command: string, cwd: string): Promise<TimedShellResult> {
  const target = VITEST_RUN.exec(command)?.[1]
  const negated = command.trim().startsWith('!')
  const found = target !== undefined && existsSync(path.join(cwd, target))
  const ran = found ? { status: 0, output: ' Test Files  1 passed (1)\n      Tests  1 passed (1)\n' } : { status: 1, output: `No test files found, exiting with code 1\nfilter: ${target ?? ''}\n` }
  const status = negated ? (ran.status === 0 ? 1 : 0) : ran.status
  return { status, output: ran.output, timedOut: false }
}

interface World { db: DatabaseSync, repo: string, base: string, head: string }

const OUTSIDE_THE_TOUCHES = 'tests/other/c.test.ts'

interface Trees { headFiles?: Record<string, string>, baseFiles?: Record<string, string>, headRemoves?: readonly string[], creates?: readonly string[] }

function world(witnesses: readonly object[], { headFiles = {}, baseFiles = {}, headRemoves = [], creates = [] }: Trees = {}): World {
  const root = mkdtempSync(path.join(tmpdir(), 'unfit-witness-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  execFileSync('git', ['init', '-q', repo])
  const base = commit(repo, { 'README.md': 'base\n', ...baseFiles }, 'base')
  for (const file of headRemoves)
    git(repo, 'rm', '-q', file)
  const head = commit(repo, { [ADDED_TEST]: 'it passes\n', ...headFiles }, 'head')
  const store = new BusFakeStore(new DatabaseSync(path.join(root, 'bus.db')), Rejection)
  const { db } = store
  dbs.push(db)
  const body = `Add the tests.\n\nwitnesses: ${JSON.stringify(witnesses)}`
  const text = parkingFileText({ card: `#${CARD} unfit [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/unfit', touches: ['tests/newdir/**'], creates, continue: 'stop', who: 'shift', body })
  store.append({ ts: '2026-11-10T10:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
  store.append({ ts: '2026-11-10T10:01:00.000Z', type: PR_OBSERVED, actor: 'netwatch', cardId: CARD, pr: PR, head, dedupeKey: `${PR_OBSERVED}:${PR}:${head}`, payload: { card_id: CARD, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, body_sha: 'a'.repeat(64) }, legacy: false })
  registerFakeQueueFunctions(Rejection, db, mergedCards)
  store.reduce('pending', projectionsOnTheFake())
  return { db, repo, base, head }
}

async function witnessRun(w: World, gitDiff: 'reads' | 'fails' = 'reads'): Promise<void> {
  const turns = new SetupTurns()
  const withoutHeadObjects = async <T>(run: (tree: string) => Promise<T>): Promise<T> => {
    const tree = mkdtempSync(path.join(tmpdir(), 'unfit-witness-not-a-repo-'))
    roots.push(tree)
    return run(tree)
  }
  const trees = { baseOf: async () => w.base, withTree: <T>(base: string, run: (tree: string) => Promise<T>) => gitDiff === 'fails' ? withoutHeadObjects(run) : withWorktreeAsync(w.repo, base, run, turns) }
  const node = new WitnessNodeOnFakeStore(WITNESS, { silentMs: SILENT_MS, db: w.db, clock: () => new Date(NOW), session: 'witness-1', mode: 'live', env: {}, shell: vitestLike, trees })
  for (let round = 0; round < 2; round += 1) {
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal })
  }
}

function payloadsOf(w: World, type: string): Record<string, unknown>[] {
  return (w.db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
}

const DIRECTORY_WITNESS = { id: 'W1', run: 'pnpm exec vitest run tests/newdir', test: null, head: 'pass', base: 'pass', proves: 'the new directory passes' }
const FOREIGN_WITNESS = { id: 'W1', run: 'pnpm exec vitest run tests/other/b.test.ts', test: null, head: 'pass', base: 'fail', proves: 'a test another card writes' }
const STRICT_WITNESS = { id: 'W1', run: `pnpm exec vitest run ${ADDED_TEST}`, test: null, head: 'pass', base: 'fail', proves: 'the added test' }
const REPLACEMENT = { id: 'W1', run: `pnpm exec vitest run ${ADDED_TEST}`, test: null, head: 'pass', base: 'fail' }

describe('the witness node tells unfit from green and red on the base', () => {
  it('a card whose witness directory is absent on the base gets the verdict unfit with a replacement, not green', async () => {
    const w = world([DIRECTORY_WITNESS])
    await witnessRun(w)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([UNFIT])
    const [stopped] = payloadsOf(w, CARD_STOPPED)
    expect(stopped).toMatchObject({ reason: QUESTION_AGENT, code: WITNESS_UNFIT, paths: [ADDED_TEST] })
    expect(String(stopped!.detail)).toContain('ran no test on the base')
    expect(String(stopped!.detail)).toContain(`--witness W1=${JSON.stringify(REPLACEMENT).slice(0, -1)}`)
    expect(witnessDenial(w.db, RULE_READS, CARD, w.head, w.base)).not.toBeNull()
  })

  it('a witness naming a file outside the touches that the head does not write is unfit, and nothing runs', async () => {
    const w = world([FOREIGN_WITNESS])
    await witnessRun(w)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([UNFIT])
    expect(String(payloadsOf(w, CARD_STOPPED)[0]!.detail)).toContain('tests/other/b.test.ts')
  })

  it('a witness naming a file the head adds outside the touches is not unfit', async () => {
    const w = world([{ ...FOREIGN_WITNESS, run: `pnpm exec vitest run ${OUTSIDE_THE_TOUCHES}` }], { headFiles: { [OUTSIDE_THE_TOUCHES]: 'it passes\n' } })
    await witnessRun(w)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([GREEN])
  })

  it('a witness that finds no test only on the head is red on its positive control, not unfit', async () => {
    const w = world([{ id: 'W1', run: `pnpm exec vitest run ${OUTSIDE_THE_TOUCHES}`, test: null, head: 'fail', base: 'pass', proves: 'the head removes the old test' }], { baseFiles: { [OUTSIDE_THE_TOUCHES]: 'it passes\n' }, headRemoves: [OUTSIDE_THE_TOUCHES] })
    await witnessRun(w)
    const recorded = payloadsOf(w, WITNESS_RECORDED)
    expect(recorded.map(payload => payload.verdict)).toEqual([RED])
    expect(String(recorded[0]!.detail)).toContain('positive control')
  })

  it('a diff of the head that cannot be read leaves the witness unjudged, not unfit', async () => {
    const w = world([{ ...FOREIGN_WITNESS, run: `pnpm exec vitest run ${OUTSIDE_THE_TOUCHES}` }], { headFiles: { [OUTSIDE_THE_TOUCHES]: 'it passes\n' } })
    await witnessRun(w, 'fails')
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).not.toContain(UNFIT)
    expect(payloadsOf(w, CARD_STOPPED).filter(payload => payload.code === WITNESS_UNFIT)).toEqual([])
  })

  it('a strict witness over the test the head adds stays green and stops nothing', async () => {
    const w = world([STRICT_WITNESS])
    await witnessRun(w)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([GREEN])
    expect(payloadsOf(w, CARD_STOPPED)).toEqual([])
  })

  it('a witness on a test the card creates and the head does not carry yet is unchecked, not green', async () => {
    const created = 'tests/newdir/created.test.ts'
    const w = world([{ ...STRICT_WITNESS, run: `pnpm exec vitest run ${created}` }], { creates: [created] })
    await witnessRun(w)
    const recorded = payloadsOf(w, WITNESS_RECORDED)
    expect(recorded.map(payload => payload.verdict)).toEqual([UNCHECKED])
    expect(String(recorded[0]!.detail)).toContain('the head does not carry the test the card creates yet')
  })

  it('a witness red for a reason stays red, not unfit', async () => {
    const w = world([{ ...STRICT_WITNESS, run: 'pnpm exec vitest run README.md', head: 'fail', base: 'pass' }])
    await witnessRun(w)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).not.toContain(UNFIT)
    expect(payloadsOf(w, WITNESS_RECORDED).map(payload => payload.verdict)).toEqual([RED])
  })
})

describe('the witness port reads a witness against the card and the base', () => {
  const SCOPE = { touches: [ADDED_TEST], creates: [] }

  function baseTree(files: readonly string[]): string {
    const tree = mkdtempSync(path.join(tmpdir(), 'unfit-witness-base-'))
    roots.push(tree)
    for (const file of files) {
      mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
      writeFileSync(path.join(tree, file), '')
    }
    return tree
  }

  it('a witness naming a file present on the base outside the touches is not unfit', () => {
    const tree = baseTree([OUTSIDE_THE_TOUCHES])
    expect(namedOutsideTheCard(tree, { criterion: 'W1', command: `pnpm exec vitest run ${OUTSIDE_THE_TOUCHES}` }, SCOPE, [])).toEqual([])
    expect(namedOutsideTheCard(baseTree([]), { criterion: 'W1', command: `pnpm exec vitest run ${OUTSIDE_THE_TOUCHES}` }, SCOPE, [])).toEqual([OUTSIDE_THE_TOUCHES])
  })

  it('a witness naming an absent directory that holds a path of the card is within the card', () => {
    expect(namedOutsideTheCard(baseTree([]), { criterion: 'W1', command: 'pnpm exec vitest run tests/newdir' }, SCOPE, [])).toEqual([])
  })

  it('an admitted card with no touches has no scope to judge a witness against', () => {
    const text = parkingFileText({ card: `#${CARD} unfit [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/unfit', touches: [], continue: 'stop', who: 'shift', body: 'Add the tests.' })
    expect(cardScopeOfAdmitted(CARD, text, [])).toBeNull()
  })

  it('a witness whose own base command finds no test is found by that command', () => {
    const witness = { criterion: 'W1', command: `pnpm exec vitest run ${ADDED_TEST}`, onBase: { command: 'pnpm exec vitest run tests/newdir', stated: 'pass' } }
    expect(witnessesFindingNoTest([witness], [{ command: 'pnpm exec vitest run tests/newdir', output: 'No test files found, exiting with code 1\n' }])).toEqual([witness])
  })

  it('the proposed replacement runs only the test files of the diff', () => {
    const unfit = { criterion: 'W1', command: 'pnpm exec vitest run tests/newdir' }
    const proposal = redOnMainProposal([unfit], [unfit], [ADDED_TEST, 'src/board/new.ts'])
    expect(proposal.files).toEqual([ADDED_TEST])
    expect(proposal.replacement?.[0]?.run).toBe(`pnpm exec vitest run ${ADDED_TEST}`)
  })
})
