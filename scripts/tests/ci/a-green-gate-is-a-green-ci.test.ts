import type { Graph } from '../../ci/layers.js'
import type { GateWidth, SessionCard, SessionLists } from '../../ci/prepush.js'
import type { LayerMap } from '../../core/layer-map.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isTest, NO_BASE, repositoryTests, SEAL_TESTS, selectRun } from '../../ci/layers.js'
import { gateSelection, SESSION_SLOW_TESTS, skippedLines } from '../../ci/prepush.js'
import { SANDBOX_FAILING } from '../../ci/sandbox-failing.js'
import { budgetLine, budgetOf, readTestWeights, windowPlan } from '../../ci/select.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const MAP: LayerMap = { files: {}, folders: {} }
const SIZES = ['XS', 'S', 'M', 'L', undefined] as const
const WIDTHS: readonly GateWidth[] = ['narrow', 'tier', 'closure']
const RED_IN_THE_CI_OF_PR_2715 = ['scripts/tests/bus/projection-writes.test.ts', 'tests/always-on-budget.test.ts', 'tests/window-core-hook.test.ts']
const LEFT_THE_HAND_WRITTEN_LIST = ['tests/contract/ratchet.test.ts', 'tests/contract/factory.test.ts', 'scripts/tests/client/seal.test.ts', 'scripts/tests/core/factory-paths.test.ts', 'scripts/tests/contract/module-graph-ownership.test.ts', 'scripts/tests/ci/test-weights-fresh.test.ts']
const JUDGES_THROUGH_A_SECOND_MODULE = ['scripts/tests/contract/may-use-is-used.test.ts', 'scripts/tests/contract/module-graph-cycles.test.ts', 'tests/init-harness.test.ts', 'tests/parity-factory-files.test.ts', 'tests/plan.test.ts', 'tests/init-convergence.test.ts', 'tests/template-trust-pin.test.ts', 'tests/init-pins-a-patched-pnpm.test.ts', 'tests/harness-scripts-without-tsx-cli.test.ts']
const WALKS_BY_A_PATTERN = 'scripts/tests/contract/every-root-is-declared.test.ts'
const READS_A_FILE_OF_THE_ROOT = /readFileSync\(path\.join\(REPO_ROOT, '(?![^)]*fixture)[^']+'(?:, '[^']+')*\)/
const STARTS_THE_TSX_BINARY = /['"`](?:\.\.\/)*node_modules\/(?:tsx\/dist\/cli\.mjs|\.bin\/tsx)['"`]|'\.bin', ?'tsx'|'dist', ?'cli\.mjs'/
const REPOSITORY_FILES = sourceFiles(REPO_ROOT, ['tests', 'scripts', 'src'])

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function cardOf(size: string | undefined, witnesses: readonly string[] = []): SessionCard {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: [...witnesses], touches: [], ...(size === undefined ? {} : { size }) }
}

describe('the tests of this repository', () => {
  const graph: Graph = new Map(REPOSITORY_FILES.map((file): [string, string[]] => [file, []]))
  const found = repositoryTests(graph, textOf)
  const refusedWhole = new Set(SANDBOX_FAILING.filter(entry => entry.test === '').map(entry => entry.file))
  const runnable = found.filter(test => !refusedWhole.has(test))
  const change = ['src/version.ts']

  it('every test of this repository that judges the whole repository is in the gate at every width and card size', () => {
    expect(found).toEqual(expect.arrayContaining([...RED_IN_THE_CI_OF_PR_2715, ...LEFT_THE_HAND_WRITTEN_LIST, ...JUDGES_THROUGH_A_SECOND_MODULE, WALKS_BY_A_PATTERN]))
    const readers = REPOSITORY_FILES.filter(file => isTest(file) && READS_A_FILE_OF_THE_ROOT.test(textOf(file)))
    expect(readers.length).toBeGreaterThan(50)
    expect(readers.filter(test => !found.includes(test) && !SEAL_TESTS.includes(test))).toEqual([])
    const lists: SessionLists = { failing: SANDBOX_FAILING, slow: SESSION_SLOW_TESTS, weights: () => readTestWeights() }
    for (const size of SIZES) {
      for (const width of WIDTHS) {
        const { run, skipped } = gateSelection(change, graph, cardOf(size), textOf, MAP, lists, NO_BASE, width)
        const ran = new Set(run.tests)
        expect([...runnable, ...SEAL_TESTS].filter(test => !ran.has(test)), `${width} ${size}`).toEqual([])
        expect(skipped?.budget?.trimmed.filter(test => found.includes(test)) ?? []).toEqual([])
      }
      const plan = windowPlan(selectRun(change, graph, () => '', MAP), change, graph, { witnesses: [], ...(size === undefined ? {} : { size }) }, readTestWeights(), MAP, found)
      expect([...found, ...SEAL_TESTS].filter(test => !plan.run.tests.includes(test)), `window ${size}`).toEqual([])
      expect(plan.budget.repository?.count).toBe(found.length)
    }
    const withoutACard = gateSelection(change, graph, null, textOf, MAP, lists)
    expect([...found, ...SEAL_TESTS].filter(test => !withoutACard.run.tests.includes(test))).toEqual([])
  }, 120_000)

  it('a test of the repository the sandbox refuses is left to CI by name and refusal', () => {
    const failing = [{ file: 'tests/package-factory.test.ts', test: '', refused: 'npm registry 403' as const }, { file: RED_IN_THE_CI_OF_PR_2715[1]!, test: 'a > b', refused: 'spawnSync ps EPERM' as const }]
    const { run, skipped } = gateSelection(change, graph, cardOf('M'), textOf, MAP, { failing, slow: [] }, NO_BASE, 'tier')
    expect(run.tests).not.toContain('tests/package-factory.test.ts')
    expect(run.tests).toContain(RED_IN_THE_CI_OF_PR_2715[1])
    expect(skippedLines(skipped)).toEqual(expect.arrayContaining([
      'prepush: left to CI, the sandbox refuses a test that judges the whole repository: tests/package-factory.test.ts — npm registry 403',
      'prepush: left to CI, the sandbox refuses a test that judges the whole repository: tests/always-on-budget.test.ts > a > b — spawnSync ps EPERM',
    ]))
  }, 60_000)

  it('no test and no helper starts the tsx binary, and the sandbox list holds no refusal of the tsx pipe', () => {
    const starters = REPOSITORY_FILES.filter(file => file.startsWith('tests/') || file.startsWith('scripts/tests/') || file.startsWith('scripts/contract/')).filter(file => STARTS_THE_TSX_BINARY.test(textOf(file)))
    expect(starters).toEqual([])
    expect(textOf('scripts/tests/morse/fixtures/world.sh')).not.toContain('exec tsx')
    expect(SANDBOX_FAILING.filter(entry => entry.refused === 'listen EPERM on the tsx IPC pipe')).toEqual([])
  })
})

const HELPER = 'scripts/core/sources.ts'
const DELEGATE = 'scripts/core/report.ts'
const GIT_CONFIG = 'scripts/core/git-config.ts'
const SUBJECT = 'src/subject.ts'
const PRELUDE = `import { globSync, readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'\nimport { spawnSync, execFileSync } from 'node:child_process'\nimport { tmpdir } from 'node:os'\nimport path from 'node:path'\nconst REPO_ROOT = path.resolve(import.meta.dirname, '..')\n`
const HELPER_TEXT = `${PRELUDE}
const RULES = path.join(import.meta.dirname, '..', 'rules.json')
export function sourcesOf(root: string): string[] { return readdirSync(path.join(root, 'docs')).map(file => readFileSync(path.join(root, 'docs', file), 'utf8')) }
export function rules(): string { return readFileSync(RULES, 'utf8') }
export class Tree { constructor(private readonly root: string) {} texts(): string[] { return readdirSync(this.root) } }
`
const DELEGATE_TEXT = `import { rules, sourcesOf } from './sources.js'
export function report(root: string): number { return sourcesOf(root).length }
export const reportAt = report
export function ruleCount(): number { return rules().length }
export const LIVE = { rules }
`
const GIT_CONFIG_TEXT = `${PRELUDE}
function gitDirOf(root: string): string {
  const entry = path.join(root, '.git')
  const pointer = /gitdir: (.*)/.exec(readFileSync(entry, 'utf8'))?.[1]
  return pointer === undefined ? entry : path.resolve(root, pointer)
}
export function gitConfig(): string { return readFileSync(path.join(gitDirOf(process.cwd()), 'config'), 'utf8') }
`

function imports(names: string, file: string): string {
  return `import { ${names} } from '../${file.replace('.ts', '.js')}'\n`
}

const JUDGES: Record<string, string> = {
  'walks a tree': `it('x', () => { readdirSync(path.join(REPO_ROOT, 'docs')) })`,
  'matches a pattern under the root': `globSync('scripts/**/*.ts', { cwd: REPO_ROOT })`,
  'matches a pattern that starts with a wildcard': `globSync('**/*.md', { cwd: REPO_ROOT })`,
  'matches a pattern built from a list of trees': `const SUFFIX = '-root.ts'\nconst TREES = ['scripts', 'src']\nconst found = TREES.flatMap(folder => globSync(\`\${folder}/**/*\${SUFFIX}\`, { cwd: REPO_ROOT }))`,
  'matches a pattern with options held in a constant': `const options = { cwd: REPO_ROOT }\nglobSync(['*.md', '!node_modules/**'], options)`,
  'matches a pattern where vitest runs': `globSync('**/*.md')`,
  'matches a pattern joined to the root': `globSync(path.join(REPO_ROOT, '**', '*.md'))`,
  'reads a relative file through a function of its own': `const read = (file: string): string => readFileSync(file, 'utf8')\nread('AGENTS.md')`,
  'reads a relative file whose name is computed': `const name = String(Date.now())\nreadFileSync(\`docs/\${name}.md\`, 'utf8')`,
  'lists the tracked files': `const files = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT })`,
  'reads a file by its path': `const text = readFileSync(path.join(REPO_ROOT, 'architecture', 'window.md'), 'utf8')`,
  'reads a file relative to where vitest runs': `const text = readFileSync('package.json', 'utf8')`,
  'reads through a function of its own': `const read = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')\nit('x', () => { read('AGENTS.md') })`,
  'reads each file of a table': `it.each(['AGENTS.md', 'CLAUDE.md'])('%s', (file) => { readFileSync(file) })`,
  'hands its root to an imported function': `import { sourcesOf } from '../${HELPER.replace('.ts', '.js')}'\nsourcesOf(REPO_ROOT)`,
  'calls an imported function that knows the root': `import { rules } from '../${HELPER.replace('.ts', '.js')}'\nrules()`,
  'hands its root to an imported class': `import { Tree } from '../${HELPER.replace('.ts', '.js')}'\nnew Tree(REPO_ROOT).texts()`,
  'hands its root to a function that hands it on to a second module': `${imports('report', DELEGATE)}report(REPO_ROOT)`,
  'calls a function another module knows the root for': `${imports('ruleCount', DELEGATE)}ruleCount()`,
  'calls a function under a second name': `${imports('reportAt', DELEGATE)}reportAt(REPO_ROOT)`,
  'hands over a function that reads the repository': `${imports('rules', HELPER)}[1].map(rules)`,
  'hands over an object that holds such a function': `${imports('rules', HELPER)}const deps = { read: rules }\nrun(deps)`,
  'calls such a function through an object': `${imports('rules', HELPER)}const deps = { rules }\ndeps.rules()`,
}

const KEEPS_TO_ITSELF: Record<string, string> = {
  'reads its fixtures': `const text = readFileSync(path.join(import.meta.dirname, 'fixtures', 'a.json'), 'utf8')\nreaddirSync(path.join(REPO_ROOT, 'tests/fixtures/worlds'))`,
  'matches a pattern in a temporary directory': `const dir = mkdtempSync(path.join(tmpdir(), 'x-'))\nglobSync('**/*.ts', { cwd: dir })\nglobSync(path.join(dir, '**/*.ts'))\nglobSync(\`\${dir}/*.ts\`)`,
  'matches a pattern over its fixtures': `globSync('tests/fixtures/**/*.json', { cwd: REPO_ROOT })\nglobSync('*.json', { cwd: path.join(REPO_ROOT, 'tests/fixtures') })`,
  'reads a temporary file through a function of its own': `const read = (dir: string, file: string): string => readFileSync(path.join(dir, file), 'utf8')\nread(mkdtempSync(path.join(tmpdir(), 'x-')), 'AGENTS.md')`,
  'reads a temporary directory': `const dir = mkdtempSync(path.join(tmpdir(), 'x-'))\nwriteFileSync(path.join(dir, 'a'), '')\nreadFileSync(path.join(dir, 'a'), 'utf8')\nreaddirSync(dir)`,
  'starts a program at the root': `spawnSync(process.execPath, [path.join(REPO_ROOT, 'src/cli.ts')], { cwd: REPO_ROOT })`,
  'lists the files of a temporary repository': `const dir = mkdtempSync(path.join(tmpdir(), 'x-'))\nexecFileSync('git', ['ls-files'], { cwd: dir })`,
  'hands a temporary directory to an imported function': `import { sourcesOf } from '../${HELPER.replace('.ts', '.js')}'\nsourcesOf(mkdtempSync(path.join(tmpdir(), 'x-')))`,
  'hands a temporary directory on to a second module': `${imports('report', DELEGATE)}report(mkdtempSync(path.join(tmpdir(), 'x-')))`,
  'names a function that reads the repository and calls nothing': `${imports('rules', HELPER)}const held = { read: rules }\nexpect(rules).toBeDefined()\nconst kind = typeof rules`,
  'reads the git config of the current directory': `${imports('gitConfig', GIT_CONFIG)}gitConfig()`,
}

function named(kind: string): string {
  return `tests/${kind.replaceAll(' ', '-')}.test.ts`
}

const TEXTS = new Map([[SUBJECT, ''], [HELPER, HELPER_TEXT], [DELEGATE, DELEGATE_TEXT], [GIT_CONFIG, GIT_CONFIG_TEXT], ...Object.entries({ ...JUDGES, ...KEEPS_TO_ITSELF }).map(([kind, body]): [string, string] => [named(kind), `${PRELUDE}${body}\n`])])
const NEW_GRAPH: Graph = new Map([...TEXTS.keys()].map((file): [string, string[]] => [file, isTest(file) ? [SUBJECT] : []]))
const NEW_TEXT = (file: string): string => TEXTS.get(file) ?? ''

describe('a test this repository does not have yet', () => {
  it('a new test that walks or reads the repository, itself or through a module it imports, joins the gate with no list edited', () => {
    expect(repositoryTests(NEW_GRAPH, NEW_TEXT)).toEqual(Object.keys(JUDGES).map(named).sort())
    const heavy = { failing: [], slow: Object.keys(JUDGES).map(named), weights: () => Object.fromEntries([...TEXTS.keys()].map(file => [file, 10_000])) }
    for (const width of WIDTHS)
      expect(gateSelection(['docs/note.md'], NEW_GRAPH, cardOf('XS'), NEW_TEXT, MAP, heavy, NO_BASE, width).run.tests).toEqual(expect.arrayContaining(Object.keys(JUDGES).map(named)))
  })

  it('a test that reads only its fixtures or a temporary directory is not held and the budget may trim it', () => {
    const own = Object.keys(KEEPS_TO_ITSELF).map(named).sort()
    expect(repositoryTests(NEW_GRAPH, NEW_TEXT).filter(test => own.includes(test))).toEqual([])
    const weights = Object.fromEntries([...TEXTS.keys()].map(file => [file, 10_000]))
    const { run, skipped } = gateSelection([SUBJECT], NEW_GRAPH, cardOf('M'), NEW_TEXT, MAP, { failing: [], slow: [], weights: () => weights }, NO_BASE, 'tier')
    expect(skipped?.budget?.trimmed).toEqual(own)
    expect(run.tests).toEqual(Object.keys(JUDGES).map(named).sort())
    const count = Object.keys(JUDGES).length
    expect(budgetLine('prepush', skipped!.budget!)).toContain(`planned at 0 s of its ${budgetOf('M')} s budget`)
    expect(budgetLine('prepush', skipped!.budget!)).toContain(`; ${count} tests that judge the whole repository run beside it, ${count * 10_000} s not charged to it`)
  })
})
