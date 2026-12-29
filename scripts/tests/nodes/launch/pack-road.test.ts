import type { MutationRepository } from '../../../core/repositories/mutation-repository.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { runMutationsInCi } from '../../../ci/mutants/ci-run.js'
import { everyLine, MutantGenerator } from '../../../ci/mutants/generate.js'
import { projectAt } from '../../../ci/mutants/project.js'
import { survivorOf, SURVIVORS_FILE, survivorsOfRun } from '../../../ci/mutants/survivors.js'
import { BOARD_ALARM } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { mutationIdOf } from '../../../core/quality/mutation-record.js'
import { mutationRowsOf } from '../../../core/quality/mutation-rows.js'
import { mutationRepositoryOf } from '../../../core/repositories/mutation-repository.js'
import { FILLER_ACTOR, fillerAdmission, mutationsPackedIn, packsIn } from '../../../nodes/launch/filler-card.js'
import { MutationFiller } from '../../../nodes/launch/filler.js'
import { MutationSurvivorsWatch } from '../../../nodes/merge/mutation-survivors.js'
import { PACK_LEFT_OPEN, packIsJudged, PackVerdicts, STAYS_GREEN } from '../../../nodes/merge/pack-verdicts.js'
import { busOnFakeStore } from '../../bus/bus-fake.js'
import { INTAKE_ON_THE_FAKE } from '../../bus/intake-on-fake.js'
import { eventsOf, LAUNCH_BUS, mergeBench } from '../../bus/merge-bench.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const LOADED_MACHINE_MS = 120_000
const FIRST_PACK = 9001
const PACK_PR = 9100
const CI_RUN = 500
const MODULE_FILES = 'contract/module-files.json'
const MERGE_CODE = 'scripts/nodes/merge/sum.ts'
const REVIEW_CODE = 'scripts/nodes/review/less.ts'
const FILES = {
  'package.json': '{ "type": "module" }\n',
  '.gitignore': 'node_modules\n',
  'vitest.config.mjs': 'export default { test: { include: ["scripts/tests/**/*.test.ts"] } }\n',
  [MODULE_FILES]: `${JSON.stringify({ 'node-merge': [MERGE_CODE], 'node-review': [REVIEW_CODE] })}\n`,
  [MERGE_CODE]: 'export const sum = (a: number, b: number): number => a + b\nexport const large = (value: number): boolean => value > 10\n',
  [REVIEW_CODE]: 'export const less = (a: number): boolean => a < 1\n',
}

const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function temporary(name: string): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), name)))
  roots.push(root)
  return root
}

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

function gitOf(root: string): (args: readonly string[]) => string {
  return args => execFileSync('git', ['-c', 'user.name=pack', '-c', 'user.email=pack@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

function repository(): { root: string, git: (args: readonly string[]) => string } {
  const root = temporary('pack-road-')
  const git = gitOf(root)
  for (const [file, text] of Object.entries(FILES))
    write(root, file, text)
  symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'))
  git(['init', '--quiet', '--initial-branch=main'])
  git(['add', '--all'])
  git(['commit', '--quiet', '-m', 'code'])
  return { root, git }
}

async function survivorsRecorded(mutations: MutationRepository, ts: string): Promise<{ sum: string, large: string, less: string, byReview: string }> {
  const generator = await MutantGenerator.load()
  const recorded = (file: typeof MERGE_CODE | typeof REVIEW_CODE, module: string, from: string, to: string): string => {
    const source = FILES[file]
    const survivor = survivorOf(file, source, generator.mutantsOf(source, everyLine(source), file).find(({ was, text }) => was === from && text === to)!)
    mutations.survived(ts, 'worker:merge:night', 'f'.repeat(40), { ...survivor, card: 1, pr: 2, release: null, module })
    return mutationIdOf(survivor)
  }
  const [sum, large, less] = [recorded(MERGE_CODE, 'node-merge', '+', '-'), recorded(MERGE_CODE, 'node-merge', '>', '>='), recorded(REVIEW_CODE, 'node-review', '<', '<=')]
  const ofAReview = { file: MERGE_CODE, line: 1, operator: 'review:prose', source: '=> a + b', replacement: '=> a + "`" + b' }
  mutations.survived(ts, 'worker:review:s1', 'f'.repeat(40), { ...ofAReview, card: 1, pr: 2, release: null, module: 'node-merge' })
  return { sum, large, less, byReview: mutationIdOf(ofAReview) }
}

function packTestText(expected: Record<string, [expression: string, printed: string]>): string {
  const cases = Object.entries(expected).map(([id, [expression, printed]]) => `it('M${id}', () => {\n  expect(printed(${JSON.stringify(expression)})).toBe(${JSON.stringify(printed)})\n})\n`)
  return `import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { expect, it } from 'vitest'

function printed(expression) {
  const script = "const { sum, large } = await import('./${MERGE_CODE}'); process.stdout.write(String(" + expression + "))"
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', script], { encoding: 'utf8' }).stdout
}

${cases.join('\n')}`
}

it('a pack made with no access to the bus closes what CI saw it kill, and the next pack holds other mutations', { timeout: LOADED_MACHINE_MS }, async () => {
  const { root, git } = repository()
  const made = mergeBench()
  benches.push(made)
  const launches = LAUNCH_BUS.launches(made.db)
  const mutations = mutationRepositoryOf(made.db, { appendEvent, rows: mutationRowsOf })
  const modules = (): Record<string, string[]> => JSON.parse(git(['show', `main:${MODULE_FILES}`])) as Record<string, string[]>
  const filler = new MutationFiller({
    launches,
    mutations,
    archivedPacks: () => [],
    isJudged: card => packIsJudged(launches, card),
    main: { head: () => git(['rev-parse', 'main']).trim(), modules, textAt: (head, file) => git(['ls-tree', '--name-only', head, '--', file]) === '' ? null : git(['show', `${head}:${file}`]) },
    admit: (textOf, after) => {
      const card = FIRST_PACK + packsIn(launches).length
      INTAKE_ON_THE_FAKE.repositoryOf(made.db).appendCard(FILLER_ACTOR, fillerAdmission(card, textOf(card), after, made.clock.now(), textSha))
      return card
    },
    clock: made.clock.now,
  })
  const artifacts = temporary('pack-road-artifact-')
  const watch = new MutationSurvivorsWatch({
    packs: new PackVerdicts({ packs: () => packsIn(launches), reads: launches, append: event => launches.append(event), mutations, together: work => launches.inTransaction(work), clock: made.clock.now }),
    on: () => true,
    merged: () => launches.pullRequests().flatMap(({ pr, card_id: card, head, state }) => state === 'merged' && card !== null && head !== null ? [{ pr, card, head }] : []),
    runOn: () => ({ kind: 'ended', run: CI_RUN }),
    artifactOf: (run, head) => survivorsOfRun((_run, { dir }) => {
      copyFileSync(path.join(artifacts, SURVIVORS_FILE), path.join(dir, SURVIVORS_FILE))
      return { done: true }
    }, run, head),
    mutations,
    together: work => launches.inTransaction(work),
    releaseOf: () => null,
    modules,
    alarms: { told: () => new Set(), tell: () => {} },
    nights: { finished: () => ({ kind: 'read', value: [] }), reportOf: () => ({ kind: 'later', why: 'no night here' }), read: () => new Set(), markRead: () => {}, ownerOf: () => null },
    clock: made.clock.now,
  })
  const { sum, large, less, byReview } = await survivorsRecorded(mutations, made.clock.now().toISOString())
  made.tick()

  const card = filler.fill()!
  made.tick()
  const text = String(launches.events({ types: ['card.admitted'], card }).at(-1)!.data?.text)
  expect(mutationsPackedIn(text)).toEqual([byReview, sum, large])

  const [testFile, editsFile] = /^creates: (.+)$/m.exec(text)![1]!.split(', ') as [string, string]
  const editsText = /```json\n(.+?\n)```/s.exec(text)![1]!
  git(['switch', '--quiet', '--create', 'pack'])
  write(root, testFile, packTestText({ [sum]: ['sum(2, 3)', '5'], [large]: ['large(20)', 'true'], [byReview]: ['sum(4, 5)', '9'] }))
  write(root, editsFile, editsText)
  git(['add', '--all'])
  git(['commit', '--quiet', '-m', 'kill the pack'])
  const head = git(['rev-parse', 'HEAD']).trim()
  git(['switch', '--quiet', 'main'])
  git(['merge', '--quiet', '--no-ff', '-m', 'merge the pack', 'pack'])

  await runMutationsInCi({ read: git, project: projectAt(root, git), log: () => {}, out: path.join(artifacts, SURVIVORS_FILE) })
  expect(git(['status', '--porcelain'])).toBe('')
  expect(readFileSync(path.join(root, MERGE_CODE), 'utf8')).toBe(FILES[MERGE_CODE])

  made.gitHub.open({ number: PACK_PR, head, ref: 'feat/pack', body: `#${card} a-pack [implement/construct/M/cheap/auto] · depends — · blocks —` })
  made.tick()
  made.gitHub.close(PACK_PR, true)
  made.tick()
  made.tick()
  expect(filler.fill()).toBeNull()
  watch.watch()
  made.tick()

  expect([sum, large, less, byReview].map(id => mutations.record(id)?.state)).toEqual(['killed', 'open', 'open', 'killed'])
  const alarms = eventsOf(made.db, BOARD_ALARM).filter(({ reason }) => reason === PACK_LEFT_OPEN)
  expect(alarms).toHaveLength(1)
  expect(alarms[0]!.detail).toContain(`M${large} — ${STAYS_GREEN}`)
  expect(alarms[0]!.detail).not.toContain(sum)

  expect(filler.fill()).toBe(card + 1)
  expect(packsIn(launches).map(pack => pack.mutations)).toEqual([[byReview, sum, large], [less]])
})
