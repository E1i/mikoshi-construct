import type { ChildOrder } from '../../ci/mutants/run.js'
import type { NightMutant, NightReport, NightUnchecked, SurvivingMutant, UncheckedMutant } from '../../ci/mutants/survivors.js'
import type { CiAct, CiWorld, ClosedPull, StoredArtifact } from '../../ports/ci-reading.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { TIME_RAN_OUT } from '../../ci/gate-mutations.js'
import { rangeOf } from '../../ci/mutants/night-backlog.js'
import { NIGHT_MINUTES, NO_LONGER_MADE, runTheNight } from '../../ci/mutants/night-run.js'
import { thisRepository } from '../../ci/mutants/project.js'
import { NO_TEST_LOADS_IT } from '../../ci/mutants/run.js'
import { NIGHT_ARTIFACT, NIGHT_FILE, nightText, parseNight, parseSurvivors, SURVIVORS_ARTIFACT, SURVIVORS_FILE, survivorsText } from '../../ci/mutants/survivors.js'
import { InMemoryCi } from '../../ports/ci-reading.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const MAIN = 'f'.repeat(40)
const FILE = 'scripts/ci/changed.ts'
const UNTESTED = 'scripts/ci/untested.ts'
const TEST = 'scripts/tests/ci/changed.test.ts'
const SAME = 'export const same = a === b'
const BOTH = 'export const both = a && b'
const SAME_MUTANT: SurvivingMutant = { file: FILE, line: 1, operator: 'code:===', source: SAME, replacement: SAME.replace('===', '!==') }
const BOTH_MUTANT: SurvivingMutant = { file: FILE, line: 2, operator: 'code:&&', source: BOTH, replacement: BOTH.replace('&&', '||') }
const NIGHT_RUN = 900
const JOB_REASON = 'the time of the run ended before it was judged'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const headOf = (pr: number): string => String(pr).padStart(40, '0')
const mergeOf = (pr: number): string => String(pr).padStart(40, 'c')
const unchecked = (...mutants: SurvivingMutant[]): UncheckedMutant[] => mutants.map(mutant => ({ ...mutant, reason: JOB_REASON }))
const from = (pr: number, mutant: SurvivingMutant): NightMutant => ({ ...mutant, pr })
const carried = (pr: number, mutant: SurvivingMutant, reason: string, nights = 1): NightUnchecked => ({ ...mutant, pr, reason, nights })
const night = (report: Partial<NightReport> = {}): NightReport => ({ head: MAIN, taken: [], survivors: [], killed: [], gone: [], unchecked: [], ...report })
const pull = (number: number): ClosedPull => ({ number, head: headOf(number), merge: mergeOf(number), updatedAt: '2026-12-20T10:00:00Z' })
const stored = (id: number, run: number, head: string, fromMain = false): StoredArtifact => ({ id, run, head, createdAt: '2026-12-20T09:00:00Z', fromMain })

class CiWithTexts extends InMemoryCi {
  constructor(world: CiWorld, private readonly texts: Record<number, string>) {
    super(world)
  }

  override downloadArtifact(run: string | number, { name, dir }: { name: string, dir: string }): CiAct {
    const text = this.texts[Number(run)]
    if (text === undefined)
      return { done: false, reason: 'stopped', cause: 'transient' }
    writeFileSync(path.join(dir, name === NIGHT_ARTIFACT ? NIGHT_FILE : SURVIVORS_FILE), text)
    return { done: true }
  }
}

interface Night {
  main?: Record<string, string>
  pulls?: Record<number, string | null>
  open?: number[]
  last?: string | null
  strangers?: StoredArtifact[]
  range?: string
  git?: (args: readonly string[]) => string
  outcomeOf?: (order: Extract<ChildOrder, { order: 'mutant' }>) => string
  seconds?: number
}

interface NightOutcome { report: NightReport, printed: string[], judged: string[], opened: number, out: string }

function rootWith(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mutations-at-night-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

async function nightOf({ main = { [FILE]: `${SAME}\n${BOTH}\n` }, pulls = {}, open = [], last, strangers = [], range = '', git = () => '', outcomeOf = () => 'killed', seconds }: Night): Promise<NightOutcome> {
  const root = rootWith(main)
  const out = path.join(root, 'out', NIGHT_FILE)
  const printed: string[] = []
  const judged: string[] = []
  let opened = 0
  const numbers = Object.keys(pulls).map(Number)
  const texts = Object.fromEntries([...Object.entries(pulls), [NIGHT_RUN, last ?? null]].flatMap(([run, text]) => text === null ? [] : [[run, text]])) as Record<number, string>
  const ci = new CiWithTexts({
    stored: {
      [SURVIVORS_ARTIFACT]: numbers.map(pr => stored(pr, pr, headOf(pr))),
      [NIGHT_ARTIFACT]: [...last === undefined ? [] : [stored(NIGHT_RUN, NIGHT_RUN, MAIN, true)], ...strangers],
    },
    closed: numbers.map(pr => open.includes(pr) ? { ...pull(pr), merge: null } : pull(pr)),
  }, texts)
  const start = (): MutantProcess => ({
    ask: async (message) => {
      const order = message as ChildOrder
      if (order.order === 'open')
        opened += 1
      if (order.order !== 'mutant')
        return { kind: 'answer', answer: { outcome: 'survived', why: null, ms: 1 } }
      judged.push(order.code)
      return { kind: 'answer', answer: { outcome: outcomeOf(order), why: null, ms: 1 } }
    },
    stop: async () => {},
  })
  await runTheNight({
    ci,
    project: { ...thisRepository(), root, weights: () => ({}), graph: async () => new Map([[TEST, [FILE]], [FILE, []], [UNTESTED, []]]) },
    out,
    start,
    seconds,
    range: rangeOf(range),
    log: line => printed.push(line),
    read: args => args[0] === 'rev-parse' ? `${MAIN}\n` : git(args),
  })
  const parsed = parseNight(readFileSync(out, 'utf8'))
  if ('refused' in parsed)
    throw new Error(parsed.refused)
  return { report: parsed.read, printed, judged, opened, out }
}

describe('the backlog of the night', () => {
  it('the night takes the unchecked mutations of a merged pull request and gives each an outcome', async () => {
    const { report, printed } = await nightOf({
      pulls: { 7: survivorsText(headOf(7), unchecked(SAME_MUTANT, BOTH_MUTANT), []), 8: survivorsText(headOf(8), unchecked(SAME_MUTANT), []) },
      open: [8],
      outcomeOf: ({ code }) => code.includes('||') ? 'survived' : 'killed',
    })

    expect(report).toEqual(night({ taken: [7], killed: [from(7, SAME_MUTANT)], survivors: [from(7, BOTH_MUTANT)] }))
    expect(printed).toEqual([
      'pull request #7 is taken in with 2 unchecked mutations',
      `survived: ${FILE} code:&& of pull request #7: ${BOTH} → ${BOTH_MUTANT.replacement}`,
      expect.stringMatching(new RegExp(`^the night on ${MAIN}: 2 mutations, 1 killed, 1 survived, 0 gone, 0 unchecked, in \\d+\\.\\d minutes$`)),
    ])
  })

  it('a pull request whose artifact came after the last night is taken in by the next', async () => {
    const pulls = { 7: survivorsText(headOf(7), unchecked(SAME_MUTANT), []), 9: survivorsText(headOf(9), unchecked(BOTH_MUTANT), []) }
    const { report, judged } = await nightOf({ last: nightText(night({ taken: [9] })), pulls })

    expect(report).toEqual(night({ taken: [7, 9], killed: [from(7, SAME_MUTANT)] }))
    expect(judged).toHaveLength(1)
  })

  it('an artifact that could not be read is printed and its pull request is not named as taken in', async () => {
    const { report, printed } = await nightOf({ pulls: { 7: null, 8: survivorsText(headOf(8), [], []) } })

    expect(report.taken).toEqual([8])
    expect(printed[0]).toMatch(/^pull request #7 is tried again the next night: .*was not downloaded: stopped$/)
  })

  it('an artifact that names only the number of its unchecked is printed and left to the range', async () => {
    const before = (pr: number, count: number): string => JSON.stringify({ contract: 1, head: headOf(pr), unchecked: count, survivors: [] })
    const { report, printed } = await nightOf({ pulls: { 7: before(7, 3), 8: before(8, 0) } })

    expect(report.taken).toEqual([8])
    expect(printed[0]).toContain('pull request #7 left 3 unchecked mutations')
    expect(printed[0]).toContain('the range 7-7')
  })

  it('a night that cannot read the last one writes no artifact that would hide it', async () => {
    await expect(nightOf({ last: null })).rejects.toThrow('This night writes no artifact that would hide it')
    await expect(nightOf({ last: '{}' })).rejects.toThrow('was refused: night.contract')
    expect(existsSync(path.join(roots.at(-1)!, 'out', NIGHT_FILE))).toBe(false)
  })

  it('an artifact of the same name from outside main is not the last night', async () => {
    expect((await nightOf({ strangers: [stored(999, 999, MAIN)] })).report).toEqual(night())
  })

  it('writes the artifact also when nothing was left to do', async () => {
    const { report, printed, opened } = await nightOf({})

    expect(report).toEqual(night())
    expect(printed).toHaveLength(1)
    expect(opened).toBe(0)
  })
})

describe('what is carried over', () => {
  it('what does not fit into the night is carried to the next one with its reason', async () => {
    const first = await nightOf({ pulls: { 7: survivorsText(headOf(7), unchecked(SAME_MUTANT), []) }, seconds: 0 })

    expect(first.report).toEqual(night({ taken: [7], unchecked: [carried(7, SAME_MUTANT, TIME_RAN_OUT)] }))
    expect(first.printed).toContain(`carried to the next night: 1 — ${TIME_RAN_OUT}`)

    const second = await nightOf({ last: nightText(first.report), seconds: 0 })
    expect(second.report.unchecked).toEqual([carried(7, SAME_MUTANT, TIME_RAN_OUT, 2)])
    expect((await nightOf({ last: nightText(second.report) })).report).toEqual(night({ taken: [7], killed: [from(7, SAME_MUTANT)] }))
  })

  it('a mutation left over longer runs before a newer one of the same rank and after a better rank', async () => {
    const lines = ['x === 1', 'x === 2', 'x === 3'].map((test, at) => `export const v${at} = ${test}`)
    const mutantOn = (at: number, operator: string, was: string, text: string): SurvivingMutant => ({ file: FILE, line: at + 1, operator, source: lines[at]!, replacement: lines[at]!.replace(was, text) })
    const { judged } = await nightOf({
      main: { [FILE]: lines.join('\n') },
      last: nightText(night({ unchecked: [carried(5, mutantOn(0, 'code:number', '1', '2'), TIME_RAN_OUT, 9), carried(5, mutantOn(1, 'code:===', '===', '!=='), TIME_RAN_OUT, 1), carried(5, mutantOn(2, 'code:===', '===', '!=='), TIME_RAN_OUT, 2)] })),
      pulls: { 7: survivorsText(headOf(7), unchecked(mutantOn(0, 'code:===', '===', '!==')), []) },
    })

    expect(judged.map(code => ['x !== 3', 'x !== 2', 'x !== 1', 'x === 2\nexport const v1'].findIndex(change => code.includes(change)))).toEqual([0, 1, 2, 3])
  })

  it('a mutation no test loads is asked again by the graph alone, with no test run', async () => {
    const mutant = { ...SAME_MUTANT, file: UNTESTED }
    const { report, opened } = await nightOf({ main: { [UNTESTED]: SAME }, last: nightText(night({ unchecked: [carried(7, mutant, NO_TEST_LOADS_IT)] })) })

    expect(report.unchecked).toEqual([carried(7, mutant, NO_TEST_LOADS_IT, 2)])
    expect(opened).toBe(0)
  })

  it('one mutation of two pull requests is run once and answered for both', async () => {
    const { report, judged } = await nightOf({ pulls: { 7: survivorsText(headOf(7), unchecked(SAME_MUTANT), []), 8: survivorsText(headOf(8), unchecked(SAME_MUTANT), []) } })

    expect(report.killed).toEqual([from(7, SAME_MUTANT), from(8, SAME_MUTANT)])
    expect(judged).toHaveLength(1)
  })
})

describe('a mutation on main', () => {
  const left = (...mutants: SurvivingMutant[]): string => survivorsText(headOf(7), unchecked(...mutants), [])

  it('a mutation whose line moved is found by its text and one whose line is gone ends as gone', async () => {
    const absent = { ...SAME_MUTANT, file: 'scripts/ci/gone.ts' }
    const { report, judged } = await nightOf({ main: { [FILE]: `const first = 1\n\n${SAME}\n` }, pulls: { 7: left(SAME_MUTANT, BOTH_MUTANT, absent) } })

    expect(report).toEqual(night({ taken: [7], killed: [from(7, SAME_MUTANT)], gone: [from(7, BOTH_MUTANT), from(7, absent)] }))
    expect(judged).toEqual([`const first = 1\n\n${SAME_MUTANT.replacement}\n`])
  })

  it('a text that is only a part of a longer line is gone', async () => {
    expect((await nightOf({ main: { [FILE]: `${SAME} && c\n` }, pulls: { 7: left(SAME_MUTANT) } })).report.gone).toEqual([from(7, SAME_MUTANT)])
  })

  it('a text the generator no longer mutates that way stays unchecked with that reason', async () => {
    const other = { ...SAME_MUTANT, operator: 'code:retired' }

    expect((await nightOf({ pulls: { 7: left(other) } })).report).toEqual(night({ taken: [7], unchecked: [carried(7, other, NO_LONGER_MADE)] }))
  })

  it.each([
    ['killed on both', ['killed', 'killed'], 'killed'],
    ['survived on one', ['killed', 'survived'], 'survivors'],
    ['not judged on one', ['killed', 'broken'], 'unchecked'],
    ['survived on one and not judged on the other', ['broken', 'survived'], 'survivors'],
  ] as const)('the same text on two lines, %s', async (_, outcomes, place) => {
    const twice = `{\n${SAME}\n}\n{\n${SAME}\n}\n`
    const { report, judged } = await nightOf({ main: { [FILE]: twice }, pulls: { 7: left(SAME_MUTANT) }, outcomeOf: ({ code }) => outcomes[code.indexOf('!==') < twice.lastIndexOf('===') ? 0 : 1]! })

    expect(judged).toHaveLength(2)
    expect(Object.entries({ killed: report.killed, survivors: report.survivors, unchecked: report.unchecked, gone: report.gone }).filter(([, mutants]) => mutants.length > 0).map(([name]) => name)).toEqual([place])
  })
})

describe('the range of a run by hand', () => {
  const git = (args: readonly string[]): string => {
    const [command, ...rest] = args
    if (rest.some(arg => arg.startsWith(mergeOf(12))))
      throw new Error('unknown revision')
    if (command === 'show')
      return `${SAME}\n${BOTH}\n`
    return args.includes('--name-only') ? `${FILE}\0docs/cli.md\0scripts/ci/removed.ts\0` : args.includes(FILE) ? '@@ -1 +1,2 @@' : '@@ -1,3 +0,0 @@'
  }
  const pulls = Object.fromEntries([9, 10, 11, 12, 13].map(pr => [pr, JSON.stringify({ contract: 1, head: headOf(pr), unchecked: 2, survivors: [] })]))

  it('a range of pull requests generates the mutations of their merge commits again', async () => {
    const asked: string[] = []
    const { report, printed } = await nightOf({ range: '10-12', pulls, open: [11], git: (args) => {
      asked.push(args.join(' '))
      return git(args)
    } })

    expect(report).toEqual(night({ taken: [10], killed: [from(10, SAME_MUTANT), from(10, BOTH_MUTANT)] }))
    expect(asked.slice(0, 4)).toEqual([
      `diff --name-only --no-renames -z ${mergeOf(10)}^1 ${mergeOf(10)}`,
      `diff --no-ext-diff --no-renames -U0 ${mergeOf(10)}^1 ${mergeOf(10)} -- ${FILE}`,
      `diff --no-ext-diff --no-renames -U0 ${mergeOf(10)}^1 ${mergeOf(10)} -- scripts/ci/removed.ts`,
      `show ${mergeOf(10)}:${FILE}`,
    ])
    expect(printed.slice(0, 3)).toEqual([
      'pull request #10 is taken in with 2 mutations of its merge commit',
      'pull request #12 is not taken in, ask for it again by the range 12-12: unknown revision',
      'the range 10-12 holds 1 pull requests taken in',
    ])
  })

  it('what of the range does not fit is carried over once, also when it is asked again', async () => {
    const first = await nightOf({ range: '10', pulls: { 10: null }, git, seconds: 0 })
    const again = await nightOf({ range: '10', pulls: { 10: null }, git, seconds: 0, last: nightText(first.report) })

    expect(first.report.unchecked).toEqual([carried(10, SAME_MUTANT, TIME_RAN_OUT), carried(10, BOTH_MUTANT, TIME_RAN_OUT)])
    expect(again.report.unchecked).toEqual([carried(10, SAME_MUTANT, TIME_RAN_OUT, 2), carried(10, BOTH_MUTANT, TIME_RAN_OUT, 2)])
  })

  it('reads one number, two numbers and nothing, and refuses the rest', () => {
    expect([' ', ' 7 ', '#7 - #9', '7-7'].map(rangeOf)).toEqual([null, { from: 7, to: 7 }, { from: 7, to: 9 }, { from: 7, to: 7 }])
    for (const text of ['9-7', '0-3', 'a', '1-2-3', '7-', '12 14', '2612 2644', '1 2-14', '# 7'])
      expect(() => rangeOf(text), text).toThrow(`the range of pull requests is not <first>-<last>: ${text}`)
  })
})

describe('the artifact of the night', () => {
  it.each([
    ['no JSON', 'night', 'it is not JSON'],
    ['another contract', { contract: 3 }, 'night.contract is missing or of another shape'],
    ['a pull request that is no number', { taken: ['7'] }, 'night.taken is missing or of another shape'],
    ['no list of the taken', { taken: undefined }, 'night.taken is missing or of another shape'],
    ['no killed', { killed: undefined }, 'night.killed is missing or of another shape'],
    ['no gone', { gone: undefined }, 'night.gone is missing or of another shape'],
    ['a survivor of no pull request', { survivors: [SAME_MUTANT] }, 'survivors[0].pr is missing or of another shape'],
    ['a killed one of no pull request', { killed: [SAME_MUTANT] }, 'killed[0].pr is missing or of another shape'],
    ['a gone one with a reason', { gone: [{ ...from(7, SAME_MUTANT), reason: 'x' }] }, 'gone[0].reason is an unknown key'],
    ['an unchecked one with no reason', { unchecked: [{ ...carried(7, SAME_MUTANT, ''), nights: 1 }] }, 'unchecked[0].reason is missing or of another shape'],
    ['an unchecked one of no night', { unchecked: [carried(7, SAME_MUTANT, TIME_RAN_OUT, 0)] }, 'unchecked[0].nights is missing or of another shape'],
  ])('refuses %s', (_, change, reason) => {
    const text = typeof change === 'string' ? change : JSON.stringify({ contract: 2, ...night(), ...change })

    expect(parseNight(text)).toEqual({ refused: expect.stringContaining(reason) })
  })

  it('is never read as the artifact of a pull request', () => {
    expect(parseSurvivors(nightText(night()))).toHaveProperty('refused')
  })
})

describe('the workflow of the night', () => {
  interface Step { uses?: string, run?: string, if?: string, env?: Record<string, string>, with?: Record<string, unknown> }
  interface Workflow {
    on: Record<string, unknown>
    permissions: Record<string, string>
    concurrency: unknown
    jobs: Record<string, { 'if': string, 'timeout-minutes': number, 'permissions'?: unknown, 'steps': Step[] }>
  }
  const workflow = YAML.parse(readFileSync(path.join(REPO_ROOT, '.github/workflows/mutations-night.yml'), 'utf8')) as Workflow
  const job = workflow.jobs.night!

  it('runs on a schedule and by hand, on main only, one at a time and with read permissions', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch'])
    expect(Object.keys(workflow.jobs)).toEqual(['night'])
    expect(job.if).toBe(`github.ref == 'refs/heads/main'`)
    expect(workflow.concurrency).toEqual({ 'group': 'mutations-night', 'cancel-in-progress': false })
    expect(new Set(Object.values(workflow.permissions))).toEqual(new Set(['read']))
    expect(job.permissions).toBeUndefined()
  })

  it('checks out the whole history and hands the range over as an argument, never as shell text', () => {
    expect(job.steps[0]).toMatchObject({ uses: expect.stringMatching(/^actions\/checkout@/), with: { 'fetch-depth': 0 } })
    expect(job.steps.find(step => step.run?.includes('night-run.ts'))).toEqual({
      env: { GH_TOKEN: expect.stringMatching(/^\$\{\{ github\.token \}\}$/), RANGE: expect.stringMatching(/^\$\{\{ inputs\.range \}\}$/) },
      run: 'pnpm exec tsx scripts/ci/mutants/night-run.ts "$RUNNER_TEMP/mutations" "$RANGE"',
    })
  })

  it('has a time limit of its own, below the timeout of the job', () => {
    expect(NIGHT_MINUTES).toBe(300)
    expect(job['timeout-minutes']).toBeGreaterThan(NIGHT_MINUTES)
  })

  it('uploads the artifact the next night reads, and a run that wrote none is red', () => {
    const upload = job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'))

    expect(upload?.if).toBeUndefined()
    expect(NIGHT_ARTIFACT).not.toBe(SURVIVORS_ARTIFACT)
    expect(upload?.with).toMatchObject({ 'name': NIGHT_ARTIFACT, 'if-no-files-found': 'error', 'overwrite': true })
    expect(String(upload?.with?.path)).toMatch(new RegExp(`/mutations/${NIGHT_FILE}$`))
  })
})
