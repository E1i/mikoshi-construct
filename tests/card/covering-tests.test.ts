import type { RepositoryFacts } from '../../src/commands/intake/facts.js'
import { describe, expect, it } from 'vitest'
import { isTest as layersIsTest } from '../../scripts/ci/layers.js'
import { isTest, pathsIn, pathsOutside, runsCover, withinTouches } from '../../scripts/policy/touch-scope.js'
import { coveringTests, importersOf, PACKAGE_SCRIPT_READERS, RISK_RULE, RISK_RULE_READERS, runsLine, SCANNED_TREES, TestCoverage } from '../../src/card/covering-tests.js'
import { COVERING_REASON, layerMasksOf, runsOf, touchesWithoutRuns } from '../../src/card/grammar.js'
import { checkDraft } from '../../src/commands/intake/check.js'

const FILES: Record<string, string> = {
  'src/card/risk.ts': 'export const RISK = 1\n',
  'src/commands/intake/confirm.ts': 'import {\n  RISK,\n} from \'../../card/risk.js\'\n',
  'src/commands/intake/index.ts': 'export { confirm } from \'./confirm.js\'\n',
  'src/other.ts': 'export const OTHER = 1\n',
  'tests/intake.test.ts': 'import { runIntake } from \'../src/commands/intake/index.js\'\n',
  'tests/lazy.test.ts': 'const loaded = await import(\'../src/card/risk.js\')\n',
  'tests/other.test.ts': 'import { OTHER } from \'../src/other.js\'\n',
  'tests/helper.ts': 'import { RISK } from \'../src/card/risk.js\'\n',
  'tests/through-helper.test.ts': 'import \'./helper.js\'\n',
  'tests/contributing-scripts.test.ts': 'export {}\n',
  'tests/harness-membership.test.ts': 'export {}\n',
  'docs/guide.md': 'from \'../src/card/risk.js\'\n',
}

function covering(touches: string[]): string[] {
  const files = Object.keys(FILES)
  const read = (file: string): string | null => FILES[file] ?? null
  return coveringTests(touches, files, importersOf(files, read), read)
}

describe('the tests that cover a touched file', () => {
  it('a test reaches a touched file through any chain of imports, static, re-exported or dynamic', () => {
    expect(covering(['src/card/risk.ts'])).toEqual(['tests/intake.test.ts', 'tests/lazy.test.ts', 'tests/through-helper.test.ts'])
  })

  it('a test that imports nothing the touches reach does not cover them', () => {
    expect(covering(['src/other.ts'])).toEqual(['tests/other.test.ts'])
  })

  it('a mask covers every file under it', () => {
    expect(covering(['src/commands/**'])).toEqual(['tests/intake.test.ts'])
  })

  it('a test that scans a touched tree, or spawns a touched script by name, covers it', () => {
    const files: Record<string, string> = {
      'scripts/nodes/launch/tree-pr.ts': 'export {}\n',
      'tests/decisions-read-through-reader.test.ts': 'readdirSync(root)\n',
      'scripts/tests/shift/spawned.test.ts': 'spawnSync(\'tsx\', [\'scripts/nodes/launch/tree-pr.ts\'])\n',
      'scripts/tests/shift/unrelated.test.ts': 'export {}\n',
    }
    const read = (file: string): string | null => files[file] ?? null
    const list = Object.keys(files)
    expect(coveringTests(['scripts/nodes/launch/tree-pr.ts'], list, importersOf(list, read), read)).toEqual(['scripts/tests/shift/spawned.test.ts', 'tests/decisions-read-through-reader.test.ts'])
  })

  it('a test that reads a touched file by path covers it', () => {
    const files: Record<string, string> = {
      'eslint.config.mjs': 'export default []\n',
      'scripts/ci/gate.yaml': 'steps: []\n',
      'scripts/tests/lint/policy.test.ts': 'const eslint = new ESLint({ cwd: process.cwd() })\n',
      'tests/config-resolved.test.ts': 'await eslint.calculateConfigForFile(path.join(root, \'src/a.ts\'))\n',
      'scripts/tests/ci/gate.test.ts': 'readFileSync(path.join(root, \'scripts\', \'ci\', \'gate.yaml\'), \'utf8\')\n',
      'scripts/tests/ci/unrelated.test.ts': 'export {}\n',
    }
    const read = (file: string): string | null => files[file] ?? null
    const list = Object.keys(files)
    expect(coveringTests(['eslint.config.mjs'], list, importersOf(list, read), read)).toEqual(['scripts/tests/lint/policy.test.ts', 'tests/config-resolved.test.ts'])
    expect(coveringTests(['scripts/ci/gate.yaml'], list, importersOf(list, read), read)).toEqual(['scripts/tests/ci/gate.test.ts'])
  })

  it('the paths a question names that the touches and creates leave out', () => {
    const named = pathsIn('may I change scripts/tests/lint/policy.test.ts, src/a.ts and eslint.config.mjs? see src/a.ts.')
    expect(named).toEqual(['scripts/tests/lint/policy.test.ts', 'src/a.ts', 'eslint.config.mjs'])
    expect(pathsOutside(['src/**'], ['eslint.config.mjs'], named)).toEqual(['scripts/tests/lint/policy.test.ts'])
  })

  it('a test reaches a touched file through vi.mock, require or a re-export split over lines', () => {
    const files: Record<string, string> = {
      'src/x.ts': 'export const X = 1\n',
      'tests/mocked.test.ts': 'vi.mock(\'../src/x.js\')\n',
      'tests/required.test.ts': 'const x = require(\'../src/x.js\')\n',
      'tests/barrel.ts': 'export {\n  X,\n}\n  from \'../src/x.js\'\n',
      'tests/barrel.test.ts': 'import \'./barrel.js\'\n',
    }
    const read = (file: string): string | null => files[file] ?? null
    const list = Object.keys(files)
    expect(coveringTests(['src/x.ts'], list, importersOf(list, read), read)).toEqual(['tests/barrel.test.ts', 'tests/mocked.test.ts', 'tests/required.test.ts'])
  })

  it('package.json is covered by the readers of its scripts', () => {
    expect(covering(['package.json'])).toEqual(PACKAGE_SCRIPT_READERS)
  })

  it('a change to src/card/risk.ts covers the morse rule fixtures through the morse cli and rules tests', () => {
    const files: Record<string, string> = {
      [RISK_RULE]: 'export const RISK = 1\n',
      'scripts/tests/morse/cli.test.ts': 'execFileSync(TSX, [CLI])\n',
      'scripts/tests/morse/rules.test.ts': 'export {}\n',
      'scripts/tests/morse/diff.test.ts': 'export {}\n',
    }
    const read = (file: string): string | null => files[file] ?? null
    const list = Object.keys(files)
    expect(coveringTests([RISK_RULE], list, importersOf(list, read), read)).toEqual(RISK_RULE_READERS)
    expect(coveringTests(['src/card/**'], list, importersOf(list, read), read)).toEqual(RISK_RULE_READERS)
  })

  it('a touched test helper is covered by the tests that import it, and a touched test starts no walk', () => {
    expect(covering(['tests/helper.ts'])).toEqual(['tests/through-helper.test.ts'])
    expect(covering(['tests/intake.test.ts'])).toEqual([])
  })

  it('only a .test.ts file under a test root is a test', () => {
    expect([isTest('tests/a.test.ts'), isTest('scripts/tests/a.test.ts'), isTest('tests/helper.ts'), isTest('src/a.test.ts')]).toEqual([true, true, false, false])
  })

  it('a workspace test folder holds tests that cover by import, and is no test root of the CI layers', () => {
    const files: Record<string, string> = {
      'packages/core/src/a.ts': 'export const A = 1\n',
      'packages/core/tests/a.test.ts': 'import { A } from \'../src/a.js\'\n',
      'packages/core/tests/helper.ts': 'import { A } from \'../src/a.js\'\n',
      'packages/core/tests/touched.test.ts': 'import \'./a.test.js\'\n',
      'packages/core/src/a.test.ts': 'import { A } from \'./a.js\'\n',
      'apps/web/tests/deep/nested/a.test.ts': 'import \'../../../../../packages/core/src/a.js\'\n',
      'vendor/tests/a.test.ts': 'import \'../../packages/core/src/a.js\'\n',
    }
    const read = (file: string): string | null => files[file] ?? null
    const list = Object.keys(files)
    expect(coveringTests(['packages/core/src/a.ts'], list, importersOf(list, read), read)).toEqual(['apps/web/tests/deep/nested/a.test.ts', 'packages/core/tests/a.test.ts', 'packages/core/tests/touched.test.ts'])
    expect(coveringTests(['packages/core/tests/a.test.ts'], list, importersOf(list, read), read)).toEqual([])
    expect(isTest('apps/api/tests/a.test.ts')).toBe(false)
  })

  it('a card\'s runs read a workspace test and its folder mask, never a mask wider than that folder', () => {
    expect(runsOf(runsLine(['apps/api/tests/a.test.ts', 'apps/api/tests/storage/**', 'packages/core/tests/**', 'apps/api/**', 'apps/**', 'apps/api/src/a.test.ts', 'apps/api/tests/helper.ts']))).toEqual(['apps/api/tests/a.test.ts', 'apps/api/tests/storage/**', 'packages/core/tests/**'])
    expect(runsCover('apps/api/tests/storage/a.test.ts', ['apps/api/tests/storage/**'])).toBe(true)
    expect(runsCover('apps/api/src/a.ts', ['apps/api/**'])).toBe(false)
  })

  it('withinTouches reads exact paths and masks', () => {
    expect([withinTouches('tests/a/b.ts', ['tests/**']), withinTouches('tests.ts', ['tests/**']), withinTouches('README.md', ['README.md'])]).toEqual([true, false, true])
  })

  it('testCoverage lists and reads the repository once', () => {
    let lists = 0
    const coverage = new TestCoverage(() => {
      lists += 1
      return Object.keys(FILES)
    }, file => FILES[file] ?? null)
    coverage.of(['src/other.ts'])
    expect(coverage.of(['src/card/risk.ts'])).toHaveLength(3)
    expect(lists).toBe(1)
  })

  it('a TestCoverage reads each file once however many touches name it', () => {
    const files: Record<string, string> = {
      'eslint.config.mjs': 'export default []\n',
      'src/a.ts': 'export const A = 1\n',
      'src/b.ts': 'import { A } from \'./a.js\'\n',
      'scripts/nodes/c.ts': 'export {}\n',
      'scripts/nodes/d.ts': 'export {}\n',
    }
    for (let index = 0; index < 40; index += 1)
      files[`tests/many-${index}.test.ts`] = index % 3 === 0 ? 'spawnSync(\'tsx\', [\'scripts/nodes/c.ts\'])\n' : index % 3 === 1 ? 'new ESLint({})\n' : 'import \'../src/b.js\'\n'
    const reads = new Map<string, number>()
    const coverage = new TestCoverage(() => Object.keys(files), (file) => {
      reads.set(file, (reads.get(file) ?? 0) + 1)
      return files[file] ?? null
    })
    const touches = ['eslint.config.mjs', 'src/a.ts', 'src/b.ts', 'scripts/nodes/c.ts', 'scripts/nodes/d.ts']
    const covered = coverage.of(touches)
    coverage.of(['src/a.ts', 'scripts/nodes/d.ts'])
    expect(covered).toHaveLength(40)
    expect([...reads.values()].every(count => count === 1)).toBe(true)
    expect(reads.size).toBeGreaterThan(0)
  })
})

describe('the tests that reach a touched file other than by a static import', () => {
  const reaching: Record<string, string> = {
    'scripts/ladder/ladder.ts': 'export function runShift() {}\n',
    'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker() {}\n',
    'scripts/nodes/answer/answer-executor.ts': 'export const A = 1\n',
    'scripts/nodes/answer/barrel.ts': 'export * from\n  \'./answer-executor.js\'\n',
    'tests/decisions-read-through-reader.test.ts': 'readdirSync(\'scripts\')\n',
    'scripts/tests/bus/spawns.test.ts': 'spawnSync(\'tsx\', [\'scripts/nodes/review/review-worker.ts\'])\n',
    'scripts/tests/bus/mocks.test.ts': 'vi.mock(\'../../nodes/answer/answer-executor.js\')\n',
    'scripts/tests/bus/requires.test.ts': 'const worker = require(\'../../nodes/review/review-worker.js\')\n',
    'scripts/tests/bus/actual.test.ts': 'await vi.importActual(\'../../nodes/answer/answer-executor.js\')\n',
    'scripts/tests/bus/through-barrel.test.ts': 'import { A } from \'../../nodes/answer/barrel.js\'\n',
  }

  function reached(touches: string[]): string[] {
    const files = Object.keys(reaching)
    const read = (file: string): string | null => reaching[file] ?? null
    return coveringTests(touches, files, importersOf(files, read), read)
  }

  it('a test that scans the tree of a touched file covers it (SCANNED_TREES)', () => {
    expect(reached(['scripts/ladder/ladder.ts'])).toEqual(['tests/decisions-read-through-reader.test.ts'])
    expect(SCANNED_TREES['scripts/ladder/ladder.ts']).toContain('tests/decisions-read-through-reader.test.ts')
  })

  it('a test that spawns a touched script by its path, or loads it through require, covers it', () => {
    expect(reached(['scripts/nodes/review/review-worker.ts'])).toEqual(['scripts/tests/bus/requires.test.ts', 'scripts/tests/bus/spawns.test.ts'])
  })

  it('vi.mock, vi.importActual and an export * split over lines reach a touched module', () => {
    expect(reached(['scripts/nodes/answer/answer-executor.ts'])).toEqual(['scripts/tests/bus/actual.test.ts', 'scripts/tests/bus/mocks.test.ts', 'scripts/tests/bus/through-barrel.test.ts'])
  })

  it('the CI layer selection reads what a test is from this rule, not from a copy of its own', () => {
    expect(layersIsTest).toBe(isTest)
  })
})

describe('the layer masks of a card', () => {
  it('reads layer entries from the older Runs line as well, and runsOf keeps them out', () => {
    const body = `${runsLine(['layer:core', 'tests/a.test.ts'])}\nruns: ["layer:bus:answer","layer:core"]`
    expect(layerMasksOf(body)).toEqual(['bus:answer', 'core'])
    expect(runsOf(body)).toEqual(['tests/a.test.ts'])
  })
})

describe('a card runs the tests that cover its touches, apart from what it touches', () => {
  const repository: RepositoryFacts = {
    exists: file => file in FILES || Object.keys(FILES).some(known => known.startsWith(`${file}/`)),
    pathsNamed: () => [],
    commandResolves: () => true,
    testsCovering: touches => covering([...touches]),
  }
  const facts = { taken: new Set<number>(), parked: new Set<number>(), done: new Set<string>(), merged: new Set<string>(), repository }
  const draft = { name: 'risk-card', kind: 'implement', milestone: 'netwatch', size: 'S', contour: 'cheap', decision: 'auto', touches: ['src/card/risk.ts', 'tests/**'], depends: [], blocks: [], creates: [], task: 'Change the risk.', witnesses: ['`pnpm run quality` is green'], unclear: [] }

  it('covering tests go to runs, not touches', () => {
    const [checked] = checkDraft([{ ...draft, touches: ['src/card/risk.ts'] }], [1], facts)
    expect(checked!.touches).toEqual(['src/card/risk.ts'])
    expect(checked!.corrections.filter(correction => correction.reason === COVERING_REASON)).toEqual([])
    expect(checked!.covering).toEqual(['tests/intake.test.ts', 'tests/lazy.test.ts', 'tests/through-helper.test.ts'])
    expect(checked!.runs).toEqual(checked!.covering)
    expect(checked!.task).toBe('Change the risk.')
  })

  it('a test the touches already cover is not run apart from them, and a card with no runs writes no runs field', () => {
    const [checked] = checkDraft([draft], [1], facts)
    expect([checked!.covering, checked!.runs, checked!.task]).toEqual([[], undefined, 'Change the risk.'])
  })

  it('a covering test joins the runs the draft declares, once each', () => {
    const [checked] = checkDraft([{ ...draft, touches: ['src/card/risk.ts'], runs: ['scripts/tests/bus/**', 'tests/intake.test.ts'] }], [1], facts)
    expect(checked!.runs).toEqual(['scripts/tests/bus/**', 'tests/intake.test.ts', 'tests/lazy.test.ts', 'tests/through-helper.test.ts'])
  })

  it('the runs of an older card are its covering tests intake put into touches, and touches without runs drop them', () => {
    const body = `Do it.\n\ncorrected: touches — (absent) → tests/a.test.ts — ${COVERING_REASON}\ncorrected: touches — (absent) → CONTRIBUTING.md — every change of this kind carries it\n${runsLine(['tests/b.test.ts', 'scripts/tests/bus/**'])}`
    expect(runsOf(body)).toEqual(['tests/a.test.ts', 'tests/b.test.ts', 'scripts/tests/bus/**'])
    expect(runsOf(`${runsLine(['src/foo.ts', 'src/**', 'tests/helper.ts', 'tests/c.test.ts'])}\ncorrected: touches — (absent) → src/bar.ts — ${COVERING_REASON}`)).toEqual(['tests/c.test.ts'])
    expect(touchesWithoutRuns(['src/foo.ts', 'tests/c.test.ts'], runsLine(['src/foo.ts', 'tests/c.test.ts']))).toEqual(['src/foo.ts'])
    expect(touchesWithoutRuns(['src/x.ts', 'tests/a.test.ts', 'CONTRIBUTING.md', 'scripts/tests/bus/**'], body)).toEqual(['src/x.ts', 'CONTRIBUTING.md'])
  })
})
