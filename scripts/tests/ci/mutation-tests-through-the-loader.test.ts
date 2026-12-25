import type { Graph } from '../../ci/layers.js'
import type { MutantTask } from '../../ci/mutants/run.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { mutationGate, OPERATOR_GROUPS, rankOf, testsOfChange } from '../../ci/gate-mutations.js'
import { reverseGraph } from '../../ci/layers.js'
import { everyLine, MutantGenerator } from '../../ci/mutants/generate.js'
import { NO_TEST_LOADS_IT, runMutants } from '../../ci/mutants/run.js'
import { cruise } from '../../ci/select.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const REQUESTS = 'scripts/window/requests/'
const CRUISE_MS = 120_000

const FILE = 'scripts/ci/deep.ts'
const LOADER = 'scripts/ci/loader.ts'
const ROOT = 'scripts/ci/root.ts'
const NEAR = 'scripts/tests/ci/near.test.ts'
const FAR = 'scripts/tests/ci/far.test.ts'
const DIRECT = 'scripts/tests/ci/direct.test.ts'

const EVERY_OPERATOR = [
  'const pattern = /x|y(?:z)?/',
  'const n = 1',
  'const b = true',
  'const sums = [a + c, a - c]',
  'const compared = [a === c, a !== c, a < c, a <= c, a > c, a >= c]',
  'const logic = [a && c, a || c, a ?? c]',
  'const calls = [list.filter(f), list.some(f)]',
  'if (!ready)',
  '  start()',
].join('\n')
const NAMED_OPERATOR = /'((?:code|regex):[\w-]+)'/g
const SWAPPED_SIGNS = /const SWAPPED: [^=]+= \{([^}]+)\}/
const SIGN = /'([^']+)':/g

let generator: MutantGenerator

beforeAll(async () => {
  generator = await MutantGenerator.load()
})

function operatorsNamedByTheGenerator(): string[] {
  const source = readFileSync(path.join(REPO_ROOT, 'scripts/ci/mutants/generate.ts'), 'utf8')
  const signs = [...SWAPPED_SIGNS.exec(source)![1]!.matchAll(SIGN)].map(([, sign]) => `code:${sign}`)
  return [...new Set([...[...source.matchAll(NAMED_OPERATOR)].map(([, operator]) => operator!), ...signs])].sort()
}

describe('the tests of a mutated file', () => {
  it('a file of the window requests finds tests through the module that loads it', () => {
    const graph = cruise()
    const importers = reverseGraph(graph)
    const testsOf = testsOfChange(graph)
    const requests = [...graph.keys()].filter(file => file.startsWith(REQUESTS))
    const throughALoader = requests.filter(file => !(importers.get(file) ?? []).some(each => each.endsWith('.test.ts')))

    expect(throughALoader.length).toBeGreaterThan(0)
    expect(requests.filter(file => testsOf(file).length === 0)).toEqual([])
  }, CRUISE_MS)

  it('a file no test reaches keeps the reason that no test loads it', async () => {
    const graph: Graph = new Map([[LOADER, [FILE]], [FILE, [ROOT]], [ROOT, [LOADER]], [NEAR, []]])
    const reading = await mutationGate({
      changed: new Map([[FILE, new Set([1])]]),
      read: () => 'export const ok = a === b\n',
      generator,
      testsOf: testsOfChange(graph),
      weights: {},
      run: tasks => runMutants(tasks, { seconds: 1, start: () => {
        throw new Error('no process starts for a file with no test')
      } }),
    })

    expect(reading).toMatchObject({ judged: 0, survivors: [], unchecked: [{ file: FILE, operator: 'code:===', reason: NO_TEST_LOADS_IT }] })
  })

  it('only the nearest step with tests is taken and direct tests stay as they are', () => {
    const through: [string, string[]][] = [[LOADER, [FILE]], [ROOT, [LOADER]], [FAR, [ROOT]]]

    expect(testsOfChange(new Map([...through, [NEAR, [LOADER]]]))(FILE)).toEqual([NEAR])
    expect(testsOfChange(new Map([...through, [NEAR, [LOADER]], [DIRECT, [FILE]]]))(FILE)).toEqual([DIRECT])
    expect(testsOfChange(new Map([...through, [FILE, [ROOT]]]))(FILE)).toEqual([FAR])
    expect(testsOfChange(new Map([...through, [NEAR, [ROOT]]]))(FILE)).toEqual([FAR, NEAR])
  })
})

describe('the order of a run', () => {
  it('conditions and calls run before numbers and every operator has a place', async () => {
    const ran: MutantTask[] = []
    await mutationGate({
      changed: new Map([[FILE, everyLine(EVERY_OPERATOR)]]),
      read: () => EVERY_OPERATOR,
      generator,
      testsOf: () => [NEAR],
      weights: {},
      run: async (tasks) => {
        ran.push(...tasks)
        return tasks.map(() => ({ outcome: 'killed', why: null, screened: false }))
      },
    })
    const emitted = [...new Set(generator.mutantsOf(EVERY_OPERATOR, everyLine(EVERY_OPERATOR)).map(({ operator }) => operator))].sort()
    const ranks = ran.map(({ rank }) => rank)

    expect(emitted).toEqual(operatorsNamedByTheGenerator())
    expect(OPERATOR_GROUPS.flat().sort()).toEqual(emitted)
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    expect(new Set(ranks)).toEqual(new Set([0, 1, 2]))
    expect(['code:condition-true', 'code:===', 'code:&&', 'code:drop-not', 'code:drop-statement', 'code:drop-call'].map(rankOf)).toEqual([0, 0, 0, 0, 0, 0])
    expect(['code:number', 'code:boolean', 'regex:drop-branch', 'code:not-placed'].map(rankOf)).toEqual([1, 1, 2, 3])
  })
})
