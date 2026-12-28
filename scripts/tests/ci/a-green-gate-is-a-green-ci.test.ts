import type { Graph } from '../../ci/layers.js'
import type { GateWidth, SessionCard, SessionLists } from '../../ci/prepush.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isTest, judgesMet, NO_BASE, repositoryTests, SEAL_TESTS, selectRun } from '../../ci/layers.js'
import { gateSelection, SESSION_SLOW_TESTS, skippedLines } from '../../ci/prepush.js'
import { meets } from '../../ci/repository-paths.js'
import { SANDBOX_FAILING } from '../../ci/sandbox-failing.js'
import { budgetLine, budgetOf, windowPlan } from '../../ci/select.js'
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

function readsOnlyWhatItImports(test: string): boolean {
  const text = textOf(test)
  const read = [...text.matchAll(new RegExp(READS_A_FILE_OF_THE_ROOT, 'g'))].map(([call]) => [...call.matchAll(/'([^']+)'/g)].map(([, segment]) => segment).join('/'))
  const imported = [...text.matchAll(/^import (?!type )[^;]*? from '(\.[^']+)'$/gm)].map(([, specifier]) => path.posix.join(path.posix.dirname(test), specifier!.replace(/\.js$/, '.ts')))
  return read.every(file => imported.includes(file))
}

describe('the tests of this repository', () => {
  const graph: Graph = new Map(REPOSITORY_FILES.map((file): [string, string[]] => [file, []]))
  const judges = repositoryTests(graph, textOf)
  const found = [...judges.keys()]
  const refusedWhole = new Set(SANDBOX_FAILING.filter(entry => entry.test === '').map(entry => entry.file))
  const change = ['src/version.ts']

  it('every test of this repository that judges the repository is in the gate at every width and card size when the change meets what it reads', () => {
    expect(found).toEqual(expect.arrayContaining([...RED_IN_THE_CI_OF_PR_2715, ...LEFT_THE_HAND_WRITTEN_LIST, ...JUDGES_THROUGH_A_SECOND_MODULE, WALKS_BY_A_PATTERN]))
    const readers = REPOSITORY_FILES.filter(file => isTest(file) && READS_A_FILE_OF_THE_ROOT.test(textOf(file)))
    expect(readers.length).toBeGreaterThan(50)
    expect(readers.filter(test => !judges.has(test) && !SEAL_TESTS.includes(test) && !readsOnlyWhatItImports(test))).toEqual([])
    const met = judgesMet(judges, change)
    expect(met.length).toBeGreaterThan(0)
    expect(met.length).toBeLessThan(found.length)
    const lists: SessionLists = { failing: SANDBOX_FAILING, slow: SESSION_SLOW_TESTS, weights: () => ({}) }
    const expected = met.filter(test => !refusedWhole.has(test)).sort()
    for (const size of SIZES) {
      for (const width of WIDTHS) {
        const { run, skipped } = gateSelection(change, graph, cardOf(size), textOf, MAP, lists, NO_BASE, width)
        const planned = [...run.tests, ...(skipped?.budget?.trimmed ?? [])]
        expect(planned.filter(test => judges.has(test)).sort(), `${width} ${size}`).toEqual(expected)
        expect(run.tests).toEqual(expect.arrayContaining([...SEAL_TESTS]))
      }
      const plan = windowPlan(selectRun(change, graph, () => '', MAP), change, graph, { witnesses: [], ...(size === undefined ? {} : { size }) }, {}, MAP, judges)
      expect([...plan.run.tests, ...plan.budget.trimmed].filter(test => judges.has(test)).sort(), `window ${size}`).toEqual([...met].sort())
    }
    const withoutACard = gateSelection(change, graph, null, textOf, MAP, lists)
    expect(withoutACard.run.tests.filter(test => judges.has(test))).toEqual([...met].sort())
    expect(withoutACard.run.tests).toEqual(expect.arrayContaining([...SEAL_TESTS]))
  }, 120_000)

  it('a selected test of the repository the sandbox refuses is left to CI by name and refusal, and one that is not selected is not named', () => {
    const alwaysOn = RED_IN_THE_CI_OF_PR_2715[1]!
    const failing = [{ file: 'tests/package-factory.test.ts', test: '', refused: 'npm registry 403' as const }, { file: alwaysOn, test: 'a > b', refused: 'spawnSync ps EPERM' as const }]
    const lists: SessionLists = { failing, slow: [], weights: () => Object.fromEntries(REPOSITORY_FILES.map(file => [file, 0.01])) }
    const refusedLines = (changed: string[], card: SessionCard | null): string[] => skippedLines(gateSelection(changed, graph, card, textOf, MAP, lists, NO_BASE, 'tier').skipped).filter(line => line.includes('the sandbox refuses'))
    const ofPackage = 'prepush: left to CI, the sandbox refuses a test that judges the whole repository: tests/package-factory.test.ts — npm registry 403'
    const ofBudget = 'prepush: left to CI, the sandbox refuses a test that judges the whole repository: tests/always-on-budget.test.ts > a > b — spawnSync ps EPERM'
    for (const card of [cardOf('M'), null]) {
      expect(refusedLines(['AGENTS.md'], card)).toEqual([ofPackage, ofBudget])
      expect(refusedLines(change, card)).toEqual([ofPackage])
    }
    const { run } = gateSelection(['AGENTS.md'], graph, cardOf('M'), textOf, MAP, lists, NO_BASE, 'tier')
    expect(run.tests).not.toContain('tests/package-factory.test.ts')
    expect(run.tests).toContain(alwaysOn)
  }, 60_000)

  it('no test and no helper starts the tsx binary, and the sandbox list holds no refusal of the tsx pipe', () => {
    const starters = REPOSITORY_FILES.filter(file => file.startsWith('tests/') || file.startsWith('scripts/tests/') || file.startsWith('scripts/contract/')).filter(file => STARTS_THE_TSX_BINARY.test(textOf(file)))
    expect(starters).toEqual([])
    expect(textOf('scripts/tests/morse/fixtures/world.sh')).not.toContain('exec tsx')
    expect(SANDBOX_FAILING.filter(entry => entry.refused === 'listen EPERM on the tsx IPC pipe')).toEqual([])
  })
})

const HELPER = 'scripts/core/sources.ts'
const DELEGATE = 'scripts/core/session/report.ts'
const GIT_CONFIG = 'scripts/core/git-config.ts'
const SUBJECT = 'src/subject.ts'
const PRELUDE = `import { globSync, readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'\nimport { spawnSync, execFileSync } from 'node:child_process'\nimport { tmpdir } from 'node:os'\nimport path from 'node:path'\nconst REPO_ROOT = path.resolve(import.meta.dirname, '..')\n`
const HELPER_TEXT = `${PRELUDE}
const RULES = path.join(import.meta.dirname, '..', 'rules.json')
export function sourcesOf(root: string): string[] { return readdirSync(path.join(root, 'docs')).map(file => readFileSync(path.join(root, 'docs', file), 'utf8')) }
export function rules(): string { return readFileSync(RULES, 'utf8') }
export class Tree { constructor(private readonly root: string) {} texts(): string[] { return readdirSync(this.root) } }
export class Bench { rules = readFileSync(RULES, 'utf8'); start(): number { return this.rules.length } }
export const RULE_LIST = JSON.parse(readFileSync(RULES, 'utf8'))
export function settings(root: string = process.cwd()): string { return readFileSync(path.join(root, 'construct.json'), 'utf8') }
export function textUnder(root: string): (file: string) => string { return file => readFileSync(path.join(root, file), 'utf8') }
export const textAtTheRoot = textUnder(path.join(import.meta.dirname, '..', '..'))
export function templateFiles(): string[] { return readdirSync(path.join(import.meta.dirname, '..', '..', 'templates')) }
`
const DELEGATE_TEXT = `import { rules, sourcesOf, templateFiles } from '../sources.js'
export function materialized(): string[] { return templateFiles() }
export function commands(): object { return { init: { run: () => materialized() } } }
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

interface Judge { body: string, reads: string[] }

const EVERYTHING = '**'
const JUDGES: Record<string, Judge> = {
  'walks a tree': { body: `it('x', () => { readdirSync(path.join(REPO_ROOT, 'docs')) })`, reads: ['docs'] },
  'matches a pattern under the root': { body: `globSync('scripts/**/*.ts', { cwd: REPO_ROOT })`, reads: ['scripts/**/*.ts'] },
  'matches a pattern that starts with a wildcard': { body: `globSync('**/*.md', { cwd: REPO_ROOT })`, reads: ['**/*.md'] },
  'matches a pattern built from a list of trees': { body: `const SUFFIX = '-root.ts'\nconst TREES = ['scripts', 'src']\nconst found = TREES.flatMap(folder => globSync(\`\${folder}/**/*\${SUFFIX}\`, { cwd: REPO_ROOT }))`, reads: ['scripts/**/*-root.ts', 'src/**/*-root.ts'] },
  'matches a pattern with options held in a constant': { body: `const options = { cwd: REPO_ROOT }\nglobSync(['*.md', '!node_modules/**'], options)`, reads: ['*.md'] },
  'matches a pattern where vitest runs': { body: `globSync('**/*.md')`, reads: ['**/*.md'] },
  'matches a pattern joined to the root': { body: `globSync(path.join(REPO_ROOT, '**', '*.md'))`, reads: ['**/*.md'] },
  'reads a relative file through a function of its own': { body: `const read = (file: string): string => readFileSync(file, 'utf8')\nread('AGENTS.md')`, reads: ['AGENTS.md'] },
  'reads a relative file whose name is computed': { body: `const name = String(Date.now())\nreadFileSync(\`docs/\${name}.md\`, 'utf8')`, reads: ['docs'] },
  'reads a file whose name starts with known letters': { body: `const name = String(Date.now())\nreadFileSync(\`docs/note-\${name}.md\`, 'utf8')`, reads: ['docs/note-*'] },
  'reads each file a listing of the root gives': { body: `const files = readdirSync(path.join(REPO_ROOT, 'docs'), { withFileTypes: true }).map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)))\nconst read = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')\nfiles.map(read)`, reads: ['docs'] },
  'reads above a folder it does not know': { body: `const name = String(Date.now())\nreadFileSync(path.join(REPO_ROOT, 'docs', name, '..', '..', 'a.md'), 'utf8')`, reads: [EVERYTHING] },
  'reads a file whose path is computed': { body: `const name = String(Date.now())\nreadFileSync(path.join(REPO_ROOT, name), 'utf8')`, reads: [EVERYTHING] },
  'reads a path a function hands over unknown': { body: `const read = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')\nrun({ read })`, reads: [EVERYTHING] },
  'lists the tracked files': { body: `const files = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT })`, reads: [EVERYTHING] },
  'reads a file by its path': { body: `const text = readFileSync(path.join(REPO_ROOT, 'architecture', 'window.md'), 'utf8')`, reads: ['architecture/window.md'] },
  'reads a file relative to where vitest runs': { body: `const text = readFileSync('package.json', 'utf8')`, reads: ['package.json'] },
  'reads a file beside its own module': { body: `const text = readFileSync(new URL('../docs/a.md', import.meta.url), 'utf8')`, reads: ['docs/a.md'] },
  'reads through a function of its own': { body: `const read = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')\nit('x', () => { read('AGENTS.md') })`, reads: ['AGENTS.md'] },
  'reads each file of a table': { body: `it.each(['AGENTS.md', 'CLAUDE.md'])('%s', (file) => { readFileSync(file) })`, reads: ['AGENTS.md', 'CLAUDE.md'] },
  'hands its root to an imported function': { body: `${imports('sourcesOf', HELPER)}sourcesOf(REPO_ROOT)`, reads: ['docs'] },
  'calls an imported function that knows the root': { body: `${imports('rules', HELPER)}rules()`, reads: ['scripts/rules.json'] },
  'takes a constant of the product that holds a file': { body: `${imports('RULE_LIST', HELPER)}expect(RULE_LIST.length).toBe(1)`, reads: ['scripts/rules.json'] },
  'reads a named file through a reader of the product': { body: `${imports('textAtTheRoot', HELPER)}textAtTheRoot('AGENTS.md')`, reads: ['AGENTS.md'] },
  'hands its root to an imported class': { body: `${imports('Tree', HELPER)}new Tree(path.join(REPO_ROOT, 'docs')).texts()`, reads: ['docs'] },
  'hands its root to a function that hands it on to a second module': { body: `${imports('report', DELEGATE)}report(REPO_ROOT)`, reads: ['docs'] },
  'calls a function under a second name': { body: `${imports('reportAt', DELEGATE)}reportAt(REPO_ROOT)`, reads: ['docs'] },
  'runs a function that writes out what the package publishes': { body: `${imports('materialized', DELEGATE)}materialized()`, reads: ['templates'] },
  'hands over a function that reads the repository': { body: `${imports('rules', HELPER)}[1].map(rules)`, reads: ['scripts/rules.json'] },
  'hands over an object that holds such a function': { body: `${imports('rules', HELPER)}const deps = { read: rules }\nrun(deps)`, reads: ['scripts/rules.json'] },
  'calls such a function through an object': { body: `${imports('rules', HELPER)}const deps = { rules }\ndeps.rules()`, reads: ['scripts/rules.json'] },
}
const JUDGE_BODIES = Object.fromEntries(Object.entries(JUDGES).map(([kind, { body }]) => [kind, body]))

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
  'calls a function another module knows the root for': `${imports('ruleCount', DELEGATE)}ruleCount()`,
  'runs an object that reads its own rules': `${imports('Bench', HELPER)}new Bench().start()`,
  'runs a function that reads its settings where it runs': `${imports('settings', HELPER)}settings()`,
  'hands a reader of the product to the code it runs': `${imports('textAtTheRoot', HELPER)}run({ text: textAtTheRoot })`,
  'reads the code of a module it imports': `${imports('rules', HELPER)}expect(typeof rules).toBe('function')\nreadFileSync(path.join(REPO_ROOT, '${HELPER}'), 'utf8')`,
  'holds a command that would write out what the package publishes': `${imports('commands', DELEGATE)}commands()`,
  'reads the git config of the current directory': `${imports('gitConfig', GIT_CONFIG)}gitConfig()`,
}

function named(kind: string): string {
  return `tests/${kind.replaceAll(' ', '-')}.test.ts`
}

const TEXTS = new Map([[SUBJECT, ''], [HELPER, HELPER_TEXT], [DELEGATE, DELEGATE_TEXT], [GIT_CONFIG, GIT_CONFIG_TEXT], ...Object.entries({ ...JUDGE_BODIES, ...KEEPS_TO_ITSELF }).map(([kind, body]): [string, string] => [named(kind), `${PRELUDE}${body}\n`])])
const NEW_GRAPH: Graph = new Map([...TEXTS.keys()].map((file): [string, string[]] => [file, isTest(file) ? [SUBJECT] : []]))
const NEW_TEXT = (file: string): string => TEXTS.get(file) ?? ''

describe('a test this repository does not have yet', () => {
  it('a new test that walks or reads the repository, itself or through a module it imports, joins the gate with no list edited', () => {
    expect(Object.fromEntries(repositoryTests(NEW_GRAPH, NEW_TEXT))).toEqual(Object.fromEntries(Object.entries(JUDGES).map(([kind, { reads }]) => [named(kind), reads])))
    const judging = Object.keys(JUDGES).map(named)
    const lists = { failing: [], slow: judging, weights: () => ({}) }
    for (const changed of ['docs/note.md', 'docs/note-1.md', 'docs/note-1/a.md', '.claude/rules/new.md', 'architecture/window.md', 'scripts/cli/new-root.ts', 'templates/new/file.md', 'AGENTS.md', 'LICENSE']) {
      const met = Object.entries(JUDGES).filter(([, { reads }]) => meets([changed], reads)).map(([kind]) => named(kind)).sort()
      for (const width of WIDTHS)
        expect(gateSelection([changed], NEW_GRAPH, cardOf('L'), NEW_TEXT, MAP, lists, NO_BASE, width).run.tests.filter(test => judging.includes(test)), `${width} ${changed}`).toEqual(met)
    }
  })

  it('a test that reads only its fixtures, a temporary directory or what it needs to run is no judge', () => {
    const own = Object.keys(KEEPS_TO_ITSELF).map(named).sort()
    expect([...repositoryTests(NEW_GRAPH, NEW_TEXT).keys()].filter(test => own.includes(test))).toEqual([])
  })

  it('the budget takes the direct importers and the judges with known paths first, then the judges that read everything, then the rest, lighter first', () => {
    const near = 'tests/near.test.ts'
    const rest = 'scripts/tests/contract/tier.test.ts'
    const known = 'tests/known.test.ts'
    const heavier = 'tests/heavier.test.ts'
    const wide = 'tests/wide.test.ts'
    const unmet = 'tests/unmet.test.ts'
    const reads = (file: string): string => `${PRELUDE}readFileSync(path.join(REPO_ROOT, ${file}), 'utf8')\n`
    const texts: Record<string, string> = { [known]: reads(`'src'`), [heavier]: reads(`'src/subject.ts'`), [wide]: reads('String(Date.now())'), [unmet]: reads(`'docs'`) }
    const graph: Graph = new Map([[SUBJECT, []], [near, [SUBJECT]], ...[known, heavier, wide, unmet, rest].map((file): [string, string[]] => [file, []])])
    const planned = (weights: Record<string, number>) => gateSelection([SUBJECT], graph, cardOf('S'), file => texts[file] ?? '', MAP, { failing: [], slow: [], weights: () => weights }, NO_BASE, 'tier')
    const all = { [near]: 100, [known]: 50, [heavier]: 90, [wide]: 40, [rest]: 10 }
    expect(planned(all).run.tests).toEqual([heavier, known, near, wide, rest].sort())
    const wideLeft = planned({ ...all, [wide]: 70 })
    expect(wideLeft.skipped?.budget).toEqual({ trimmed: [wide], seconds: 250, limit: budgetOf('S'), size: 'S' })
    expect(budgetLine('prepush', wideLeft.skipped!.budget!)).toContain(`planned at 250 s of its ${budgetOf('S')} s budget by the measured test weights, the card's witnesses first; 1 test files over it are left to CI: ${wide}`)
    expect(planned({ ...all, [wide]: 60 }).skipped?.budget?.trimmed).toEqual([rest])
    expect(planned({ ...all, [heavier]: 160, [wide]: 140 }).skipped?.budget?.trimmed).toEqual([heavier])
  })
})
