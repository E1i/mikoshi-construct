import type { ChildOrder } from '../../ci/mutants/run.js'
import type { PackOutcomes, SurvivingMutant } from '../../ci/mutants/survivors.js'
import type { CiAct } from '../../ports/ci-reading.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { TIME_RAN_OUT, UNCHECKED } from '../../ci/gate-mutations.js'
import { MERGE_BASE, MUTATION_MINUTES, PULL_REQUEST_HEAD, runMutationsInCi } from '../../ci/mutants/ci-run.js'
import { applied, everyLine, MutantGenerator } from '../../ci/mutants/generate.js'
import { thisRepository } from '../../ci/mutants/project.js'
import { MUTATIONS_JOB, parseSurvivors, survivorOf, SURVIVORS_ARTIFACT, SURVIVORS_FILE, survivorsOfRun, survivorsText } from '../../ci/mutants/survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const HEAD = 'a'.repeat(40)
const OTHER_HEAD = 'b'.repeat(40)
const RUN = 42
const FILE = 'scripts/ci/changed.ts'
const UNTESTED = 'scripts/ci/untested.ts'
const GONE = 'scripts/ci/gone.ts'
const NOT_CODE = 'docs/cli.md'
const TEST = 'scripts/tests/ci/changed.test.ts'
const SAME = 'export const same = a === b\n'
const SURVIVOR: SurvivingMutant = { file: FILE, line: 1, operator: 'code:===', source: 'export const same = a === b', replacement: 'export const same = a !== b' }
const NO_TEST = 'no test loads its file'
const PACK_ID = 'd'.repeat(64)
const PACKS: PackOutcomes = { killed: [PACK_ID], survived: ['e'.repeat(64)], gone: ['c'.repeat(64)], unchecked: [{ id: 'f'.repeat(64), reason: NO_TEST }] }

interface Step { 'uses'?: string, 'run'?: string, 'if'?: string, 'env'?: Record<string, string>, 'with'?: Record<string, unknown>, 'continue-on-error'?: boolean }
interface Job { 'needs'?: string | string[], 'if'?: string, 'permissions'?: unknown, 'timeout-minutes'?: number, 'steps': Step[] }

const workflowText = readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')
const jobs = (YAML.parse(workflowText) as { jobs: Record<string, Job> }).jobs
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function temporaryRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mutations-in-ci-'))
  roots.push(root)
  return root
}

function treeWith(files: Record<string, string>): string {
  const root = temporaryRoot()
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

interface CiRunOf { changed: string[], files: Record<string, string>, outcome?: 'killed' | 'survived', seconds?: number }

async function ciRun({ changed, files, outcome = 'survived', seconds }: CiRunOf): Promise<{ printed: string[], artifact: unknown, asked: string[], orders: ChildOrder[] }> {
  const root = treeWith(files)
  const out = path.join(root, 'out', SURVIVORS_FILE)
  const printed: string[] = []
  const asked: string[] = []
  const orders: ChildOrder[] = []
  const start = (): MutantProcess => ({
    ask: async (message) => {
      const order = message as ChildOrder
      orders.push(order)
      return { kind: 'answer', answer: { outcome: order.order === 'mutant' ? outcome : 'survived', why: null, ms: 1 } }
    },
    stop: async () => {},
  })
  await runMutationsInCi({
    project: { ...thisRepository(), root, weights: () => ({}), graph: async () => new Map([[TEST, [FILE]], [FILE, []], [UNTESTED, []]]) },
    out,
    start,
    seconds,
    log: line => printed.push(line),
    read: (args) => {
      asked.push(args.join(' '))
      if (args[0] === 'rev-parse')
        return `${HEAD}\n`
      return args.includes('--name-only') ? changed.map(file => `${file}\0`).join('') : '@@ -1 +1 @@'
    },
  })
  return { printed, artifact: JSON.parse(readFileSync(out, 'utf8')) as unknown, asked, orders }
}

describe('the mutations job of ci.yml', () => {
  const job = jobs[MUTATIONS_JOB]!
  const runs = (): string[] => job.steps.map(step => step.run ?? '')

  it('the mutations job runs on a pull request and required does not wait for it', () => {
    expect(job.if).toBe(`github.event_name == 'pull_request' && !startsWith(github.head_ref, 'changeset-release/') && needs.changes.outputs.lane == 'full'`)
    expect([job.needs].flat()).toEqual(['changes'])
    expect([jobs.required!.needs].flat()).not.toContain(MUTATIONS_JOB)
    expect(Object.entries(jobs).filter(([, other]) => [other.needs].flat().includes(MUTATIONS_JOB))).toEqual([])
  })

  it('runs the entry on the merge commit and its parents, with no permission and no token', () => {
    expect(job.steps[0]).toMatchObject({ uses: expect.stringMatching(/^actions\/checkout@/), with: { 'fetch-depth': 2 } })
    expect(runs()).toContain('pnpm exec tsx scripts/ci/mutants/ci-run.ts "$RUNNER_TEMP/mutations"')
    expect(job.permissions).toBeUndefined()
    expect(JSON.stringify(job)).not.toMatch(/token|secrets\./i)
  })

  it('stops the mutants by a limit of its own, below the timeout of the job', () => {
    expect(MUTATION_MINUTES).toBe(15)
    expect(job['timeout-minutes']).toBeGreaterThan(MUTATION_MINUTES)
  })

  it('uploads the artifact the bus reads, and a run that wrote none is red', () => {
    const upload = job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'))

    expect(upload?.if).toBeUndefined()
    expect(upload?.with).toMatchObject({ 'name': SURVIVORS_ARTIFACT, 'if-no-files-found': 'error', 'overwrite': true })
    expect(String(upload?.with?.path)).toMatch(new RegExp(`/mutations/${SURVIVORS_FILE}$`))
  })

  it('keeps the retry shape of the other jobs for pnpm and Node, and the head comment names it', () => {
    const setupOf = (steps: Step[]): Step[] => steps.filter(step => /pnpm\/action-setup|actions\/setup-node/.test(step.uses ?? ''))

    expect(setupOf(job.steps)).toEqual(setupOf(jobs.typecheck!.steps))
    expect(workflowText.slice(0, workflowText.indexOf('\nname:'))).toMatch(/^# mutations +—/m)
  })
})

describe('the entry of the job', () => {
  it('a survivor and an unchecked mutant leave the job green and both are printed', async () => {
    const { printed, artifact } = await ciRun({ changed: [FILE, UNTESTED], files: { [FILE]: SAME, [UNTESTED]: SAME } })

    expect(printed).toContain(`survived: ${FILE}:1 code:=== (=== → !==)`)
    expect(printed).toContain(`${UNCHECKED}: 1`)
    expect(printed).toContain(`${UNTESTED}:1 code:=== — no test loads its file`)
    expect(printed.at(-1)).toMatch(new RegExp(`^mutations on ${HEAD}: 2 changed files, 1 judged, 1 survived, 1 unchecked, in \\d+\\.\\d minutes$`))
    expect(artifact).toEqual({ contract: 2, head: HEAD, unchecked: [{ ...SURVIVOR, file: UNTESTED, reason: NO_TEST }], survivors: [SURVIVOR] })
  })

  it('a mutant past the time limit is unchecked and never counted as judged', async () => {
    const { printed, artifact } = await ciRun({ changed: [FILE], files: { [FILE]: SAME }, seconds: 0 })

    expect(printed.slice(0, 2)).toEqual([`${UNCHECKED}: 1`, `${FILE}:1 code:===`])
    expect(printed.at(-1)).toContain('0 judged, 0 survived, 1 unchecked')
    expect(artifact).toEqual({ contract: 2, head: HEAD, unchecked: [{ ...SURVIVOR, reason: TIME_RAN_OUT }], survivors: [] })
  })

  it('writes the artifact also when nothing survived, and when no changed file is code', async () => {
    const empty = { contract: 2, head: HEAD, unchecked: [], survivors: [] }

    expect((await ciRun({ changed: [FILE], files: { [FILE]: SAME }, outcome: 'killed' })).artifact).toEqual(empty)
    expect((await ciRun({ changed: [NOT_CODE], files: { [NOT_CODE]: SAME } })).artifact).toEqual(empty)
  })

  it('reads the change from the first parent and judges it by the whole test files that import it', async () => {
    const { asked, orders } = await ciRun({ changed: [NOT_CODE, FILE, GONE], files: { [FILE]: SAME, [NOT_CODE]: SAME } })

    expect([MERGE_BASE, PULL_REQUEST_HEAD]).toEqual(['HEAD^1', 'HEAD^2'])
    expect(asked).toEqual([
      `rev-parse ${PULL_REQUEST_HEAD}`,
      `diff --name-only --no-renames -z ${MERGE_BASE} HEAD`,
      `diff --no-ext-diff --no-renames -U0 ${MERGE_BASE} HEAD -- ${FILE}`,
    ])
    expect(orders).toEqual([{ order: 'open', tests: [TEST], skipping: null }, { order: 'mutant', file: FILE, code: SAME.replace('===', '!==') }])
  })
})

describe('the artifact of the survivors', () => {
  it('a survivor record carries the file, the operator, the source text and the replacement unclipped', async () => {
    const long = `${'x'.repeat(300)} && tail`
    const source = `const before = 1\nexport const kept = first\n  ${long}\nconst after = 2`
    const start = source.indexOf('&&')
    const survivor = survivorOf(FILE, source, { operator: 'code:&&', line: 3, start, end: start + 2, text: '||' })

    expect(survivor).toEqual({ file: FILE, line: 3, operator: 'code:&&', source: `  ${long}`, replacement: `  ${long.replace('&&', '||')}` })
    const unchecked = { ...survivor, reason: NO_TEST }
    expect(parseSurvivors(survivorsText(HEAD, [unchecked], [survivor]))).toEqual({ read: { head: HEAD, survivors: [survivor], unchecked: [unchecked], unnamed: 0 } })
  })

  it('an artifact of contract 3 is read with nothing gone', () => {
    const { gone: _, ...before } = PACKS

    expect(parseSurvivors(JSON.stringify({ contract: 3, head: HEAD, unchecked: [], survivors: [], packs: before }))).toEqual({ read: { head: HEAD, survivors: [], unchecked: [], unnamed: 0, packs: { ...before, gone: [] } } })
  })

  it('the outcomes of the pack tests travel in contract 4, and with none the artifact keeps contract 2', () => {
    const withPacks = survivorsText(HEAD, [], [SURVIVOR], PACKS)

    expect(JSON.parse(withPacks)).toMatchObject({ contract: 4, packs: PACKS })
    expect(parseSurvivors(withPacks)).toEqual({ read: { head: HEAD, survivors: [SURVIVOR], unchecked: [], unnamed: 0, packs: PACKS } })
    expect(JSON.parse(survivorsText(HEAD, [], [SURVIVOR]))).toEqual({ contract: 2, head: HEAD, unchecked: [], survivors: [SURVIVOR] })
  })

  it('an artifact of contract 1 is read with its survivors and the number of its unchecked', () => {
    const before = { contract: 1, head: HEAD, unchecked: 3, survivors: [SURVIVOR] }

    expect(parseSurvivors(JSON.stringify(before))).toEqual({ read: { head: HEAD, survivors: [SURVIVOR], unchecked: [], unnamed: 3 } })
    for (const unchecked of [-1, 1.5, []])
      expect(parseSurvivors(JSON.stringify({ ...before, unchecked }))).toEqual({ refused: expect.stringContaining('survivors.unchecked is missing or of another shape') })
    expect(parseSurvivors(JSON.stringify({ ...before, survivors: [null] }))).toEqual({ refused: 'survivors[0] is not an object' })
  })

  it('every generated mutant is applied again from its record alone, on the first line, the last and across several', async () => {
    const source = 'export const one = a === b\nexport const kept = list\n  .filter(c)\nexport const last = d && e'
    const mutants = (await MutantGenerator.load()).mutantsOf(source, everyLine(source))

    expect(mutants.length).toBeGreaterThan(2)
    for (const mutant of mutants) {
      const record = survivorOf(FILE, source, mutant)
      expect(source.split(record.source)).toHaveLength(2)
      expect(source.replace(record.source, () => record.replacement)).toBe(applied(source, mutant))
    }
  })

  it.each([
    ['no JSON', 'survived', 'it is not JSON'],
    ['no object', '[]', 'survivors is not an object'],
    ['null', 'null', 'survivors is not an object'],
    ['another contract', { contract: 5 }, 'survivors.contract is missing or of another shape'],
    ['contract 3 with no packs', { contract: 3 }, 'survivors.packs is missing or of another shape'],
    ['contract 4 with no packs', { contract: 4 }, 'survivors.packs is missing or of another shape'],
    ['the packs under contract 2', { packs: PACKS }, 'survivors.packs is an unknown key'],
    ['gone ids under contract 3', { contract: 3, packs: PACKS }, 'packs.gone is an unknown key'],
    ['contract 4 with no gone ids', { contract: 4, packs: { killed: [], survived: [], unchecked: [] } }, 'packs.gone is missing or of another shape'],
    ['packs that are no object', { contract: 4, packs: [] }, 'packs is not an object'],
    ['a killed id that is no id', { contract: 4, packs: { ...PACKS, killed: [`M${PACK_ID}`] } }, 'packs.killed is missing or of another shape'],
    ['a survived id that is no id', { contract: 4, packs: { ...PACKS, survived: [7] } }, 'packs.survived is missing or of another shape'],
    ['a gone id that is no id', { contract: 4, packs: { ...PACKS, gone: [''] } }, 'packs.gone is missing or of another shape'],
    ['an id unchecked with no reason', { contract: 4, packs: { ...PACKS, unchecked: [{ id: PACK_ID }] } }, 'packs.unchecked[0].reason is missing or of another shape'],
    ['a short head', { head: 'abc' }, 'survivors.head is missing or of another shape'],
    ['a number in place of the unchecked', { unchecked: 1 }, 'survivors.unchecked is missing or of another shape'],
    ['an unchecked mutant with no reason', { unchecked: [{ ...SURVIVOR, reason: NO_TEST }, SURVIVOR] }, 'unchecked[1].reason is missing or of another shape'],
    ['an unchecked mutant with an empty reason', { unchecked: [{ ...SURVIVOR, reason: '' }] }, 'unchecked[0].reason is missing or of another shape'],
    ['a survivor with a reason', { survivors: [{ ...SURVIVOR, reason: NO_TEST }] }, 'survivors[0].reason is an unknown key'],
    ['no list', { survivors: {} }, 'survivors.survivors is missing or of another shape'],
    ['an unknown key', { extra: 1 }, 'survivors.extra is an unknown key'],
    ['a survivor that is no object', { survivors: [null] }, 'survivors[0] is not an object'],
    ['a survivor on no line', { survivors: [SURVIVOR, { ...SURVIVOR, line: 0 }] }, 'survivors[1].line is missing or of another shape'],
    ['a survivor with no source', { survivors: [{ ...SURVIVOR, source: '' }] }, 'survivors[0].source is missing or of another shape'],
    ['a survivor with an unknown key', { survivors: [{ ...SURVIVOR, clipped: true }] }, 'survivors[0].clipped is an unknown key'],
  ])('refuses %s', (_, change, reason) => {
    const text = typeof change === 'string' ? change : JSON.stringify({ contract: 2, head: HEAD, unchecked: [], survivors: [], ...change })

    expect(parseSurvivors(text)).toEqual({ refused: expect.stringContaining(reason) })
  })

  it('reads a replacement that deletes the whole line', () => {
    expect(parseSurvivors(survivorsText(HEAD, [], [{ ...SURVIVOR, replacement: '' }]))).toHaveProperty('read')
  })

  function readingOf(download: CiAct, text: string | null): { reading: ReturnType<typeof survivorsOfRun>, dir: string } {
    let dir = ''
    const reading = survivorsOfRun((run, artifact) => {
      expect([run, artifact.name]).toEqual([RUN, SURVIVORS_ARTIFACT])
      dir = artifact.dir
      if (text !== null)
        writeFileSync(path.join(dir, SURVIVORS_FILE), text)
      return download
    }, RUN, HEAD)
    return { reading, dir }
  }

  it('is downloaded, read and its folder removed', () => {
    const unchecked = { ...SURVIVOR, file: UNTESTED, reason: NO_TEST }
    const { reading, dir } = readingOf({ done: true }, survivorsText(HEAD, [unchecked], [SURVIVOR]))

    expect(reading).toEqual({ kind: 'read', survivors: [SURVIVOR], unchecked: [unchecked], unnamed: 0 })
    expect(existsSync(dir)).toBe(false)
  })

  it('an artifact that is absent, refused, empty or of another head is unread for good', () => {
    expect(readingOf({ done: false, reason: 'no artifact found' }, null).reading).toEqual({ kind: 'unread', why: expect.stringContaining('was not downloaded: no artifact found') })
    expect(readingOf({ done: false, reason: 'no artifact found', cause: 'failed' }, null).reading.kind).toBe('unread')
    expect(readingOf({ done: true }, '{}').reading).toEqual({ kind: 'unread', why: expect.stringContaining('was refused: survivors.contract') })
    expect(readingOf({ done: true }, null).reading).toEqual({ kind: 'unread', why: expect.stringContaining('could not be read') })
    expect(readingOf({ done: true }, survivorsText(OTHER_HEAD, [], [])).reading).toEqual({ kind: 'unread', why: expect.stringContaining(`names the head ${OTHER_HEAD}, not ${HEAD}`) })
  })

  it.each(['timeout', 'transient', 'budget'] as const)('a download stopped by %s is asked again later', (cause) => {
    expect(readingOf({ done: false, reason: 'stopped', cause }, null).reading.kind).toBe('later')
  })
})

describe('the local gate', () => {
  function reachedFrom(entry: string): string[] {
    const reached = new Set([entry])
    for (const file of reached) {
      for (const { fileName } of ts.preProcessFile(readFileSync(path.join(REPO_ROOT, file), 'utf8'), true, true).importedFiles) {
        const target = path.posix.join(path.posix.dirname(file), fileName).replace(/\.js$/, '.ts')
        if (fileName.startsWith('.') && existsSync(path.join(REPO_ROOT, target)))
          reached.add(target)
      }
    }
    return [...reached]
  }

  it('the pre-push gate runs no mutation', () => {
    const reached = reachedFrom('scripts/ci/prepush.ts')

    expect(reached).toContain('scripts/ci/select.ts')
    expect(reached.filter(file => file.startsWith('scripts/ci/mutants/') || file === 'scripts/ci/gate-mutations.ts' || file === 'scripts/ports/mutant-process.ts')).toEqual([])
  })
})
