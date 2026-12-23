import type { ChangedCode, MutationGateParts } from '../../ci/gate-mutations.js'
import type { ChildAnswer, ChildOrder } from '../../ci/mutants/run.js'
import type { Git } from '../../ci/prepush.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { mutationGate, SURVIVED_HEADER, UNCHECKED } from '../../ci/gate-mutations.js'
import { everyLine, MutantGenerator } from '../../ci/mutants/generate.js'
import { runMutants } from '../../ci/mutants/run.js'
import { prepush } from '../../ci/prepush.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const HEAD = 'e'.repeat(40)
const FILE = 'scripts/ci/changed.ts'
const WITNESS = 'scripts/tests/ci/changed-witness.test.ts'
const WHOLE = 'scripts/tests/ci/changed-whole.test.ts'
const SAME = 'export const same = a === b\n'
const NOT_THE_SAME = 'export const same = a !== b\n'
const SURVIVED_ON_SAME = [SURVIVED_HEADER, `survived: ${FILE}:1 code:=== (=== → !==)`]

type Kills = (code: string, test: string) => boolean

let generator: MutantGenerator

beforeAll(async () => {
  generator = await MutantGenerator.load()
})

function answer(outcome: ChildAnswer['outcome']): { kind: 'answer', answer: ChildAnswer } {
  return { kind: 'answer', answer: { outcome, why: null, ms: 1 } }
}

function processThatKills(kills: Kills, ran: string[]): () => MutantProcess {
  return () => {
    let tests: readonly string[] = []
    return {
      ask: async (message) => {
        const order = message as ChildOrder
        if (order.order === 'open')
          tests = order.tests
        if (order.order !== 'mutant')
          return answer('survived')
        ran.push(order.code)
        return answer(tests.some(test => kills(order.code, test)) ? 'killed' : 'survived')
      },
      stop: async () => {},
    }
  }
}

function gateParts(source: string, kills: Kills, rest: Partial<MutationGateParts> & { seconds?: number, ran?: string[] } = {}): MutationGateParts {
  const { seconds = 60, ran = [], ...parts } = rest
  const changed: ChangedCode = new Map([[FILE, everyLine(source)]])
  return {
    changed,
    read: () => source,
    generator,
    catalog: () => ({ full: null, layers: [] }),
    testsOf: () => ({ screen: [WITNESS], confirm: [WHOLE, WITNESS] }),
    weights: {},
    run: tasks => runMutants(tasks, { start: processThatKills(kills, ran), seconds, lanes: 1 }),
    ...parts,
  }
}

const nothingKills: Kills = () => false

function noBus(): never {
  throw new Error('no bus here')
}

async function pushWith(kills: Kills, testStatus: 'passed' | 'failed' = 'passed'): Promise<{ code: number, printed: string }> {
  const printed: string[] = []
  const read: Git = args => args[0] === 'status' ? ` M ${FILE}` : args[0] === 'diff' ? `${FILE}\0` : args[0] === 'rev-parse' ? HEAD : ''
  const code = await prepush({
    argv: ['--round', HEAD],
    git: read,
    ci: { successfulRunsOnMain: noBus },
    cruise: () => new Map([[FILE, []], [WITNESS, [FILE]]]),
    card: () => ({ kind: 'card', card: 1, touches: [FILE], reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS], size: 'M' }),
    testText: () => '',
    exists: () => true,
    lint: () => ({ pid: 1, output: [], stdout: '', stderr: '', status: 0, signal: null }),
    suite: {
      vitest: () => ({ status: testStatus === 'passed' ? 0 : 1, error: null, report: { testResults: [{ name: path.join(REPO_ROOT, WITNESS), status: testStatus, assertionResults: [{ ancestorTitles: [], title: 'holds', status: testStatus, failureMessages: [] }] }] } }),
      liveness: () => [],
      queue: async step => step(),
    },
    log: line => printed.push(line),
    root: path.join(REPO_ROOT, 'no-such-tree'),
    bus: { open: noBus, appendEvent: noBus },
    busPath: path.join(REPO_ROOT, 'no-such-tree', 'bus.db'),
    map: { files: {}, folders: {} },
    mutations: () => mutationGate(gateParts(SAME, kills)),
  })
  return { code, printed: printed.join('\n') }
}

describe('the card session kills the mutations of the lines it changed before its push', () => {
  it('a confirmed survivor is printed and leaves the gate green', async () => {
    const { code, printed } = await pushWith(nothingKills)

    expect(printed).toContain(SURVIVED_ON_SAME.join('\n'))
    expect(code).toBe(0)
  })

  it('red tests stay red and start no mutation', async () => {
    const { code, printed } = await pushWith(nothingKills, 'failed')

    expect(code).toBe(1)
    expect(printed).not.toContain('survived: ')
  })

  it('a mutation no test kills is named with what to do about it, the test first', async () => {
    const gate = await mutationGate(gateParts(SAME, nothingKills))

    expect(gate).toEqual(SURVIVED_ON_SAME)
    expect(SURVIVED_HEADER).toContain('Make a test kill them')
    expect(SURVIVED_HEADER).toContain('word for word in the body of the pull request')
  })

  it('a mutation a witness kills leaves the gate green and says nothing', async () => {
    const ran: string[] = []
    const gate = await mutationGate(gateParts(SAME, (_, test) => test === WITNESS, { ran }))

    expect(gate).toEqual([])
    expect(ran).toEqual([NOT_THE_SAME])
  })

  it('a survivor of the screen that the whole test files kill does not turn the gate red', async () => {
    const ran: string[] = []
    const gate = await mutationGate(gateParts(SAME, (_, test) => test === WHOLE, { ran }))

    expect(gate).toEqual([])
    expect(ran).toEqual([NOT_THE_SAME, NOT_THE_SAME])
  })

  it('mutants past the budget of the size are printed by number and by list and never as checked', async () => {
    const source = 'export const same = a === b\nexport const word = /x|y/\n'
    const gate = await mutationGate(gateParts(source, nothingKills, { seconds: 0 }))

    expect(gate).toEqual([`${UNCHECKED}: 3`, `${FILE}:1 code:===`, `${FILE}:2 regex:drop-branch`, `${FILE}:2 regex:drop-branch`])
  })

  it('a mutant that ran no test is printed as unchecked with its reason', async () => {
    const gate = await mutationGate(gateParts(SAME, nothingKills, { testsOf: () => ({ screen: [], confirm: [] }) }))

    expect(gate).toEqual([`${UNCHECKED}: 1`, `${FILE}:1 code:=== — no test loads its file`])
  })

  it('the surviving branches of one regular expression are one survived line', async () => {
    const source = 'export const said = /^(?:one|two)(?: (?:more|less))? end$/\nexport const other = /x|y/\n'
    const gate = await mutationGate(gateParts(source, code => code.includes('(?:one)') || !code.includes('/x|y/')))

    expect(gate.filter(line => line.startsWith('survived: '))).toEqual([`survived: ${FILE}:1 the regular expression without the branches one ¦ more ¦ less and the optional groups (?: (?:more|less))?`])
  })

  it('the survivors of one statement of ordinary code are one survived line, and another statement is another', async () => {
    const gate = await mutationGate(gateParts('export const same = a === b && c\nexport const more = d + e\n', nothingKills))

    expect(gate.filter(line => line.startsWith('survived: '))).toEqual([
      `survived: ${FILE}:1 code:&& (&& → ||); code:=== (=== → !==)`,
      `survived: ${FILE}:2 code:+ (+ → -)`,
    ])
  })

  it('a line names the survivors of its gap the whole test files did not judge, and lists them as unchecked too', async () => {
    const run: MutationGateParts['run'] = async tasks => tasks.map((_, at) => at === 0 ? { outcome: 'survived', why: null, screened: true } : { outcome: 'unchecked', why: null, screened: at === 1 })
    const gate = await mutationGate(gateParts('export const word = /x|y|z/\n', nothingKills, { run }))

    expect(gate[1]).toBe(`survived: ${FILE}:1 the regular expression without the branches x; the witnesses do not kill these either, and the whole test files did not judge them: the regular expression without the branches y`)
    expect(gate.slice(2)).toEqual([`${UNCHECKED}: 2`, `${FILE}:1 regex:drop-branch`, `${FILE}:1 regex:drop-branch`])
  })

  it('cuts a long mutated text in the survived line', async () => {
    const long = `call(${'a, '.repeat(60)}b)`
    const gate = await mutationGate(gateParts(long, nothingKills))

    expect(gate[1]).toBe(`survived: ${FILE}:1 code:drop-statement (${long.slice(0, 80)}… → ;)`)
  })

  it('leaves a mutated text of eighty characters whole', async () => {
    const whole = `call(${'a'.repeat(74)})`
    const gate = await mutationGate(gateParts(whole, nothingKills))

    expect(gate[1]).toBe(`survived: ${FILE}:1 code:drop-statement (${whole} → ;)`)
  })

  it('names the first line of a gap that spans several, and a text that starts on a new line without its indent', async () => {
    const spanning = await mutationGate(gateParts('export const same = a\n  === b\n  && c\n', nothingKills))
    const indented = await mutationGate(gateParts('export const kept = a\n  .filter(b)\n', nothingKills))

    expect(spanning[1]).toBe(`survived: ${FILE}:2 code:&& (&& → ||); code:=== (=== → !==)`)
    expect(indented[1]).toBe(`survived: ${FILE}:1 code:drop-call (.filter(b) → )`)
  })
})
