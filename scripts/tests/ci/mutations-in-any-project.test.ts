import type { MutatedProject } from '../../ci/mutants/project.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runMutationsInCi } from '../../ci/mutants/ci-run.js'
import { everyLine, MutantGenerator } from '../../ci/mutants/generate.js'
import { takenFromRange } from '../../ci/mutants/night-backlog.js'
import { projectAt } from '../../ci/mutants/project.js'
import { SURVIVORS_FILE } from '../../ci/mutants/survivors.js'
import { NO_DATA_WEIGHT, weightOf } from '../../ci/shard.js'
import { InMemoryCi } from '../../ports/ci-reading.js'

const REPOSITORY = path.resolve(import.meta.dirname, '..', '..', '..')
const HEAD = 'a'.repeat(40)
const REAL_RUN_MS = 120_000
const FILE = 'lib/price.ts'
const TEST = 'lib/price.spec.ts'
const VIEW = 'lib/view.tsx'
const TOOLS = ['typescript', 'vitest']
const LOADER_OF_THE_SOURCES = 'tsx'

const PROJECT: Readonly<Record<string, string>> = {
  'package.json': '{ "type": "module" }',
  'tsconfig.json': '{ "compilerOptions": { "module": "nodenext", "paths": { "@/*": ["./lib/*"] } } }',
  'vitest.config.mjs': 'import path from "node:path"\nexport default { resolve: { alias: { "@": path.resolve(import.meta.dirname, "lib") } } }\n',
  [FILE]: 'export const cheap = (price: number): boolean => price < 10\nexport const free = (price: number): boolean => price === 0\n',
  [TEST]: 'import { expect, it } from "vitest"\nimport { cheap, free } from "./price.js"\nit("knows a cheap price", () => expect(cheap(5)).toBe(true))\nit("knows a free one", () => expect(free(0)).toBe(true))\n',
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function projectWith(files: Readonly<Record<string, string>>, tools: readonly string[] = TOOLS): { root: string, project: MutatedProject } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mutations-in-any-project-')))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  mkdirSync(path.join(root, 'node_modules'))
  for (const tool of [...tools, LOADER_OF_THE_SOURCES])
    symlinkSync(realpathSync(path.join(REPOSITORY, 'node_modules', tool)), path.join(root, 'node_modules', tool))
  return { root, project: projectAt(root, () => Object.keys(files).map(file => `${file}\0`).join('')) }
}

async function run(project: MutatedProject, changed: readonly string[]): Promise<{ printed: string[], out: string }> {
  const printed: string[] = []
  const out = path.join(project.root, 'out', SURVIVORS_FILE)
  await runMutationsInCi({
    project,
    out,
    log: line => printed.push(line),
    read: (args) => {
      if (args[0] === 'rev-parse')
        return `${HEAD}\n`
      return args.includes('--name-only') ? changed.map(file => `${file}\0`).join('') : '@@ -1,2 +1,2 @@'
    },
  })
  return { printed, out }
}

describe('the mutation run of a project that is not this repository', () => {
  it('a project without dependency-cruiser and without weights gets its mutations judged', async () => {
    const { project } = projectWith(PROJECT)
    const { printed, out } = await run(project, [FILE, TEST, 'vitest.config.mjs'])

    expect(printed.at(-1)).toMatch(new RegExp(`^mutations on ${HEAD}: 1 changed files, 4 judged, 2 survived, 0 unchecked, `))
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({
      head: HEAD,
      unchecked: [],
      survivors: [{ file: FILE, line: 1, operator: 'code:<' }, { file: FILE, line: 1, operator: 'code:number' }],
    })
  }, REAL_RUN_MS)

  async function refusedWithout(missing: string): Promise<void> {
    const { root, project } = projectWith(PROJECT, TOOLS.filter(tool => tool !== missing))

    await expect(run(project, [FILE])).rejects.toThrow(new RegExp(`^${missing} is missing in ${root}: .*install ${missing} there$`))
    expect(existsSync(path.join(root, 'out'))).toBe(false)
  }

  it('a project without vitest is refused with the name of what is missing', () => refusedWithout('vitest'))

  it('a project without typescript is refused with the name of what is missing', () => refusedWithout('typescript'))

  it('an installed vitest that gives no vitest/node is refused with its name', () => {
    const { root, project } = projectWith(PROJECT, ['typescript'])
    mkdirSync(path.join(root, 'node_modules', 'vitest'))
    writeFileSync(path.join(root, 'node_modules', 'vitest', 'package.json'), '{ "name": "vitest", "exports": { ".": "./index.js" } }')

    expect(() => project.requireVitest()).toThrow(`the vitest of ${root} gives no vitest/node: `)
  })

  it('a night takes from a merged pull request the files the project mutates', async () => {
    const { project } = projectWith(PROJECT)
    const ci = new InMemoryCi({ closed: [{ number: 7, head: HEAD, merge: HEAD, updatedAt: '2026-12-20T10:00:00Z' }] })
    const read = (args: readonly string[]): string => {
      if (args[0] === 'show')
        return PROJECT[FILE]!
      return args.includes('--name-only') ? `${FILE}\0${TEST}\0scripts/ci/untracked.ts\0` : '@@ -1 +1 @@'
    }
    const { left } = takenFromRange(ci, { from: 7, to: 7 }, { read, project, generator: await MutantGenerator.load() })

    expect(left.map(({ file, operator }) => `${file} ${operator}`)).toEqual([`${FILE} code:<`, `${FILE} code:number`])
  })
})

describe('what a project says of its files', () => {
  it.each([
    [FILE, true],
    [VIEW, true],
    ['server.js', true],
    ['packages/a/src/b.mts', true],
    ['packages/a/app.config.ts', true],
    ['lib/not-tracked.ts', false],
    ['lib/types.d.ts', false],
    [TEST, false],
    ['lib/__tests__/helper.ts', false],
    ['tests/setup.ts', false],
    ['test/setup.js', false],
    ['vitest.config.mjs', false],
    ['.eslintrc.cjs', false],
    ['README.md', false],
  ])('%s is mutated: %s', (file, expected) => {
    const tracked = [FILE, VIEW, 'server.js', 'packages/a/src/b.mts', 'packages/a/app.config.ts', 'lib/types.d.ts', TEST, 'lib/__tests__/helper.ts', 'tests/setup.ts', 'test/setup.js', 'vitest.config.mjs', '.eslintrc.cjs', 'README.md']

    expect(projectAt(REPOSITORY, () => tracked.join('\0')).isMutated(file)).toBe(expected)
  })

  it('weighs every test by the default without a weights file and by the file when there is one', () => {
    const weights = JSON.stringify({ [TEST]: 9 })

    expect(weightOf(TEST, projectWith(PROJECT).project.weights())).toBe(NO_DATA_WEIGHT)
    expect(weightOf(TEST, projectWith({ ...PROJECT, 'scripts/ci/test-weights.json': weights }).project.weights())).toBe(9)
  })

  it('reads JSX in a file that may hold it, and no JSX in plain TypeScript', async () => {
    const generator = await MutantGenerator.load()
    const view = 'export const View = () => <p title="a">{a === b ? 1 : c}</p>\n'
    const cast = 'export const same = <boolean>(a === b)\n'
    const operatorsOf = (source: string, file: string): string[] => generator.mutantsOf(source, everyLine(source), file).map(({ operator }) => operator)

    expect(operatorsOf(view, VIEW)).toEqual(['code:condition-true', 'code:condition-false', 'code:===', 'code:number'])
    expect(operatorsOf(view, 'lib/view.js')).toEqual(operatorsOf(view, VIEW))
    expect(operatorsOf(cast, FILE)).toEqual(['code:==='])
  })
})

describe('the import graph of a project', () => {
  it('the import graph follows a path alias and a .js suffix to the TypeScript file', async () => {
    const { project } = projectWith({
      ...PROJECT,
      'lib/alias.test.ts': 'import { free } from "@/price"\nimport type { Shape } from "@/shapes/index.js"\n',
      'lib/shapes/index.ts': 'export * from "../price.js"\nconst later = () => import("../view")\n',
      [VIEW]: 'export const view = require("./gone")\nimport "node:path"\n',
    })
    const graph = await project.graph()

    expect(graph.get(TEST)).toEqual([FILE])
    expect(graph.get('lib/alias.test.ts')).toEqual([FILE, 'lib/shapes/index.ts'])
    expect(graph.get('lib/shapes/index.ts')).toEqual([FILE, VIEW])
    expect(graph.get(VIEW)).toEqual([])
  })

  it('takes the nearest tsconfig of each file, and follows a described JavaScript file to its code', async () => {
    const { project } = projectWith({
      ...PROJECT,
      'packages/a/tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
      'packages/a/src/price.js': 'export const price = 1\n',
      'packages/a/src/price.d.ts': 'export const price: number\n',
      'packages/a/src/price.test.ts': 'import { price } from "@/price"\n',
    })

    expect((await project.graph()).get('packages/a/src/price.test.ts')).toEqual(['packages/a/src/price.js'])
  })

  it('leaves out a tracked file that is not in the tree', async () => {
    const { root } = projectWith(PROJECT)
    const graph = await projectAt(root, () => `${FILE}\0lib/deleted.ts\0`).graph()

    expect([...graph.keys()]).toEqual([FILE])
  })
})
