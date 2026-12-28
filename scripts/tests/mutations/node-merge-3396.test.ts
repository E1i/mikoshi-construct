/* eslint-disable test/prefer-lowercase-title -- card #3396 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { MutationSurvivorsWatch, NIGHT_READ_COMMAND, nightReadDraft, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3396
const PR = 70
const PR_WITH_NO_CARD = 71
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const COMMIT = 'b'.repeat(40)
const TEST_FILE = 'scripts/tests/core/queue.test.ts'
const PROSE_FILE = 'README.md'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const NO_JOB = { kind: 'no-job', pr: PR } as const

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, failedRebuild = false, changed = [], watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [] }
    const repository = { append: alarm => told.alarms.push(alarm) }
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (failedRebuild)
        throw new Error('the catalog is locked')
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, repository)
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', commit: ${JSON.stringify(COMMIT)} }) }
    act(node)
    return told
  }

  const record = node => node.recordSurvivors()
  const merge = node => node.handle({ cardId: ${CARD}, pr: ${PR}, head: ${JSON.stringify(HEAD)} })

  process.stdout.write(JSON.stringify({
    recordedOutcome: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, record),
    silentOutcome: tell({ watch: () => [${JSON.stringify(NO_JOB)}] }, record),
    silentThenRecorded: tell({ watch: () => [${JSON.stringify(NO_JOB)}, ${JSON.stringify(RECORDED)}] }, record),
    failedWatch: tell({ watch: () => { throw new Error('the bus is locked') } }, record),
    testChanged: tell({ changed: [${JSON.stringify(TEST_FILE)}] }, merge),
    proseChanged: tell({ changed: [${JSON.stringify(PROSE_FILE)}] }, merge),
    proseChangedOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(PROSE_FILE)}] }, merge),
    failedRebuild: tell({ failedRebuild: true, changed: [${JSON.stringify(TEST_FILE)}] }, merge),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

const MUTANT: NightMutant = { file: 'src/card.ts', line: 7, operator: 'condition', source: 'if (ready)', replacement: 'if (true)', pr: PR }
const MUTANT_WITH_NO_CARD: NightMutant = { ...MUTANT, pr: PR_WITH_NO_CARD }

function writtenByTheNight(named: Partial<NightReport>): string[] {
  const written: string[] = []
  const closed = (state: string) => (): boolean => written.push(state) > 0
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: {
      survived: (_ts, _actor, _head, { pr }) => written.push(`survived #${pr}`) > 0,
      unchecked: (_ts, _actor, _head, { pr }) => written.push(`unchecked #${pr}`) > 0,
      killed: closed('killed'),
      gone: closed('gone'),
      record: () => null,
    },
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: [NIGHT] }),
      reportOf: () => ({ kind: 'read', head: HEAD, taken: [], survivors: [], killed: [], gone: [], unchecked: [], ...named }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: pr => pr === PR ? { card: CARD, release: null } : null,
    },
    clock: () => new Date(0),
  })
  expect(watch.watch()).toMatchObject([{ kind: 'night', run: NIGHT }])
  return written
}

it('M4fc0fb4bbe851065babadc3210141a4d1dd75bf1ee6021630a55db92177a772f', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).legacy).toBe(false)
})

it('M605ad6fcf1664f8ac4cccacf8dda70e355d47241fdf2eb8dfe1b83785285ac1e', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).payload).toEqual({ command: NIGHT_READ_COMMAND, run: NIGHT, ok: true })
})

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(writtenByTheNight({ survivors: [MUTANT], killed: [MUTANT] })).toEqual([`survived #${PR}`])
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(writtenByTheNight({ survivors: [MUTANT_WITH_NO_CARD, MUTANT, MUTANT] })).toEqual([`survived #${PR}`])
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(writtenByTheNight({ survivors: [MUTANT_WITH_NO_CARD, MUTANT] })).toEqual([`survived #${PR}`])
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(writtenByTheNight({ survivors: [MUTANT, MUTANT] })).toEqual([`survived #${PR}`])
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(writtenByTheNight({ survivors: [MUTANT], gone: [MUTANT] })).toEqual([`survived #${PR}`])
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.silentOutcome!.said).toEqual([])
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.recordedOutcome!.said).toEqual([survivorsLine(RECORDED)])
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.silentThenRecorded!.said).toEqual([survivorsLine(RECORDED)])
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.failedWatch!.said).toEqual(['mutations: no survivor read: the bus is locked'])
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.testChanged).toEqual({ said: [], rebuiltAt: [COMMIT], alarms: [] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.proseChangedOnAnEmptyCatalog).toEqual({ said: [], rebuiltAt: [COMMIT], alarms: [] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.proseChanged).toEqual({ said: [], rebuiltAt: [], alarms: [] })
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.failedRebuild!.alarms).toMatchObject([{ pr: null, legacy: false, payload: { reason: 'catalog_rebuild_failed', ref: COMMIT, detail: 'the catalog is locked' } }])
})
