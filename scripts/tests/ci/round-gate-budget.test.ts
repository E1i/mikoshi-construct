import type { Graph } from '../../ci/layers.js'
import type { BranchCard, PrepushParts } from '../../ci/prepush.js'
import type { VitestRun } from '../../ci/test-command.js'
import type { LayerMap } from '../../core/layer-map.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { CI_DIFF, prepush, ROUND_FLAG } from '../../ci/prepush.js'
import { budgetOf, readTestWeights, SIZE_BUDGET_SECONDS, UNSIZED_BUDGET_SECONDS } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'

interface Round { card: number, commit: string, changed: string[], witnesses: string[] }

const TODAYS_ROUNDS: readonly Round[] = [
  { card: 2508, commit: '5e80c64c', changed: ['.changeset/answer-touches-at-the-edit.md'], witnesses: ['scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'] },
  { card: 2517, commit: '984da46d', changed: ['.changeset/fast-lane-reading.md', 'scripts/nodes/merge/merge-candidates.ts', 'scripts/supervisor/composition.ts', 'scripts/tests/window/fast-lane.test.ts', 'scripts/window/window-prs.ts', 'src/card/risk.ts'], witnesses: ['scripts/tests/window/fast-lane.test.ts'] },
  { card: 2542, commit: '1646a08b', changed: ['contract/ratchet.json'], witnesses: ['scripts/tests/bus/replay-after-archive.test.ts'] },
]
const RECORDED_ROUND_SECONDS = { lowest: 1004, highest: 2005 }
const SIZES: readonly (string | undefined)[] = ['XS', 'S', 'M', 'L', undefined]
const CASES = TODAYS_ROUNDS.flatMap(round => SIZES.map(size => ({ ...round, size, label: size ?? 'unsized' })))

const WEIGHTS = readTestWeights()
const MEASURED_TESTS = Object.keys(WEIGHTS)
const MAP: LayerMap = { files: {}, folders: {} }
const HEAD = 'e'.repeat(40)
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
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

function passing(args: readonly string[]): VitestRun {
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
    suite: { vitest: vi.fn(passing), liveness: () => [], queue: vi.fn(async (step: () => Promise<number>) => step()) },
    log: line => lines.push(line),
    root,
    busPath: path.join(root, 'missing.db'),
    map: MAP,
  }
}

function plannedSeconds(tests: readonly string[]): number {
  return tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0)
}

describe('an answer round gate gets the same budget as the session gate of its card', () => {
  it('every size has its budget: XS and S 300 s, M 480 s, L 720 s, and a card whose size is unread the largest', () => {
    expect(SIZES.map(budgetOf)).toEqual([300, 300, 480, 720, 720])
    expect(UNSIZED_BUDGET_SECONDS).toBe(SIZE_BUDGET_SECONDS.L)
  })

  it('today\'s recorded round gates ran past every size budget', () => {
    expect(RECORDED_ROUND_SECONDS.lowest).toBeGreaterThan(Math.max(...Object.values(SIZE_BUDGET_SECONDS)))
    expect(RECORDED_ROUND_SECONDS.highest).toBeGreaterThanOrEqual(RECORDED_ROUND_SECONDS.lowest)
  })

  it.each(CASES)('the round of #$card as a $label card runs its own changes and witnesses within the budget of its size', async (round) => {
    const lines: string[] = []
    const parts = roundParts(round, round.size, lines)
    expect(await prepush(parts)).toBe(0)
    const ran = testFilesOf(vi.mocked(parts.suite.vitest).mock.calls[0]![0])
    expect(ran.length).toBeGreaterThan(round.witnesses.length)
    expect(ran).toEqual(expect.arrayContaining(round.witnesses))
    expect(ran).not.toContain(BEFORE_THE_ROUND_TEST)
    expect(plannedSeconds(ran)).toBeLessThanOrEqual(budgetOf(round.size))
    expect(plannedSeconds(ran)).toBeLessThan(RECORDED_ROUND_SECONDS.lowest)
    const output = lines.join('\n')
    expect(output).toContain(`prepush: the diff from the head the round started on`)
    expect(output).toContain(`the ${round.label} card's gate is planned at`)
    expect(output).toContain(`of its ${budgetOf(round.size)} s budget`)
    expect(output).toMatch(/test files over it are left to CI/)
    expect(vi.mocked(parts.suite.queue)).not.toHaveBeenCalled()
  })
})
