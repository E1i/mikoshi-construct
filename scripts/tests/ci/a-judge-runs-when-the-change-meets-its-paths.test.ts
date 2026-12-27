import type { Graph, Judges } from '../../ci/layers.js'
import type { GateWidth, SessionCard, SessionLists } from '../../ci/prepush.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { isTest, NO_BASE, repositoryTests, SEAL_TESTS, windowGate } from '../../ci/layers.js'
import { gateSelection, skippedLines } from '../../ci/prepush.js'
import { EVERYTHING, meets } from '../../ci/repository-paths.js'
import { budgetOf, cruise, readTest, readTestWeights, windowGatePlan, windowPlan } from '../../ci/select.js'
import { weightOf } from '../../ci/shard.js'
import { InMemoryCi } from '../../ports/ci-reading.js'

const SIZES = ['XS', 'S', 'M', 'L'] as const
const WIDTHS: readonly GateWidth[] = ['narrow', 'tier', 'closure']
const WEIGHTS = readTestWeights()
const LISTS: SessionLists = { failing: [], slow: [], weights: () => WEIGHTS }
const WITHOUT_WEIGHTS: SessionLists = { ...LISTS, weights: () => ({}) }
const NEW_TEST = 'scripts/tests/nodes/merge/a-new-mutations.test.ts'
const EVERY_ROOT = 'scripts/tests/contract/every-root-is-declared.test.ts'
const INIT_HARNESS = 'tests/init-harness.test.ts'
const BASE = 'f'.repeat(40)
const SCAN_TIMEOUT = 180_000
const GATES_TIMEOUT = 120_000

let graph: Graph
let judges: Judges

beforeAll(() => {
  graph = new Map([...cruise(), [NEW_TEST, []]])
  judges = repositoryTests(graph, textOf)
}, SCAN_TIMEOUT)

const texts = new Map([[NEW_TEST, '']])

function textOf(file: string): string {
  const text = texts.get(file) ?? readTest(file)
  texts.set(file, text)
  return text
}

function cardOf(size: string, witnesses: readonly string[] = []): SessionCard {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: [...witnesses], touches: [], size }
}

function windowGit(changed: readonly string[]): (args: readonly string[]) => string {
  return (args) => {
    if (args[0] === 'diff')
      return `${changed.join('\n')}\n`
    return args[0] === 'ls-files' ? '' : `${BASE}\n`
  }
}

function windowPlanOf(changed: readonly string[], size: string, weights = WEIGHTS): ReturnType<typeof windowGatePlan> {
  return windowGatePlan(windowGit(changed), new InMemoryCi({ runsOnMain: [] }), () => graph, textOf, { size, witnesses: [] }, weights)
}

function judgesIn(tests: readonly string[]): string[] {
  return tests.filter(test => judges.has(test)).sort()
}

function secondsOf(tests: readonly string[]): number {
  return Math.round(tests.reduce((sum, test) => sum + weightOf(test, WEIGHTS), 0) * 10) / 10
}

describe('a judge runs when the change meets its paths', () => {
  it('a card that only adds a test pulls no judge that does not read it', () => {
    const met = [...judges].filter(([, reads]) => meets([NEW_TEST], reads)).map(([test]) => test).sort()
    expect(met.length).toBeGreaterThan(0)
    expect(met.length).toBeLessThan(judges.size / 2)
    for (const size of SIZES) {
      for (const width of WIDTHS) {
        const { run, skipped } = gateSelection([NEW_TEST], graph, cardOf(size), textOf, undefined, WITHOUT_WEIGHTS, NO_BASE, width)
        expect(judgesIn([...run.tests, ...(skipped?.budget?.trimmed ?? [])]), `${width} ${size}`).toEqual(met)
      }
      const plan = windowPlanOf([NEW_TEST], size, {})
      expect(judgesIn([...plan.run.tests, ...plan.budget.trimmed]), `window ${size}`).toEqual(met)
    }
    expect(judgesIn(gateSelection([NEW_TEST], graph, null, textOf, undefined, WITHOUT_WEIGHTS).run.tests)).toEqual(met)
  }, GATES_TIMEOUT)

  it('a new root file selects every-root-is-declared and an edit of a template selects init-harness at every card size', () => {
    expect(judges.get(EVERY_ROOT)).toEqual(['scripts/**/*-root.ts', 'src/**/*-root.ts'])
    expect(judges.get(INIT_HARNESS)).toEqual(['templates'])
    for (const [changed, judge, other] of [['scripts/cli/a-new-root.ts', EVERY_ROOT, INIT_HARNESS], ['templates/base/architecture/principles.md', INIT_HARNESS, EVERY_ROOT]] as const) {
      const expectOnly = (tests: readonly string[], gate: string): void => {
        expect(tests, `${gate} ${changed}`).toContain(judge)
        expect(tests, `${gate} ${changed}`).not.toContain(other)
      }
      expectOnly(gateSelection([changed], graph, cardOf('M'), textOf, undefined, LISTS, NO_BASE, 'closure').run.tests, 'closure, which has no budget')
      const windowRun = windowGate([changed], graph, textOf)
      for (const size of SIZES) {
        for (const width of ['narrow', 'tier'] as const)
          expectOnly(gateSelection([changed], graph, cardOf(size), textOf, undefined, LISTS, NO_BASE, width).run.tests, `${width} ${size}`)
        expectOnly(windowPlan(windowRun, [changed], graph, { size, witnesses: [] }, WEIGHTS, undefined, judges).run.tests, `window ${size}`)
      }
    }
  }, GATES_TIMEOUT)

  it('the plan of the check stays inside the budget of the card size and names every test it leaves to CI', () => {
    for (const changed of [NEW_TEST, 'scripts/nodes/merge/merge-executor.ts', 'templates/base/architecture/principles.md']) {
      const windowRun = windowGate([changed], graph, textOf)
      for (const size of SIZES) {
        const { run: whole } = gateSelection([changed], graph, cardOf(size), textOf, undefined, { ...LISTS, weights: () => Object.fromEntries([...graph.keys()].map(file => [file, 0.01])) }, NO_BASE, 'tier')
        const { run, skipped } = gateSelection([changed], graph, cardOf(size), textOf, undefined, LISTS, NO_BASE, 'tier')
        const { trimmed, seconds } = skipped!.budget!
        expect(secondsOf(run.tests), `${size} ${changed}`).toBeLessThanOrEqual(budgetOf(size))
        expect(seconds).toBeCloseTo(secondsOf(run.tests), 0)
        expect(run.tests).toEqual(expect.arrayContaining([...SEAL_TESTS]))
        expect([...run.tests, ...trimmed].sort()).toEqual(whole.tests)
        expect(trimmed.length).toBeGreaterThan(0)
        const said = skippedLines(skipped).join('\n')
        expect(trimmed.filter(test => !said.includes(test))).toEqual([])
        const plan = windowPlan(windowRun, [changed], graph, { size, witnesses: [] }, WEIGHTS, undefined, judges)
        expect(secondsOf(plan.run.tests), `window ${size} ${changed}`).toBeLessThanOrEqual(budgetOf(size))
        const witnesses = [...graph.keys()].filter(isTest)
        expect(secondsOf(witnesses)).toBeGreaterThan(budgetOf(size))
        const { run: witnessed, skipped: left } = gateSelection([changed], graph, cardOf(size, witnesses), textOf, undefined, LISTS, NO_BASE, 'tier')
        expect(secondsOf(witnessed.tests), `witnesses ${size} ${changed}`).toBeLessThanOrEqual(budgetOf(size))
        expect([...witnessed.tests, ...left!.budget!.trimmed].sort()).toEqual([...witnesses].sort())
      }
    }
  }, GATES_TIMEOUT)

  it('a test on the fake bus that reads code or a schema in order to run is no judge', () => {
    for (const test of ['scripts/tests/bus/review-queue.test.ts', 'scripts/tests/bus/bus-fake-conformance.test.ts']) {
      expect(isTest(test) && graph.has(test)).toBe(true)
      expect(judges.has(test), test).toBe(false)
    }
    expect(judges.get('scripts/tests/bus/projection-writes.test.ts')).toEqual([EVERYTHING])
    expect(judges.get('tests/always-on-budget.test.ts')).toEqual(['.claude/rules', 'AGENTS.md', 'CLAUDE.md', 'architecture/window-core.md', 'architecture/window.md'])
    expect(judges.get('tests/window-core-hook.test.ts')).toEqual(['architecture/window-core.md', 'architecture/window.md'])
  })

  it('a read whose path cannot be computed makes the test read everything', () => {
    const prelude = `import { execFileSync } from 'node:child_process'\nimport { readFileSync } from 'node:fs'\nimport path from 'node:path'\nconst ROOT = path.resolve(import.meta.dirname, '..')\nconst name = String(Date.now())\n`
    const samples: Record<string, { body: string, reads: readonly string[] | undefined }> = {
      'tests/computed.test.ts': { body: `readFileSync(path.join(ROOT, name))`, reads: [EVERYTHING] },
      'tests/listed.test.ts': { body: `execFileSync('git', ['ls-files'], { cwd: ROOT })`, reads: [EVERYTHING] },
      'tests/computed-beside-a-known-one.test.ts': { body: `readFileSync(path.join(ROOT, 'docs/a.md'))\nreadFileSync(path.join(ROOT, name))`, reads: [EVERYTHING] },
      'tests/known-start.test.ts': { body: `readFileSync(path.join(ROOT, 'docs', name, 'a.md'))`, reads: ['docs'] },
      'tests/no-read.test.ts': { body: `path.join(ROOT, name)`, reads: undefined },
    }
    const sampled: Graph = new Map(Object.keys(samples).map((test): [string, string[]] => [test, []]))
    const found = repositoryTests(sampled, test => `${prelude}${samples[test]?.body ?? ''}\n`)
    for (const [test, { reads }] of Object.entries(samples))
      expect(found.get(test), test).toEqual(reads)
    expect(gateSelection(['LICENSE'], sampled, cardOf('S'), test => `${prelude}${samples[test]?.body ?? ''}\n`, { files: {}, folders: {} }, WITHOUT_WEIGHTS, NO_BASE, 'tier').run.tests).toEqual(['tests/computed-beside-a-known-one.test.ts', 'tests/computed.test.ts', 'tests/listed.test.ts'])
  })
})
