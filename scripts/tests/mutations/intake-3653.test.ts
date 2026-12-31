/* eslint-disable test/prefer-lowercase-title -- card #3653 asks each title to be the id of its mutation */
import type { DraftCard } from '../../../src/commands/intake/draft.js'
import type { RepositoryFacts } from '../../../src/commands/intake/facts.js'
import type { IntakeResult } from '../../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { checksOnlyCreatedPaths } from '../../../src/commands/intake/base-scope.js'
import { checkDraft, placementRefusals, selectsNothingReasons } from '../../../src/commands/intake/check.js'
import { downgradeQuestion } from '../../../src/commands/intake/downgrade-answer.js'
import { ownerPathsIn } from '../../../src/commands/intake/facts.js'
import { runIntake } from '../../../src/commands/intake/index.js'
import { bodyCorrections, noteBlock, SHARED_REASON } from '../../../src/commands/intake/settle-touches.js'
import { RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { FACTORY_CONCEPT_FOLDER, OWNER_MERGES } from '../../policy/touch-scope.js'

vi.mock('../../../src/commands/intake/check.js', { spy: true })

const HELD_CARD = 77
const ABSENT_CARD = 88
const WINDOW_FILE = 'scripts/window/window-requests.ts'
const SNAPSHOT = 'scripts/ports/snapshot.ts'
const PR_RECORD = 'scripts/ports/pr-record.ts'

const CARD: DraftCard = { name: 'placed', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', touches: ['src/a.ts'], depends: [], blocks: [], creates: [], task: 'Change the code.', witnesses: [], unclear: [] }

function directory(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-3653-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function repositoryOf(files: Readonly<Record<string, string>>): RepositoryFacts & { read: (relative: string) => string | null, filesUnder: (directory: string) => string[] } {
  return {
    exists: relative => relative in files,
    pathsNamed: () => [],
    commandResolves: () => true,
    testsCovering: () => [],
    read: relative => files[relative] ?? null,
    filesUnder: folder => Object.keys(files).filter(relative => relative.startsWith(`${folder}/`)),
  }
}

function draftRun(drafted: readonly { name: string, depends: readonly string[] }[]): IntakeResult {
  const dir = directory()
  const cards = drafted.map(({ name, depends }) => ({ name, kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', touches: [`src/${name}.ts`], creates: [`src/${name}.ts`], task: `Write ${name}.`, witnesses: ['`pnpm run quality` is green'], depends }))
  const draft = JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards })
  const taken = path.join(dir, 'taken.txt')
  writeFileSync(taken, '')
  return runIntake({ draft: '-', taken, parking: path.join(dir, 'parking'), parkingRoot: path.join(dir, 'parking'), contourMap: path.join(dir, 'no-map.md'), dir, dryRun: true, autoConfirm: true, readStdin: () => draft, cardStates: () => new Map([[String(HELD_CARD), 'running']]) })
}

function questionOf(unfit: boolean): object {
  return downgradeQuestion(41, { id: 'W1', old: '`pnpm check` exits 0', weaker: null, unfit })
}

function expectAnUnfitWitnessRecommendsAllowing(): void {
  expect(questionOf(true)).toMatchObject({ recommended: 1 })
}

it('Mff6078a303c1458ff65db9a26690a96395e9016a6106e38d2fb261b7d235a90b', () => {
  expect(checksOnlyCreatedPaths('pnpm check', { dir: directory(), card: { touches: [], creates: ['src/new.ts'] }, createdAreTheChange: true })).toBe(false)
})

it('M98c293f99548c672a7fcbd29475a50d1fb0d2d247b7d8b92bba54b9e5ec7ba6f', () => {
  for (const file of ['tests/a.test.tsx', 'tests/a.spec.mjs', 'tests/a.test.cts']) {
    const witness = `\`pnpm exec vitest run ${file} -t 'keeps the old'\` exits 0`
    expect(selectsNothingReasons(CARD, witness, repositoryOf({}))).toEqual([expect.stringContaining(`${file} is neither on the base nor in the card's creates`)])
  }
})

it('Mb1993b9312ce5eaa34a0dfb2d17e95a4ae1edf55fcfe23b1bd5dc272c9b81eb4', () => {
  const graph = {
    modules: {
      'window': { owns: ['scripts/window/**'], contract: [], may_use: ['pr-record'], status: 'undecided', concepts: [] },
      'pr-record': { owns: [PR_RECORD], contract: [PR_RECORD], may_use: [], status: 'decided', concepts: [] },
      'snapshot': { owns: [SNAPSHOT], contract: [SNAPSHOT], may_use: [], status: 'decided', concepts: [] },
    },
    composition_roots: [],
    composition_imports: {},
    exclusions: { tests: ['tests/**'] },
  }
  const repository = repositoryOf({ [`${FACTORY_CONCEPT_FOLDER}/modules.json`]: JSON.stringify(graph), [RATCHET_FILE.path]: '{}' })
  const refusals = placementRefusals({ ...CARD, imports: [{ from: WINDOW_FILE, to: SNAPSHOT }] }, repository)
  expect(refusals).toEqual([expect.stringContaining('the nearest allowed home, window itself or a module it may use (pr-record), or move the constant to a leaf')])
})

it('M0d9f139dde5161299a724912d18e97fb86e7d666beb26119ba1015662f7e4c40', expectAnUnfitWitnessRecommendsAllowing)

it('M384a33646f6ebed9659d7ca84a628bbdce1142d788c644db7e394da79fd0500b', expectAnUnfitWitnessRecommendsAllowing)

it('Mcf7ab5948b66ebda15d969ee58ef80a2176b3adbc75d639ab7e8391dc6a059e5', () => {
  expect(questionOf(false)).toMatchObject({ recommended: 2 })
})

it('M919c406f8435f5bc720c32087764129881fffdf1eb9c254b3c227d9adbb96b6d', () => {
  expect(questionOf(true)).toMatchObject({ why: expect.stringContaining('absent on the base') })
})

it('Mb3c522aaf0e9499e9a33a8e561b25bd7dcc0eeeb34e38e0316e525adea4c1494', () => {
  expect(questionOf(false)).toMatchObject({ why: expect.stringContaining('proves less than the card was admitted with') })
})

it('Mb255af8139dd2244c72c0603e7bf55b7ebd1e6a0adbfccf2a40713a726461b3c', () => {
  const dir = directory()
  mkdirSync(path.join(dir, path.dirname(OWNER_MERGES)), { recursive: true })
  writeFileSync(path.join(dir, OWNER_MERGES), '| kind | paths |\n|---|---|\n| release | `src/release/**` |\n')
  expect(ownerPathsIn(dir)).toEqual({ globs: ['src/release/**'], byRisk: [] })
})

it('Mad52b914d73faf7159b4d6bd4f498eef417d45701be4d155c1d0870aa3627883', () => {
  vi.mocked(checkDraft).mockClear()
  expect(draftRun([{ name: 'first-card', depends: [] }])).toMatchObject({ status: 'dryRun' })
  expect(checkDraft).toHaveBeenCalledTimes(1)
  expect(Object.keys(vi.mocked(checkDraft).mock.calls[0]![2])).not.toContain('ownerMerges')
})

it('M59ac7d92fd9b2e8e19fa8d4f8368d8f4f11702d411294a709fe11f3d44553425', () => {
  const result = draftRun([{ name: 'first-card', depends: [] }, { name: 'second-card', depends: [`#${ABSENT_CARD}`] }])
  expect(result).toMatchObject({ status: 'refused', refusal: 'invalid', detail: [expect.stringContaining(`second-card depends on #${ABSENT_CARD}, which the bus holds no card for`)] })
})

it('Me2a397ad1e3ab77dc9db2816916842a729fbbe6474d2bf097cbccf7b1ab4a2b7', () => {
  const sharedOf = (file: string) => ({ field: 'touches', was: file, now: file, reason: `shared with #7: ${SHARED_REASON}` })
  const besideSource = sharedOf('src/a.test.ts')
  expect(bodyCorrections([besideSource, sharedOf('tests/a.test.ts')])).toEqual([besideSource])
})

it('Md740a8b84b21a9c5d955050c26a2b4f8541f6b506c8444412f4026c0e58d864f', () => {
  expect(noteBlock(['Change the code.', '', 'unclear: touches — no such path'], ['corrected: size'])).toEqual(['corrected: size'])
})
