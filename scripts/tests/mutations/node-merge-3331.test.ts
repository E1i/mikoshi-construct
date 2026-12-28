/* eslint-disable test/prefer-lowercase-title -- card #3331 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { MutationSurvivorsWatch, NIGHT_READ_COMMAND, nightReadDraft, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3331
const PR = 70
const PR_OF_NO_CARD = 90
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const MERGE_COMMIT = 'b'.repeat(40)
const CHANGED_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const CHANGED_SOURCE = 'scripts/core/node.ts'
const WATCH_FAILURE = 'the artifact is locked'
const REBUILD_FAILURE = 'the catalog is locked'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const OF_A_KNOWN_CARD: NightMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr: PR }
const OF_NO_CARD: NightMutant = { ...OF_A_KNOWN_CARD, pr: PR_OF_NO_CARD }

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function nodeTelling(told, { emptyCatalog = false, failedRebuild = false, changed = [], watch = () => [] }) {
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (failedRebuild)
        throw new Error(${JSON.stringify(REBUILD_FAILURE)})
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, { append: event => told.alarms.push(event) })
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', taskKey: 'merge', commit: ${JSON.stringify(MERGE_COMMIT)}, rule: 'auto' }) }
    return node
  }

  function tell(world, act) {
    const told = { said: [], rebuiltAt: [], alarms: [] }
    act(nodeTelling(told, world))
    return told
  }

  const record = node => node.recordSurvivors()
  const merge = node => node.handle({ pr: ${PR}, cardId: ${CARD} })
  const failedWatch = () => { throw new Error(${JSON.stringify(WATCH_FAILURE)}) }

  process.stdout.write(JSON.stringify({
    silentOutcome: tell({ watch: () => [${JSON.stringify(GOING)}] }, record),
    recordedOutcome: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, record),
    failedWatch: tell({ watch: failedWatch }, record),
    mergeOfATest: tell({ changed: [${JSON.stringify(CHANGED_TEST)}] }, merge),
    mergeOfASource: tell({ changed: [${JSON.stringify(CHANGED_SOURCE)}] }, merge),
    mergeOfASourceOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(CHANGED_SOURCE)}] }, merge),
    failedRebuild: tell({ emptyCatalog: true, failedRebuild: true }, merge),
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

function outcomesOfTheNight(found: Partial<NightReport>): SurvivorsOutcome[] {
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

function nightOutcome(written: { killed?: number, survived?: number, unowned?: number[] }): SurvivorsOutcome {
  return { kind: 'night', run: NIGHT, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [], ...written }
}

it('M4fc0fb4bbe851065babadc3210141a4d1dd75bf1ee6021630a55db92177a772f', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).legacy).toBe(false)
})

it('M605ad6fcf1664f8ac4cccacf8dda70e355d47241fdf2eb8dfe1b83785285ac1e', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).payload).toEqual({ command: NIGHT_READ_COMMAND, run: NIGHT, ok: true })
})

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(outcomesOfTheNight({ survivors: [OF_A_KNOWN_CARD], killed: [OF_A_KNOWN_CARD] })).toEqual([nightOutcome({ survived: 1 })])
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(outcomesOfTheNight({ killed: [OF_A_KNOWN_CARD, OF_A_KNOWN_CARD] })).toEqual([nightOutcome({ killed: 1 })])
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(outcomesOfTheNight({ killed: [OF_NO_CARD, OF_A_KNOWN_CARD] })).toEqual([nightOutcome({ killed: 1, unowned: [PR_OF_NO_CARD] })])
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(outcomesOfTheNight({ survivors: [OF_A_KNOWN_CARD, OF_A_KNOWN_CARD] })).toEqual([nightOutcome({ survived: 1 })])
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(outcomesOfTheNight({ survivors: [OF_A_KNOWN_CARD], gone: [OF_A_KNOWN_CARD] })).toEqual([nightOutcome({ survived: 1 })])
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
  expect(told.mergeOfASourceOnAnEmptyCatalog).toEqual({ ...QUIET, rebuiltAt: [MERGE_COMMIT] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergeOfASource).toEqual(QUIET)
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.failedRebuild!.alarms).toMatchObject([{ ts: TS, type: BOARD_ALARM, cardId: null, pr: null, head: null, payload: { reason: 'catalog_rebuild_failed', ref: MERGE_COMMIT, detail: REBUILD_FAILURE } }])
})
