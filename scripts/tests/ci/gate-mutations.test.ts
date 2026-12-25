import type { MutationGateParts } from '../../ci/gate-mutations.js'
import type { MutantTask } from '../../ci/mutants/run.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { isMutated, mutationGate, NO_REASON_GIVEN, SURVIVED_HEADER, testsOfChange, TIME_RAN_OUT, UNCHECKED } from '../../ci/gate-mutations.js'
import { changedCode } from '../../ci/mutants/ci-run.js'
import { MutantGenerator } from '../../ci/mutants/generate.js'
import { parseSurvivors, survivorsText } from '../../ci/mutants/survivors.js'

const FILE = 'scripts/ci/a.ts'
const OTHER_FILE = 'scripts/ci/b.ts'
const WITNESS = 'scripts/tests/ci/a.test.ts'
const IMPORTER = 'scripts/tests/ci/importer.test.ts'
const FAR = 'scripts/tests/ci/far.test.ts'
const SOURCE = 'export const ok = flag\nexport const word = /x|y/\nexport const both = c && d\n'

let generator: MutantGenerator

beforeAll(async () => {
  generator = await MutantGenerator.load()
})

function gateParts(rest: Partial<MutationGateParts>, ran: MutantTask[] = []): MutationGateParts {
  return {
    changed: new Map([[FILE, new Set([1, 2, 3])]]),
    read: () => SOURCE,
    generator,
    testsOf: () => [IMPORTER, WITNESS],
    weights: { [WITNESS]: 2, [IMPORTER]: 3, [FAR]: 7 },
    run: async (tasks) => {
      ran.push(...tasks)
      return tasks.map(() => ({ outcome: 'survived', why: null, screened: false }))
    },
    ...rest,
  }
}

describe('the order and the shape of the mutants of a change', () => {
  it('judges a mutant by the whole test files that import its file, with no screen, at their summed weight', async () => {
    const ran: MutantTask[] = []
    await mutationGate(gateParts({ changed: new Map([[FILE, new Set([3])]]) }, ran))

    expect(ran).toEqual([{ file: FILE, code: SOURCE.replace('&&', '||'), gap: expect.stringContaining(`${FILE}:`), rank: 0, cost: 5, screen: [], confirm: [IMPORTER, WITNESS] }])
  })

  it('queues the ordinary code of every file before the regular expressions of any', async () => {
    const ran: MutantTask[] = []
    const lines = new Set([2, 3])
    await mutationGate(gateParts({ changed: new Map([[FILE, lines], [OTHER_FILE, lines]]) }, ran))

    expect(ran.map(({ file, rank }) => `${rank} ${file}`)).toEqual([`0 ${FILE}`, `0 ${OTHER_FILE}`, `1 ${FILE}`, `1 ${FILE}`, `1 ${OTHER_FILE}`, `1 ${OTHER_FILE}`])
  })

  it('counts a mutant as judged when it was killed or survived, and as unchecked otherwise', async () => {
    const outcomes = ['killed', 'survived', 'unchecked'] as const
    const reading = await mutationGate(gateParts({ run: async tasks => tasks.map((_, at) => ({ outcome: outcomes[at]!, why: null, screened: false })) }))

    expect(reading).toMatchObject({ judged: 2, survivors: [{ file: FILE, line: 2 }], unchecked: [{ file: FILE, line: 2, operator: 'regex:drop-branch', source: 'export const word = /x|y/', reason: TIME_RAN_OUT }] })
    expect(reading.unchecked[0]!.replacement).toMatch(/^export const word = \/[xy]\/$/)
    expect(reading.lines).toEqual([SURVIVED_HEADER, expect.stringContaining(`survived: ${FILE}:2 `), `${UNCHECKED}: 1`, `${FILE}:2 regex:drop-branch`])
  })

  it('an unchecked mutant keeps its own reason, and an empty one gets a reason the artifact is read with', async () => {
    const whys = ['its process ended', '', null]
    const { unchecked } = await mutationGate(gateParts({ run: async tasks => tasks.map((_, at) => ({ outcome: 'unchecked', why: whys[at]!, screened: false })) }))

    expect(unchecked.map(({ reason }) => reason)).toEqual(['its process ended', NO_REASON_GIVEN, TIME_RAN_OUT])
    expect(parseSurvivors(survivorsText('a'.repeat(40), unchecked, []))).toMatchObject({ read: { unchecked } })
  })
})

describe('what the gate mutates and with which tests', () => {
  it.each([
    [FILE, true],
    ['src/cli.ts', true],
    ['scripts/construct/tool.mjs', true],
    [WITNESS, false],
    ['scripts/tests/bus/bus-fake.ts', false],
    ['tests/helper.ts', false],
    ['src/types.d.ts', false],
    ['scripts/contract/factory/module-owns.ts', false],
    ['scripts/ci/test-weights.json', false],
    ['eslint.config.mjs', false],
  ])('%s is mutated: %s', (file, expected) => {
    expect(isMutated(file)).toBe(expected)
  })

  it('judges a file by every test file that imports it, and by nothing else', () => {
    const graph = new Map([
      [WITNESS, ['scripts/ci/between.ts']],
      ['scripts/ci/between.ts', [FILE]],
      [IMPORTER, [FILE]],
      [FAR, [FILE, OTHER_FILE]],
      ['scripts/tests/bus/helper.ts', [FILE]],
      [FILE, []],
      [OTHER_FILE, []],
    ])
    const testsOf = testsOfChange(graph)

    expect(testsOf(FILE)).toEqual([FAR, IMPORTER])
    expect(testsOf(OTHER_FILE)).toEqual([FAR])
    expect(testsOf('scripts/ci/nobody.ts')).toEqual([])
  })

  it('takes the changed lines of each file from the diff of the checked out commit against the base', () => {
    const asked: string[] = []
    const lines = changedCode([FILE, OTHER_FILE], 'base', (args) => {
      asked.push(args.join(' '))
      return args.at(-1) === FILE ? '@@ -1 +2 @@' : '@@ -1,0 +4,2 @@'
    })

    expect([...lines].map(([file, changed]) => [file, [...changed]])).toEqual([[FILE, [2]], [OTHER_FILE, [4, 5]]])
    expect(asked).toEqual([FILE, OTHER_FILE].map(file => `diff --no-ext-diff --no-renames -U0 base HEAD -- ${file}`))
  })
})
