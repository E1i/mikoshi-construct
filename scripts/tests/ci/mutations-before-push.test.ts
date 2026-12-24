import type { ChangedCode, MutationGateParts } from '../../ci/gate-mutations.js'
import type { ChildAnswer, ChildOrder } from '../../ci/mutants/run.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { mutationGate, SURVIVED_HEADER, UNCHECKED } from '../../ci/gate-mutations.js'
import { everyLine, MutantGenerator } from '../../ci/mutants/generate.js'
import { runMutants } from '../../ci/mutants/run.js'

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
    testsOf: () => [WHOLE, WITNESS],
    weights: {},
    run: tasks => runMutants(tasks, { start: processThatKills(kills, ran), seconds, lanes: 1 }),
    ...parts,
  }
}

const nothingKills: Kills = () => false

describe('what the mutations of a change say', () => {
  it('a mutation no test kills is named, and the header says that it holds no merge and who records it', async () => {
    const { lines: gate } = await mutationGate(gateParts(SAME, nothingKills))

    expect(gate).toEqual(SURVIVED_ON_SAME)
    expect(SURVIVED_HEADER).toContain('They hold no merge')
    expect(SURVIVED_HEADER).toContain('the bus records each of them after it')
  })

  it('a mutation one of the test files kills says nothing', async () => {
    const ran: string[] = []
    const { lines: gate } = await mutationGate(gateParts(SAME, (_, test) => test === WITNESS, { ran }))

    expect(gate).toEqual([])
    expect(ran).toEqual([NOT_THE_SAME])
  })

  it('mutants past the time limit are printed by number and by list and never as checked', async () => {
    const source = 'export const same = a === b\nexport const word = /x|y/\n'
    const { lines: gate } = await mutationGate(gateParts(source, nothingKills, { seconds: 0 }))

    expect(gate).toEqual([`${UNCHECKED}: 3`, `${FILE}:1 code:===`, `${FILE}:2 regex:drop-branch`, `${FILE}:2 regex:drop-branch`])
  })

  it('a mutant that ran no test is printed as unchecked with its reason', async () => {
    const { lines: gate } = await mutationGate(gateParts(SAME, nothingKills, { testsOf: () => [] }))

    expect(gate).toEqual([`${UNCHECKED}: 1`, `${FILE}:1 code:=== — no test loads its file`])
  })

  it('the surviving branches of one regular expression are one survived line', async () => {
    const source = 'export const said = /^(?:one|two)(?: (?:more|less))? end$/\nexport const other = /x|y/\n'
    const { lines: gate } = await mutationGate(gateParts(source, code => code.includes('(?:one)') || !code.includes('/x|y/')))

    expect(gate.filter(line => line.startsWith('survived: '))).toEqual([`survived: ${FILE}:1 the regular expression without the branches one ¦ more ¦ less and the optional groups (?: (?:more|less))?`])
  })

  it('the survivors of one statement of ordinary code are one survived line, and another statement is another', async () => {
    const { lines: gate } = await mutationGate(gateParts('export const same = a === b && c\nexport const more = d + e\n', nothingKills))

    expect(gate.filter(line => line.startsWith('survived: '))).toEqual([
      `survived: ${FILE}:1 code:&& (&& → ||); code:=== (=== → !==)`,
      `survived: ${FILE}:2 code:+ (+ → -)`,
    ])
  })

  it('a mutant that does not load is unchecked and never named as a survivor', async () => {
    const start = (): MutantProcess => ({
      ask: async message => (message as ChildOrder).order === 'mutant' && (message as { code: string }).code.includes('||') ? answer('broken') : answer('survived'),
      stop: async () => {},
    })
    const { lines: gate } = await mutationGate(gateParts('export const same = a === b && c\n', nothingKills, { run: tasks => runMutants(tasks, { start, seconds: 60, lanes: 1 }) }))

    expect(gate).toEqual([SURVIVED_HEADER, `survived: ${FILE}:1 code:=== (=== → !==)`, `${UNCHECKED}: 1`, `${FILE}:1 code:&&`])
  })

  it('cuts a long mutated text in the survived line', async () => {
    const long = `call(${'a, '.repeat(60)}b)`
    const { lines: gate } = await mutationGate(gateParts(long, nothingKills))

    expect(gate[1]).toBe(`survived: ${FILE}:1 code:drop-statement (${long.slice(0, 80)}… → ;)`)
  })

  it('leaves a mutated text of eighty characters whole', async () => {
    const whole = `call(${'a'.repeat(74)})`
    const { lines: gate } = await mutationGate(gateParts(whole, nothingKills))

    expect(gate[1]).toBe(`survived: ${FILE}:1 code:drop-statement (${whole} → ;)`)
  })

  it('names the first line of a gap that spans several, and a text that starts on a new line without its indent', async () => {
    const { lines: spanning } = await mutationGate(gateParts('export const same = a\n  === b\n  && c\n', nothingKills))
    const { lines: indented } = await mutationGate(gateParts('export const kept = a\n  .filter(b)\n', nothingKills))

    expect(spanning[1]).toBe(`survived: ${FILE}:2 code:&& (&& → ||); code:=== (=== → !==)`)
    expect(indented[1]).toBe(`survived: ${FILE}:1 code:drop-call (.filter(b) → )`)
  })
})
