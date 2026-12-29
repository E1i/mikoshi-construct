import type { PackHost } from '../../ci/mutants/packs.js'
import type { ChildOrder } from '../../ci/mutants/run.js'
import type { PackOutcomes } from '../../ci/mutants/survivors.js'
import type { MutantProcess, MutantReply } from '../../ports/mutant-process.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TIME_RAN_OUT } from '../../ci/gate-mutations.js'
import { runMutationsInCi } from '../../ci/mutants/ci-run.js'
import { everyLine, MutantGenerator } from '../../ci/mutants/generate.js'
import { judgePacks, mutationIdsIn, NO_FILE_MAKES_IT } from '../../ci/mutants/packs.js'
import { projectAt } from '../../ci/mutants/project.js'
import { mutantChild } from '../../ci/mutants/run.js'
import { survivorOf } from '../../ci/mutants/survivors.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const PACKS_DIR = 'scripts/tests/mutations'
const MODULE_FILES = 'contract/module-files.json'
const HEAD = 'a'.repeat(40)
const CODE = 'scripts/nodes/merge/sum.ts'
const ELSEWHERE = 'src/elsewhere.ts'
const PACK = `${PACKS_DIR}/node-merge-9001.test.ts`
const SOURCE = 'export const sum = (a: number, b: number): number => a + b\nexport const large = (value: number): boolean => value > 10\n'
const ELSEWHERE_SOURCE = 'export const less = (a: number): boolean => a < 1\n'
const LOADED_MACHINE_MS = 120_000
const NEVER_MADE = 'f'.repeat(64)

const roots: string[] = []
let generator: MutantGenerator
let sumId = ''
let largeId = ''
let elsewhereId = ''

function idOf(file: string, source: string, from: string, to: string): string {
  const mutant = generator.mutantsOf(source, everyLine(source), file).find(({ was, text }) => was === from && text === to)
  if (mutant === undefined)
    throw new Error(`the generator makes no ${from} → ${to} of ${file}`)
  return mutationIdOf(survivorOf(file, source, mutant))
}

beforeAll(async () => {
  generator = await MutantGenerator.load()
  sumId = idOf(CODE, SOURCE, '+', '-')
  largeId = idOf(CODE, SOURCE, '>', '>=')
  elsewhereId = idOf(ELSEWHERE, ELSEWHERE_SOURCE, '<', '<=')
})

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const titled = (...ids: string[]): string => ids.map(id => `it('M${id}', () => {})\n`).join('')

function treeWith(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'packs-in-ci-')))
  roots.push(root)
  const all = { [CODE]: SOURCE, [ELSEWHERE]: ELSEWHERE_SOURCE, [MODULE_FILES]: JSON.stringify({ 'node-merge': [CODE] }), ...files }
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const SURVIVED: MutantReply = { kind: 'answer', answer: { outcome: 'survived', why: null, ms: 1 } }
const KILLED: MutantReply = { kind: 'answer', answer: { outcome: 'killed', why: 'named', ms: 1 } }

interface Judged {
  outcomes: PackOutcomes | null
  log: string[]
  asked: string[]
  textOf: (file: string) => string
}

interface FakeJudge {
  files: Record<string, string>
  changed?: string[]
  onMutant?: (order: Extract<ChildOrder, { order: 'on-disk' }>, text: string) => MutantReply
  opening?: MutantReply
  host?: Partial<PackHost>
}

async function judged({ files, changed = [PACK], onMutant = () => KILLED, opening = SURVIVED, host = {} }: FakeJudge): Promise<Judged> {
  const root = treeWith(files)
  const log: string[] = []
  const asked: string[] = []
  const textOf = (file: string): string => readFileSync(path.join(root, file), 'utf8')
  const start = (): MutantProcess => ({
    ask: async (message) => {
      const order = message as ChildOrder
      if (order.order === 'on-disk') {
        log.push(`${order.title} in ${order.file}`)
        return onMutant(order, textOf(order.file))
      }
      log.push(order.order === 'open' ? `open ${order.tests.join(' ')} ${order.toTheEnd}` : order.order)
      return opening
    },
    stop: async () => void log.push('stop'),
  })
  const read = (args: readonly string[]): string => {
    asked.push(args.join(' '))
    return [CODE, ELSEWHERE].join('\0')
  }
  const outcomes = await judgePacks(changed, { read, project: { root, isMutated: file => file.endsWith('.ts') && !file.includes('/tests/') }, generator, start, until: Date.now() + LOADED_MACHINE_MS, log: () => {}, ...host })
  return { outcomes, log, asked, textOf }
}

describe('a pack test judged by a real child', { timeout: LOADED_MACHINE_MS }, () => {
  const inAChild = (expression: string): string => `spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', "const { sum, large } = await import('./${CODE}'); process.stdout.write(String(${expression}))"], { encoding: 'utf8' }).stdout`

  async function ciRunOver(tests: string): Promise<{ root: string, artifact: { contract: number, packs?: PackOutcomes, survivors: unknown[] }, printed: string[] }> {
    const root = treeWith({
      'package.json': '{ "type": "module" }',
      'vitest.config.mjs': 'export default { test: { include: ["scripts/tests/**/*.test.ts"] } }',
      [PACK]: `import { spawnSync } from 'node:child_process'\nimport process from 'node:process'\nimport { expect, it } from 'vitest'\n${tests}`,
    })
    symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'))
    const out = path.join(root, 'out', 'survivors.json')
    const printed: string[] = []
    const read = (args: readonly string[]): string => args[0] === 'rev-parse' ? `${HEAD}\n` : args[0] === 'ls-files' ? [CODE, ELSEWHERE, PACK].join('\0') : `${PACK}\0`
    await runMutationsInCi({ read, project: projectAt(root, read), out, log: line => printed.push(line), start: () => mutantChild(root) })
    return { root, artifact: JSON.parse(readFileSync(out, 'utf8')) as { contract: number, packs?: PackOutcomes, survivors: unknown[] }, printed }
  }

  it('a mutation is killed by a pack test that runs the code in a child process, and the file is restored', async () => {
    const { root, artifact, printed } = await ciRunOver([
      `it('comes first and passes', () => expect(1).toBe(1))`,
      `it('M${sumId}', () => expect(${inAChild('sum(2, 3)')}).toBe('5'))`,
      `it('M${largeId}', () => expect(${inAChild('large(20)')}).toBe('true'))`,
    ].join('\n'))

    expect(artifact).toMatchObject({ contract: 3, survivors: [], packs: { killed: [sumId], survived: [largeId], unchecked: [] } })
    expect(readFileSync(path.join(root, CODE), 'utf8')).toBe(SOURCE)
    expect(printed).toContain('the pack tests: 1 changed files, 1 mutations killed, 1 survived, 0 unchecked')
  })

  it('a red anywhere but in the test of the id is no kill, and the named test still counts when another is red before it', async () => {
    const { root, artifact } = await ciRunOver([
      `it('stands before', () => expect(${inAChild('sum(2, 3)')}).toBe('5'))`,
      `it('M${sumId}', () => expect(${inAChild('sum(2, 0)')}).toBe('2'))`,
      `it('stands at the line', () => expect(${inAChild('large(10)')}).toBe('false'))`,
      `it('M${largeId}', () => expect(${inAChild('large(10)')}).toBe('false'))`,
    ].join('\n'))

    expect(artifact.packs).toEqual({ killed: [largeId], survived: [], unchecked: [{ id: sumId, reason: 'the test of its id is not red, only this is: stands before' }] })
    expect(readFileSync(path.join(root, CODE), 'utf8')).toBe(SOURCE)
  })
})

describe('the judge of the pack tests', () => {
  it('reads the ids from the titles, each once', () => {
    expect(mutationIdsIn(`it('M${NEVER_MADE}', a)\nit("M${NEVER_MADE}", b)\nit('Mabc', c) // M${'0'.repeat(64)}`)).toEqual([NEVER_MADE])
  })

  it('is silent on a change with no pack test that still exists', async () => {
    const { outcomes, log } = await judged({ files: {}, changed: [CODE, PACK] })

    expect(outcomes).toBeNull()
    expect(log).toEqual([])
  })

  it('opens one process per pack file, writes one mutant at a time and restores it', async () => {
    const seen: string[] = []
    const { outcomes, log, textOf, asked } = await judged({ files: { [PACK]: titled(sumId, largeId) }, onMutant: (_, text) => {
      seen.push(text)
      return seen.length === 1 ? KILLED : SURVIVED
    } })

    expect(outcomes).toEqual({ killed: [sumId], survived: [largeId], unchecked: [] })
    expect(log).toEqual([`open ${PACK} true`, `M${sumId} in ${CODE}`, `M${largeId} in ${CODE}`, 'stop'])
    expect(seen).toEqual([SOURCE.replace('a + b', 'a - b'), SOURCE.replace('value > 10', 'value >= 10')])
    expect(textOf(CODE)).toBe(SOURCE)
    expect(asked).toEqual([])
  })

  it('looks past the module of the pack for an id it misses there, and an id no file makes is unchecked', async () => {
    const { outcomes, asked } = await judged({ files: { [PACK]: titled(elsewhereId, NEVER_MADE) } })

    expect(outcomes).toEqual({ killed: [elsewhereId], survived: [], unchecked: [{ id: NEVER_MADE, reason: NO_FILE_MAKES_IT }] })
    expect(asked).toEqual(['ls-files -z'])
  })

  it('a mutation whose text stands in two places is killed only when both are', async () => {
    const twice = 'export function one(a: number, b: number): number {\n  return a + b\n}\nexport function two(a: number, b: number): number {\n  return a + b\n}\n'
    const id = idOf(CODE, twice, '+', '-')
    const files = { [CODE]: twice, [PACK]: titled(id) }
    let turn = 0

    expect((await judged({ files })).outcomes).toMatchObject({ killed: [id] })
    expect((await judged({ files, onMutant: () => {
      turn += 1
      return turn === 1 ? KILLED : SURVIVED
    } })).outcomes).toMatchObject({ killed: [], survived: [id] })
  })

  it.each<[string, MutantReply, string]>([
    ['is past its deadline', { kind: 'late' }, 'its pack test ran past the deadline of 1 seconds'],
    ['ends its process', { kind: 'ended', why: 'out of memory' }, 'its process ended: out of memory'],
    ['is red elsewhere', { kind: 'answer', answer: { outcome: 'broken', why: 'only a hook is red', ms: 1 } }, 'only a hook is red'],
  ])('a mutant that %s is unchecked with the reason, its file is restored and the next one is judged', async (_, reply, reason) => {
    const { outcomes, textOf } = await judged({ files: { [PACK]: titled(sumId, largeId) }, onMutant: ({ title }) => title === `M${sumId}` ? reply : KILLED, host: { leastDeadlineMs: 1000 } })

    expect(outcomes).toEqual({ killed: [largeId], survived: [], unchecked: [{ id: sumId, reason }] })
    expect(textOf(CODE)).toBe(SOURCE)
  })

  it('a run that throws leaves the file restored and its mutation unchecked', async () => {
    const { outcomes, textOf } = await judged({ files: { [PACK]: titled(sumId) }, onMutant: () => {
      throw new Error('the channel broke')
    } })

    expect(outcomes?.unchecked).toEqual([{ id: sumId, reason: 'its run fell: the channel broke' }])
    expect(textOf(CODE)).toBe(SOURCE)
  })

  it('a pack test that is red on the unmutated code kills nothing', async () => {
    const { outcomes, log } = await judged({ files: { [PACK]: titled(sumId) }, opening: { kind: 'answer', answer: { outcome: 'killed', why: 'it is red', ms: 1 } } })

    expect(outcomes).toEqual({ killed: [], survived: [], unchecked: [{ id: sumId, reason: 'its pack test is not green on the unmutated code: it is red' }] })
    expect(log).toEqual([`open ${PACK} true`, 'stop'])
  })

  it('what does not fit into the time of the run is unchecked and starts nothing', async () => {
    const { outcomes, log } = await judged({ files: { [PACK]: titled(sumId) }, host: { until: Date.now() } })

    expect(outcomes?.unchecked).toEqual([{ id: sumId, reason: TIME_RAN_OUT }])
    expect(log).toEqual([])
  })
})

describe('the pack tests of this repository', () => {
  it('each mutation id has one test among the pack tests', () => {
    const homes = new Map<string, string[]>()
    for (const file of readdirSync(path.join(REPO_ROOT, PACKS_DIR))) {
      for (const [, id] of readFileSync(path.join(REPO_ROOT, PACKS_DIR, file), 'utf8').matchAll(/\bit\(\s*'M([0-9a-f]{64})'/g))
        homes.set(id!, [...homes.get(id!) ?? [], file])
    }

    expect(existsSync(path.join(REPO_ROOT, PACKS_DIR))).toBe(true)
    expect(homes.size).toBeGreaterThan(0)
    expect([...homes].filter(([, files]) => files.length > 1)).toEqual([])
  })
})
