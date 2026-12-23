import type { CardLayers } from '../../ci/card-runs.js'
import type { Graph } from '../../ci/layers.js'
import type { BranchCard, Git, PrepushParts, Selection, Suite } from '../../ci/prepush.js'
import type { VitestRun } from '../../ci/test-command.js'
import type { LayerMap } from '../../core/layer-map.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { greenOnTree } from '../../ci/gate-runs.js'
import { isSeal, SEAL_TESTS, selectRun } from '../../ci/layers.js'
import { changesSince, CI_DIFF, gateBase, prepush, recordedGreenLine, ROUND_FLAG, sessionSelection, testStep } from '../../ci/prepush.js'
import { budgetOf, readTestWeights } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'
import { InMemoryCi } from '../../ports/ci-reading.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const NO_BUS: PrepushParts['bus'] = {
  open: () => { throw new Error('no bus here') },
  appendEvent: () => { throw new Error('no bus here') },
}
const ROUND = 'abc1234'
const NO_LAYER = 'notes/loose.txt'
const PRINT = 'scripts/notes/print.ts'
const PRINT_TEST = 'scripts/tests/notes/print.test.ts'
const PARSE = 'scripts/notes/parse.ts'
const PARSE_TEST = 'scripts/tests/notes/parse.test.ts'
const GRAPH: Graph = new Map([[PRINT, []], [PRINT_TEST, [PRINT]], [PARSE, []], [PARSE_TEST, [PARSE]]])

function selection(changed: string[], reading: CardLayers | null = null, graph: Graph = GRAPH): Selection {
  return sessionSelection(changed, graph, () => '', reading)
}

function passing(file: string): VitestRun {
  return {
    status: 0,
    error: null,
    report: { testResults: [{ name: path.join(REPO_ROOT, file), status: 'passed', assertionResults: [{ ancestorTitles: [], title: 'passes', status: 'passed', failureMessages: [] }] }] },
  }
}

function suite(): Suite & { lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    vitest: vi.fn(() => passing(PRINT_TEST)),
    liveness: () => [],
    queue: vi.fn(async (step: () => Promise<number>) => step()),
    log: line => lines.push(line),
  }
}

const MERGE_BASE = 'a'.repeat(40)
const GREEN_MAIN = 'b'.repeat(40)
const NEWER_GREEN_OFF_BRANCH = 'c'.repeat(40)

const branch: Git = (args) => {
  if (args[0] === 'merge-base' && args[1] === 'HEAD')
    return `${MERGE_BASE}\n`
  if (args[0] === 'merge-base')
    return `${args[1] === GREEN_MAIN ? GREEN_MAIN : MERGE_BASE}\n`
  if (args[0] === 'diff')
    return args.at(-1) === GREEN_MAIN ? `${PRINT}\0` : `${PRINT}\0${NO_LAYER}\0`
  return ''
}

describe('the window gate reads its base from the last green main and leaves the full run to CI', () => {
  it('the window gate diffs from the last main commit with green CI and runs only the layers its change reaches', async () => {
    const ci = new InMemoryCi({ runsOnMain: [{ databaseId: 2, headSha: NEWER_GREEN_OFF_BRANCH }, { databaseId: 1, headSha: GREEN_MAIN }] })
    const base = gateBase(branch, null, ci)
    expect(base).toEqual({ sha: GREEN_MAIN, why: expect.stringContaining('the last main commit with green CI') })
    const changed = changesSince(branch, base.sha)
    expect(changed).toEqual([PRINT])
    const gate = suite()
    expect(await testStep(selection(changed), gate)).toBe(0)
    expect(vi.mocked(gate.vitest).mock.calls[0]![0]).toContain(PRINT_TEST)
    expect(vi.mocked(gate.vitest).mock.calls[0]![0]).not.toContain(PARSE_TEST)
    expect(gateBase(branch, ROUND, ci)).toEqual({ sha: ROUND, why: 'the head the round started on' })
    expect(gateBase(branch, null, { successfulRunsOnMain: () => ({ kind: 'failed', reason: 'gh timed out', cause: 'timeout' }) })).toEqual({ sha: MERGE_BASE, why: expect.stringContaining('gh timed out') })
    expect(gateBase(branch, null, new InMemoryCi({ runsOnMain: [{ databaseId: 2, headSha: NEWER_GREEN_OFF_BRANCH }] })).sha).toBe(MERGE_BASE)
  })

  it('the window gate never runs the full suite and names CI as the full run', async () => {
    for (const changed of [[NO_LAYER], [NO_LAYER, PRINT]]) {
      expect(selectRun(changed, GRAPH, () => '').kind).toBe('full')
      const gate = suite()
      expect(await testStep(selection(changed), gate)).toBe(0)
      expect(gate.queue).not.toHaveBeenCalled()
      for (const [args] of vi.mocked(gate.vitest).mock.calls)
        expect(args).toContain(PRINT_TEST)
      expect(gate.lines.join('\n')).toMatch(/prepush: green — \d+ tests of the session selection ran; the full suite is CI's, and the merge waits for its green run; the push may go\./)
    }
  })
})

describe('a gate run carries its tree and verdict, and a green tree is not gated twice', () => {
  const TREE = 'd'.repeat(40)

  function parts(recorded: readonly unknown[], gate: Suite & { lines: string[] }): PrepushParts {
    return {
      argv: [ROUND_FLAG, ROUND],
      git: branch,
      ci: new InMemoryCi({ runsOnMain: [] }),
      cruise: () => GRAPH,
      card: () => null,
      testText: () => '',
      exists: () => false,
      lint: () => { throw new Error('no file to lint') },
      suite: { vitest: gate.vitest, liveness: gate.liveness, queue: gate.queue },
      log: gate.log,
      root: path.join(REPO_ROOT, 'no-such-tree'),
      bus: NO_BUS,
      busPath: path.join(REPO_ROOT, 'no-such-tree', 'bus.db'),
      tree: () => TREE,
      recordedGreen: tree => greenOnTree(recorded, tree),
    }
  }

  function recordedPayloads(lines: readonly string[]): unknown[] {
    return lines.filter(line => line.includes('gate.run not recorded')).map(line => JSON.parse(line.slice(line.indexOf('{'))) as unknown)
  }

  function failing(file: string): VitestRun {
    return {
      status: 1,
      error: null,
      report: { testResults: [{ name: path.join(REPO_ROOT, file), status: 'failed', assertionResults: [{ ancestorTitles: [], title: 'fails', status: 'failed', failureMessages: ['expected green'] }] }] },
    }
  }

  it('a green run records the tree hash and its verdict, and the next prepush on the same tree pushes without running the gate', async () => {
    const first = suite()
    expect(await prepush(parts([], first))).toBe(0)
    expect(first.vitest).toHaveBeenCalledTimes(1)
    const recorded = recordedPayloads(first.lines)
    expect(recorded).toEqual([expect.objectContaining({ tree: TREE, verdict: 'green' })])

    const again = suite()
    expect(await prepush(parts(recorded, again))).toBe(0)
    expect(again.vitest).not.toHaveBeenCalled()
    expect(again.lines).toContain(recordedGreenLine(TREE))
  })

  it('a red run records its verdict red on the tree, and the next prepush on the same tree runs the gate again', async () => {
    const first = suite()
    first.vitest = vi.fn(() => failing(PRINT_TEST))
    expect(await prepush(parts([], first))).not.toBe(0)
    const recorded = recordedPayloads(first.lines)
    expect(recorded).toEqual([expect.objectContaining({ tree: TREE, verdict: 'red' })])

    const again = suite()
    expect(await prepush(parts(recorded, again))).toBe(0)
    expect(again.vitest).toHaveBeenCalledTimes(1)
    expect(again.lines).not.toContain(recordedGreenLine(TREE))
  })
})

describe('the gate answer round runs only the layers its change reaches', () => {
  it('a round whose change belongs to no layer runs no full suite and never takes the quality lock', async () => {
    const round = suite()
    expect(await testStep(selection([NO_LAYER]), round)).toBe(0)
    expect(round.vitest).not.toHaveBeenCalled()
    expect(round.queue).not.toHaveBeenCalled()
    expect(round.lines.join('\n')).toMatch(/0 tests of the session selection ran; the full suite is CI's/)
  })

  it('a round that CI runs in full for one path still runs the tests the rest of its change reaches, outside the lock', async () => {
    expect(selection([NO_LAYER, PRINT]).run).toEqual({ kind: 'layers', layers: ['notes'], tests: [PRINT_TEST] })
    const round = suite()
    expect(await testStep(selection([NO_LAYER, PRINT]), round)).toBe(0)
    expect(round.queue).not.toHaveBeenCalled()
    expect(vi.mocked(round.vitest).mock.calls[0]![0]).toContain(PRINT_TEST)
  })

  it('a path CI runs in full still runs the tests that import it', () => {
    const infra = 'scripts/ci/gate.ts'
    const graph: Graph = new Map([[infra, []], ['scripts/tests/ci/gate.test.ts', [infra]]])
    expect(selectRun([infra], graph, () => '').kind).toBe('full')
    expect(selection([infra], null, graph).run).toEqual({ kind: 'layers', layers: [], tests: ['scripts/tests/ci/gate.test.ts'] })
  })

  it('a round that CI would run in full still runs the tests and layers the card names in its Runs', async () => {
    const card = selection([NO_LAYER], { layers: ['parse'], paths: [PARSE_TEST], tests: [PARSE_TEST] })
    expect(card.run).toEqual({ kind: 'layers', layers: ['parse'], tests: [PARSE_TEST] })
    const round = suite()
    expect(await testStep(card, round)).toBe(0)
    expect(round.queue).not.toHaveBeenCalled()
    expect(vi.mocked(round.vitest).mock.calls[0]![0]).toContain(PARSE_TEST)
  })
})

interface Round { card: number, commit: string, changed: string[], witnesses: string[] }

const TODAYS_ROUNDS: readonly Round[] = [
  { card: 2508, commit: '5e80c64c', changed: ['.changeset/answer-touches-at-the-edit.md'], witnesses: ['scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'] },
  { card: 2517, commit: '984da46d', changed: ['.changeset/fast-lane-reading.md', 'scripts/nodes/merge/merge-candidates.ts', 'scripts/supervisor/composition.ts', 'scripts/tests/window/fast-lane.test.ts', 'scripts/window/window-prs.ts', 'src/card/risk.ts'], witnesses: ['scripts/tests/window/fast-lane.test.ts'] },
]
const RECORDED_ROUND_SECONDS = { lowest: 1004, highest: 2005 }
const SIZES: readonly (string | undefined)[] = ['XS', 'S', 'M', 'L', undefined]
const CASES = TODAYS_ROUNDS.flatMap(round => SIZES.map(size => ({ ...round, size, label: size ?? 'unsized' })))

const WEIGHTS = readTestWeights()
const MEASURED_TESTS = Object.keys(WEIGHTS)
const MAP: LayerMap = { files: {}, folders: {} }
const HEAD = 'e'.repeat(40)
const BEFORE_THE_ROUND = 'scripts/core/changed-before-the-round.ts'
const BEFORE_THE_ROUND_TEST = 'scripts/tests/core/changed-before-the-round.test.ts'

const roots: string[] = []
afterAll(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })))

function roundGraph(round: Round): Graph {
  const subject = round.changed.find(file => !file.endsWith('.test.ts'))!
  const tests = [...new Set([...MEASURED_TESTS, ...round.witnesses])].filter(test => test !== BEFORE_THE_ROUND_TEST)
  return new Map<string, string[]>([
    ...round.changed.filter(file => !tests.includes(file)).map((file): [string, string[]] => [file, []]),
    [BEFORE_THE_ROUND, []],
    [BEFORE_THE_ROUND_TEST, [BEFORE_THE_ROUND]],
    ...tests.map((test): [string, string[]] => [test, [subject]]),
  ])
}

function passingAll(args: readonly string[]): VitestRun {
  const testResults = testFilesOf(args).map(file => ({ name: path.join(REPO_ROOT, file), status: 'passed', assertionResults: [{ ancestorTitles: [], title: 'passes', status: 'passed', failureMessages: [] }] }))
  return { status: 0, error: null, report: { testResults } }
}

function testFilesOf(args: readonly string[]): string[] {
  return args.filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))
}

function roundParts(round: Round, size: string | undefined, lines: string[]): PrepushParts {
  const root = mkdtempSync(path.join(tmpdir(), 'round-gate-budget-'))
  roots.push(root)
  const answers = new Map<string, string>([
    ['status --porcelain', ` M ${round.changed[0]}`],
    ['rev-list --count HEAD --not --remotes=origin', '1'],
    [[...CI_DIFF, round.commit].join(' '), `${round.changed.join('\0')}\0`],
    ['ls-files --others --exclude-standard -z', ''],
    ['rev-parse HEAD', `${HEAD}\n`],
  ])
  const git = (args: readonly string[]): string => {
    const answer = answers.get(args.join(' '))
    if (answer === undefined)
      throw new Error(`unexpected git ${args.join(' ')}`)
    return answer
  }
  const card: BranchCard = { kind: 'card', card: round.card, touches: [...round.changed, BEFORE_THE_ROUND], reading: { layers: [], paths: [], tests: [] }, witnesses: round.witnesses, ...(size === undefined ? {} : { size }) }
  return {
    argv: [ROUND_FLAG, round.commit],
    git,
    ci: { successfulRunsOnMain: () => { throw new Error('a round reads no CI runs') } },
    cruise: () => roundGraph(round),
    card: () => card,
    testText: () => '',
    exists: () => false,
    lint: () => { throw new Error('no file to lint') },
    suite: { vitest: vi.fn(passingAll), liveness: () => [], queue: vi.fn(async (step: () => Promise<number>) => step()) },
    log: line => lines.push(line),
    root,
    bus: NO_BUS,
    busPath: path.join(root, 'missing.db'),
    map: MAP,
  }
}

function plannedSeconds(tests: readonly string[]): number {
  return Math.round(tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0) * 10) / 10
}

describe('an answer round gate, run through prepush, gets the same budget as the session gate of its card', () => {
  it.each(CASES)('the round of #$card as a $label card runs its own changes and witnesses within the budget of its size', async (round) => {
    const lines: string[] = []
    const parts = roundParts(round, round.size, lines)
    expect(await prepush(parts)).toBe(0)
    const ran = testFilesOf(vi.mocked(parts.suite.vitest).mock.calls[0]![0])
    expect(ran.length).toBeGreaterThan(round.witnesses.length)
    expect(ran).toEqual(expect.arrayContaining(round.witnesses))
    expect(ran).not.toContain(BEFORE_THE_ROUND_TEST)
    expect(ran).toEqual(expect.arrayContaining([...SEAL_TESTS]))
    const chargedSeconds = plannedSeconds(ran.filter(test => !isSeal(test)))
    expect(chargedSeconds).toBeLessThanOrEqual(budgetOf(round.size))
    expect(chargedSeconds).toBeLessThan(RECORDED_ROUND_SECONDS.lowest)
    const output = lines.join('\n')
    expect(output).toContain(`prepush: the diff from the head the round started on`)
    expect(output).toContain(`the ${round.label} card's gate is planned at`)
    expect(output).toContain(`of its ${budgetOf(round.size)} s budget`)
    expect(output).toMatch(/test files over it are left to CI/)
    expect(vi.mocked(parts.suite.queue)).not.toHaveBeenCalled()
  })
})
