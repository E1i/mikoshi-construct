import type { GateMatrix, GateMutation, MutatedChange, MutationGateParts } from '../../ci/gate-mutations.js'
import type { MutantTask } from '../../ci/mutants/run.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { isMutated, mutationGate, mutationStep, remainingSeconds, SURVIVED_HEADER, testsOfChange, UNCHECKED } from '../../ci/gate-mutations.js'
import { MutantGenerator } from '../../ci/mutants/generate.js'
import { changedCode } from '../../ci/prepush.js'
import { budgetOf } from '../../ci/select.js'

const FILE = 'scripts/ci/a.ts'
const OTHER_FILE = 'scripts/ci/b.ts'
const WITNESS = 'scripts/tests/ci/a.test.ts'
const IMPORTER = 'scripts/tests/ci/importer.test.ts'
const FAR = 'scripts/tests/ci/far.test.ts'
const SOURCE = 'export const ok = flag\nexport const word = /x|y/\nexport const both = c && d\n'
const NO_LINES = new Map([[FILE, new Set<number>()]])

let generator: MutantGenerator

beforeAll(async () => {
  generator = await MutantGenerator.load()
})

function mutation(change: Partial<GateMutation> = {}): GateMutation {
  return { file: FILE, operator: 'flag → other', find: 'ok = flag', replacement: 'ok = other', killedBy: IMPORTER, ...change }
}

function matrixOf(...mutations: GateMutation[]): GateMatrix {
  return { full: null, layers: [{ mutations }] }
}

function gateParts(rest: Partial<MutationGateParts>, ran: MutantTask[] = []): MutationGateParts {
  return {
    changed: NO_LINES,
    touched: [FILE],
    read: () => SOURCE,
    generator,
    catalog: () => matrixOf(),
    testsOf: (_, killedBy) => ({ screen: [WITNESS], confirm: [killedBy ?? FAR, WITNESS] }),
    weights: { [WITNESS]: 2, [IMPORTER]: 3, [FAR]: 7 },
    run: async (tasks) => {
      ran.push(...tasks)
      return tasks.map(() => ({ outcome: 'survived', why: null, screened: true }))
    },
    ...rest,
  }
}

describe('the pre-push gate runs the catalog mutations on the touched files', () => {
  it('a surviving mutation of the catalog on a touched file, on a line the change left alone, is named and does not hold the push', async () => {
    const ran: MutantTask[] = []
    const gate = await mutationGate(gateParts({ catalog: () => matrixOf(mutation(), mutation({ file: OTHER_FILE }), mutation({ killedBy: null }), mutation({ find: null }), mutation({ replacement: null })) }, ran))

    expect(ran).toEqual([{ file: FILE, code: SOURCE.replace('ok = flag', 'ok = other'), gap: `${FILE}:0-22`, rank: 2, cost: 5, screen: [WITNESS], confirm: [IMPORTER, WITNESS] }])
    expect(gate).toEqual([SURVIVED_HEADER, `survived: ${FILE}:1 flag → other (ok = flag → ok = other)`])
  })

  it('queues ordinary code first, regular expressions after it and the catalog last', async () => {
    const ran: MutantTask[] = []
    await mutationGate(gateParts({ changed: new Map([[FILE, new Set([1, 2, 3])]]), catalog: () => matrixOf(mutation()) }, ran))

    expect(ran.map(({ rank, cost }) => `${rank} ${cost}`)).toEqual(['0 9', '1 9', '1 9', '2 5'])
  })

  it('queues the ordinary code of every file before the regular expressions of any', async () => {
    const ran: MutantTask[] = []
    const lines = new Set([2, 3])
    await mutationGate(gateParts({ changed: new Map([[FILE, lines], [OTHER_FILE, lines]]) }, ran))

    expect(ran.map(({ file, rank }) => `${rank} ${file}`)).toEqual([`0 ${FILE}`, `0 ${OTHER_FILE}`, `1 ${FILE}`, `1 ${FILE}`, `1 ${OTHER_FILE}`, `1 ${OTHER_FILE}`])
  })

  it('a mutation whose text is not in the file exactly once is unchecked with the reason', async () => {
    const gate = await mutationGate(gateParts({ catalog: () => matrixOf(mutation({ find: 'gone' }), mutation({ find: 'export' }), mutation({ find: '' })) }))

    expect(gate).toEqual([`${UNCHECKED}: 3`, ...Array.from({ length: 3 }).fill(`${FILE}:? flag → other — the find text of the check catalog does not occur exactly once`)])
  })

  it.each(['eslint.config.mjs', '.claude/agents/brief.md', WITNESS])('a mutation of the catalog on %s, which the generator leaves alone, still runs', async (file) => {
    const ran: MutantTask[] = []
    const gate = await mutationGate(gateParts({ changed: new Map(), touched: [file], catalog: () => matrixOf(mutation({ file }), mutation({ file, find: 'gone' })) }, ran))

    expect(ran.map(task => task.file)).toEqual([file])
    expect(gate).toEqual([SURVIVED_HEADER, `survived: ${file}:1 flag → other (ok = flag → ok = other)`, `${UNCHECKED}: 1`, `${file}:? flag → other — the find text of the check catalog does not occur exactly once`])
  })

  it('an unreadable catalog or a full run leaves only the mutations of the catalog unchecked', async () => {
    const changed = new Map([[FILE, new Set([3])]])
    const noBus = (): GateMatrix => {
      throw new Error('no bus')
    }
    const killed: MutationGateParts['run'] = async tasks => tasks.map(() => ({ outcome: 'killed', why: null, screened: true }))

    expect(await mutationGate(gateParts({ changed, catalog: noBus, run: killed }))).toEqual([`${UNCHECKED}: the check catalog could not be read: no bus`])
    expect(await mutationGate(gateParts({ changed, catalog: () => ({ ...matrixOf(mutation()), full: 'a root config changed' }), run: killed }))).toEqual([`${UNCHECKED}: the change reaches a full run (a root config changed), which has no layered mutations of the check catalog`])
    expect(await mutationGate(gateParts({ changed, catalog: noBus }))).toContain(SURVIVED_HEADER)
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

  it('screens on the witnesses that reach the file and confirms on them and its importers, without a test left out here', () => {
    const graph = new Map([
      [WITNESS, ['scripts/ci/between.ts']],
      ['scripts/ci/between.ts', [FILE]],
      [IMPORTER, [FILE]],
      [FAR, [OTHER_FILE]],
      ['scripts/tests/ci/listed.test.ts', [FILE]],
      ['scripts/tests/bus/helper.ts', [FILE]],
      [FILE, ['scripts/ci/between.ts']],
      [OTHER_FILE, []],
    ])
    const testsOf = testsOfChange(graph, [WITNESS, WITNESS, FAR, 'scripts/tests/ci/unwritten.test.ts'], ['scripts/tests/ci/listed.test.ts'])

    expect(testsOf(FILE)).toEqual({ screen: [WITNESS], confirm: [WITNESS, IMPORTER].sort() })
    expect(testsOf(FILE, FAR)).toEqual({ screen: [WITNESS], confirm: [WITNESS, FAR, IMPORTER].sort() })
    expect(testsOf(FILE, 'scripts/tests/ci/unwritten.test.ts').confirm).toEqual([WITNESS, IMPORTER].sort())
    expect(testsOf('scripts/ci/nobody.ts')).toEqual({ screen: [], confirm: [] })
  })

  it('screens on several witnesses in one order whatever the card lists first, and never on one left out here', () => {
    const graph = new Map([[WITNESS, [FILE]], [IMPORTER, [FILE]], [FILE, []]])

    expect(testsOfChange(graph, [IMPORTER, WITNESS], [])(FILE).screen).toEqual([WITNESS, IMPORTER])
    expect(testsOfChange(graph, [IMPORTER, WITNESS], [IMPORTER])(FILE)).toEqual({ screen: [WITNESS], confirm: [WITNESS] })
  })

  it('takes the changed lines from the diff against the base, and every line of a file git does not track', () => {
    const asked: string[] = []
    const lines = changedCode([FILE, OTHER_FILE], 'base', (args) => {
      asked.push(args.join(' '))
      return args[0] === 'diff' ? '@@ -1 +2 @@' : `${OTHER_FILE}\0`
    }, () => 'a\nb')

    expect([...lines].map(([file, changed]) => [file, [...changed]])).toEqual([[FILE, [2]], [OTHER_FILE, [1, 2]]])
    expect(asked).toEqual(['ls-files --others --exclude-standard -z', `diff --no-ext-diff --no-renames -U0 base -- ${FILE}`])
  })

  it('leaves the mutations what the budget of the size has after the tests, by the clock and never past it', () => {
    expect(remainingSeconds('S', 90)).toBe(budgetOf('S') - 90)
    expect(remainingSeconds('S', 280)).toBe(budgetOf('S') - 280)
    expect(remainingSeconds('M', 100)).toBe(budgetOf('M') - 100)
    expect(remainingSeconds(undefined, 5000)).toBe(0)
  })
})

describe('the step of the gate', () => {
  const change = { changed: [FILE], base: 'base', graph: new Map(), seconds: 45 }

  it('hands the change with the witnesses of the card on, prints what it says', async () => {
    const asked: MutatedChange[] = []
    const lines: string[] = []
    const step = (said: string[]) => mutationStep(change, { witnesses: [WITNESS] }, {
      log: line => lines.push(line),
      mutations: async (given) => {
        asked.push(given)
        return said
      },
    })

    await step(['one', 'two'])
    await step([])
    expect(asked).toEqual(Array.from({ length: 2 }).fill({ ...change, witnesses: [WITNESS] }))
    expect(lines).toEqual(['one\ntwo'])
  })

  it('a step that falls is said and thrown at nobody', async () => {
    const lines: string[] = []
    await mutationStep(change, { witnesses: [] }, { log: line => lines.push(line), mutations: () => Promise.reject(new Error('no typescript')) })

    expect(lines).toEqual([`${UNCHECKED}: the mutation step fell: no typescript`])
  })

  it('a branch with no card runs no mutation', async () => {
    const lines: string[] = []
    const log = (line: string) => lines.push(line)
    await mutationStep(change, null, { log, mutations: async () => ['ran'] })
    await mutationStep(change, { witnesses: [] }, { log })

    expect(lines).toEqual([])
  })
})
