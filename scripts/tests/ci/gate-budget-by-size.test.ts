import type { Graph } from '../../ci/layers.js'
import type { LayerMap } from '../../core/layer-map.js'
import { describe, expect, it } from 'vitest'
import { narrowRun } from '../../ci/layers.js'
import { budgetLine, budgetOf, budgetPlan, readTestWeights, SESSION_BUDGET_SECONDS, SIZE_BUDGET_SECONDS, UNREAD_WINDOW_CARD, windowGatePlan, windowLines, windowPlan } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'
import { InMemoryCi } from '../../ports/ci-reading.js'

interface Fixture { card: number, changed: string[], witnesses: string[] }

const MERGED_CARDS: readonly Fixture[] = [
  { card: 2508, changed: ['.changeset/answer-touches-at-the-edit.md', 'contract/module-files.json', 'contract/ratchet.json', 'scripts/nodes/answer/answer-executor.ts', 'scripts/nodes/answer/answerer.ts', 'scripts/nodes/answer/stream-edits.ts', 'scripts/tests/ci/prepush-session-selection.test.ts', 'scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'], witnesses: ['scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts'] },
  { card: 2542, changed: ['contract/factory.json', 'contract/module-files.json', 'contract/ratchet.json', 'scripts/core/archive.ts', 'scripts/core/report.ts', 'scripts/tests/bus/replay-after-archive.test.ts'], witnesses: ['scripts/tests/bus/replay-after-archive.test.ts'] },
]
const SIZED = ['M', 'L'] as const
const CASES = MERGED_CARDS.flatMap(fixture => SIZED.map(size => ({ ...fixture, size })))

const WEIGHTS = readTestWeights()
const MEASURED_TESTS = Object.keys(WEIGHTS)
const MAP: LayerMap = { files: {}, folders: {} }
const NO_TEXT = (): string => ''
const BASE = 'f'.repeat(40)

function everyTestReaches(fixture: Fixture): Graph {
  const subject = fixture.changed.find(file => !file.endsWith('.test.ts') && !file.endsWith('.md'))!
  const tests = [...new Set([...MEASURED_TESTS, ...fixture.witnesses])]
  return new Map<string, string[]>([
    ...fixture.changed.filter(file => !tests.includes(file)).map((file): [string, string[]] => [file, []]),
    ...tests.map((test): [string, string[]] => [test, [subject]]),
  ])
}

function plannedSeconds(tests: readonly string[]): number {
  return Math.round(tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0) * 10) / 10
}

function windowGit(fixture: Fixture): (args: readonly string[]) => string {
  const answers = new Map<string, string>([
    [`diff --name-only ${BASE}`, `${fixture.changed.join('\n')}\n`],
    ['ls-files --others --exclude-standard', ''],
  ])
  return (args) => {
    if (args.at(-1) === 'origin/main' || args.at(-1) === 'origin/main^{commit}')
      return `${BASE}\n`
    const answer = answers.get(args.join(' '))
    if (answer === undefined)
      throw new Error(`unexpected git ${args.join(' ')}`)
    return answer
  }
}

describe('the gate budget holds for every size, M and L too', () => {
  it('an M card has 480 s and an L card 720 s, more than an S card', () => {
    expect(budgetOf('M')).toBe(480)
    expect(budgetOf('L')).toBe(720)
    expect(SIZE_BUDGET_SECONDS.S).toBe(SESSION_BUDGET_SECONDS)
  })

  it.each(CASES)('the session planner of #$card as an $size card keeps it within its budget, witnesses kept', ({ size, ...fixture }) => {
    const graph = everyTestReaches(fixture)
    const tests = [...graph.keys()].filter(file => file.endsWith('.test.ts'))
    expect(plannedSeconds(tests)).toBeGreaterThan(budgetOf(size))
    const plan = budgetPlan(tests, fixture.witnesses, narrowRun(fixture.changed, graph, MAP).tests, WEIGHTS, budgetOf(size))
    expect(plannedSeconds(plan.kept)).toBeLessThanOrEqual(budgetOf(size))
    expect(plan.kept).toEqual(expect.arrayContaining(fixture.witnesses))
    expect(plan.seconds).toBeGreaterThan(SESSION_BUDGET_SECONDS)
    expect(plan.trimmed.length).toBeGreaterThan(0)
  })

  it.each(CASES)('the window gate of #$card as an $size card is planned within its budget, witnesses kept', ({ size, ...fixture }) => {
    const graph = everyTestReaches(fixture)
    const plan = windowGatePlan(windowGit(fixture), new InMemoryCi({ runsOnMain: [] }), () => graph, NO_TEXT, { size, witnesses: fixture.witnesses }, WEIGHTS)
    expect(plannedSeconds(plan.run.tests)).toBeLessThanOrEqual(budgetOf(size))
    expect(plan.run.tests).toEqual(expect.arrayContaining(fixture.witnesses))
    expect(plan.budget).toMatchObject({ limit: budgetOf(size), size })
    expect(plan.budget.trimmed.length).toBeGreaterThan(0)
    expect(windowLines(plan.run)).toContain('vitest run')
  })

  it('a window gate CI would run in full plans the direct importers and the witnesses, never the full suite', () => {
    const changed = ['package.json', 'scripts/ci/gate.ts']
    const graph: Graph = new Map([['scripts/ci/gate.ts', []], ['scripts/tests/ci/gate.test.ts', ['scripts/ci/gate.ts']], ['scripts/tests/w.test.ts', []], ['scripts/tests/far.test.ts', []]])
    const plan = windowPlan({ kind: 'full', why: 'a root config' }, changed, graph, { size: 'M', witnesses: ['scripts/tests/w.test.ts'] }, {}, MAP)
    expect(plan.run.kind).toBe('layers')
    expect(plan.run.tests).toEqual(['scripts/tests/ci/gate.test.ts', 'scripts/tests/w.test.ts'])
    expect(plan.run.tests).not.toContain('scripts/tests/far.test.ts')
    expect(windowLines({ kind: 'layers', layers: [], tests: [] })).toContain('no test file')
  })

  it('a layered window gate keeps its layer selection, and the trim prefers the direct importers of the change', () => {
    const direct = 'scripts/tests/ci/gate.test.ts'
    const far = ['scripts/tests/bus/far-a.test.ts', 'scripts/tests/bus/far-b.test.ts']
    const graph: Graph = new Map([['scripts/ci/gate.ts', []], ['scripts/ci/user.ts', ['scripts/ci/gate.ts']], [direct, ['scripts/ci/gate.ts']], ...far.map((test): [string, string[]] => [test, ['scripts/ci/user.ts']])])
    const layered = { kind: 'layers' as const, layers: ['ci'], tests: [direct, ...far] }
    const wide = windowPlan(layered, ['scripts/ci/gate.ts'], graph, { size: 'L', witnesses: [] }, { [direct]: 100, [far[0]!]: 100, [far[1]!]: 100 }, MAP)
    expect(wide.run).toEqual({ kind: 'layers', layers: ['ci'], tests: [...far, direct].sort() })
    const tight = windowPlan(layered, ['scripts/ci/gate.ts'], graph, { size: 'M', witnesses: [] }, { [direct]: 400, [far[0]!]: 300, [far[1]!]: 300 }, MAP)
    expect(tight.run.tests).toEqual([direct])
    expect(tight.budget.trimmed).toEqual(far)
  })

  it('a window gate whose card is not read is planned at the largest budget, never the full suite', () => {
    const fixture = MERGED_CARDS[1]!
    const graph = everyTestReaches(fixture)
    const plan = windowGatePlan(windowGit(fixture), new InMemoryCi({ runsOnMain: [] }), () => graph, NO_TEXT, UNREAD_WINDOW_CARD, WEIGHTS)
    expect(plan.budget.limit).toBe(SIZE_BUDGET_SECONDS.L)
    expect(plan.budget.size).toBeUndefined()
    expect(plannedSeconds(plan.run.tests)).toBeLessThanOrEqual(SIZE_BUDGET_SECONDS.L!)
    expect(plan.run.kind).toBe('layers')
  })

  it('the window budget line names the size, the plan and every test file left to CI', () => {
    expect(budgetLine('window', { trimmed: ['x.test.ts'], seconds: 470.2, limit: 480, size: 'M' })).toBe('window: the M card\'s gate is planned at 470.2 s of its 480 s budget by the measured test weights, the card\'s witnesses kept; 1 test files over it are left to CI: x.test.ts')
  })
})
