/* eslint-disable test/prefer-lowercase-title -- card #3323 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { MutationSurvivorsWatch, nightReadDraft, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const CARD = 3323
const PR = 70
const UNKNOWN_PR = 90
const NIGHT = 50
const TS = '1970-01-01T00:00:00.000Z'
const HEAD = 'a'.repeat(40)
const MERGE_COMMIT = 'b'.repeat(40)
const NEW_TEST = 'scripts/tests/core/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const REBUILD_FAILURE = 'depcruise printed no result'
const WATCH_FAILURE = 'the artifact is locked'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NIGHT_READ = { kind: 'night', run: NIGHT, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

const MUTANT: NightMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr: PR }
const SAME_MUTANT_OF_AN_UNKNOWN_PR: NightMutant = { ...MUTANT, pr: UNKNOWN_PR }

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, files = [], rebuildFails = false, watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [] }
    const repository = { append: event => told.alarms.push(event) }
    const gitHub = () => ({ status: 200, headers: {}, body: files.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (rebuildFails)
        throw new Error(${JSON.stringify(REBUILD_FAILURE)})
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, repository)
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', taskKey: 'merge', commit: ${JSON.stringify(MERGE_COMMIT)}, rule: 'pass' }) }
    act(node)
    return told
  }

  const record = node => node.recordSurvivors()
  const merge = node => node.handle({ pr: ${PR} })
  const locked = () => { throw new Error(${JSON.stringify(WATCH_FAILURE)}) }

  process.stdout.write(JSON.stringify({
    silentOutcome: tell({ watch: () => [${JSON.stringify(GOING)}] }, record),
    recordedOutcome: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, record),
    failedWatch: tell({ watch: locked }, record),
    mergeOfATest: tell({ files: [${JSON.stringify(NEW_TEST)}] }, merge),
    mergeOfNoTest: tell({ files: [${JSON.stringify(NO_TEST)}] }, merge),
    mergeOfNoTestOnAnEmptyCatalog: tell({ emptyCatalog: true, files: [${JSON.stringify(NO_TEST)}] }, merge),
    failedRebuild: tell({ files: [${JSON.stringify(NEW_TEST)}], rebuildFails: true }, merge),
  }))
`

const QUIET: Told = { said: [], rebuiltAt: [], alarms: [] }

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

function readNight(found: Partial<NightReport>): SurvivorsOutcome[] {
  return new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: { survived: () => true, unchecked: () => true, killed: () => true, gone: () => true, record: () => null },
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: [NIGHT] }),
      reportOf: () => ({ kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: pr => pr === PR ? { card: CARD, release: null } : null,
    },
    clock: () => new Date(0),
  }).watch()
}

it('M4fc0fb4bbe851065babadc3210141a4d1dd75bf1ee6021630a55db92177a772f', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).legacy).toBe(false)
})

it('M605ad6fcf1664f8ac4cccacf8dda70e355d47241fdf2eb8dfe1b83785285ac1e', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).payload).toEqual({ command: 'mutations-night-read', run: NIGHT, ok: true })
})

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(readNight({ survivors: [MUTANT], killed: [MUTANT] })).toEqual([{ ...NIGHT_READ, survived: 1 }])
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(readNight({ survivors: [SAME_MUTANT_OF_AN_UNKNOWN_PR], killed: [MUTANT], gone: [MUTANT] })).toEqual([{ ...NIGHT_READ, killed: 1, unowned: [UNKNOWN_PR] }])
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(readNight({ survivors: [SAME_MUTANT_OF_AN_UNKNOWN_PR], killed: [MUTANT] })).toEqual([{ ...NIGHT_READ, killed: 1, unowned: [UNKNOWN_PR] }])
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(readNight({ survivors: [MUTANT], gone: [MUTANT] })).toEqual([{ ...NIGHT_READ, survived: 1 }])
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(readNight({ killed: [MUTANT], gone: [MUTANT] })).toEqual([{ ...NIGHT_READ, killed: 1 }])
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.silentOutcome).toEqual(QUIET)
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.recordedOutcome).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.recordedOutcome!.said).toHaveLength(1)
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.failedWatch).toEqual({ ...QUIET, said: [`mutations: no survivor read: ${WATCH_FAILURE}`] })
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergeOfATest).toEqual({ ...QUIET, rebuiltAt: [MERGE_COMMIT] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergeOfNoTestOnAnEmptyCatalog).toEqual({ ...QUIET, rebuiltAt: [MERGE_COMMIT] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergeOfNoTest).toEqual(QUIET)
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.failedRebuild!.alarms).toMatchObject([{ ts: TS, type: 'board.alarm', cardId: null, pr: null, head: null, payload: { reason: 'catalog_rebuild_failed', ref: MERGE_COMMIT, detail: REBUILD_FAILURE } }])
})
