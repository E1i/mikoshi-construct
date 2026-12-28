/* eslint-disable test/prefer-lowercase-title -- card #3434 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { NightOutcome, OwnerOfPull } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { MutationSurvivorsWatch, survivorsLine } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const NODE_WITH_TSX = ['--disable-warning=ExperimentalWarning', '--import', 'tsx']
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const STAMPED_SWITCHED_OFF_LINE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3434
const PR = 70
const PR_WITH_NO_CARD = 71
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const COMMIT = 'c'.repeat(40)
const A_TEST_FILE = 'scripts/tests/nodes/some.test.ts'
const NOT_A_TEST_FILE = 'README.md'
const REBUILD_FAILURE = 'no depcruise here'
const WATCH_FAILURE = 'no survivors here'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const

interface Told {
  said: string[]
  rebuiltAt: string[]
  events: { type: string, payload: Record<string, unknown> }[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, changed = [], watch = () => [], rebuildFails = false }, act) {
    const told = { said: [], rebuiltAt: [], events: [] }
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (rebuildFails)
        throw new Error(${JSON.stringify(REBUILD_FAILURE)})
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, { append: event => told.events.push(event) })
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', commit: ${JSON.stringify(COMMIT)} }) }
    act(node)
    return told
  }

  const merge = node => node.handle({ pr: ${PR}, cardId: ${CARD} })
  const readSurvivors = node => node.recordSurvivors()

  process.stdout.write(JSON.stringify({
    outcomesRead: tell({ watch: () => [${JSON.stringify(GOING)}, ${JSON.stringify(RECORDED)}] }, readSurvivors),
    outcomesNotRead: tell({ watch: () => { throw new Error(${JSON.stringify(WATCH_FAILURE)}) } }, readSurvivors),
    mergedATest: tell({ changed: [${JSON.stringify(A_TEST_FILE)}] }, merge),
    mergedNoTest: tell({ changed: [${JSON.stringify(NOT_A_TEST_FILE)}] }, merge),
    mergedNoTestOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(NOT_A_TEST_FILE)}] }, merge),
    mergedWithAFailedRebuild: tell({ changed: [${JSON.stringify(A_TEST_FILE)}], rebuildFails: true }, merge),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, [...NODE_WITH_TSX, '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

const MUTANT: NightMutant = { file: 'scripts/nodes/merge/some.ts', line: 7, operator: 'condition-to-true', source: 'if (a)', replacement: 'if (true)', pr: PR }
const MUTANT_WITH_NO_CARD: NightMutant = { ...MUTANT, pr: PR_WITH_NO_CARD }

interface NightTold {
  outcomes: unknown[]
  survivedOn: (number | undefined)[]
}

function readNight(survivors: NightMutant[]): NightTold {
  const survivedOn: NightTold['survivedOn'] = []
  const report: NightReport = { head: HEAD, taken: [PR], survivors, killed: [], gone: [], unchecked: [] }
  const ownerOf = (pr: number): OwnerOfPull | null => pr === PR ? { card: CARD, release: null } : null
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: {
      survived: (_ts, _actor, _head, survivor) => {
        survivedOn.push((survivor as { pr: number } | null)?.pr)
        return true
      },
      unchecked: () => true,
      killed: () => true,
      gone: () => true,
      record: (): MutationRecord | null => null,
    },
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: [NIGHT] }),
      reportOf: () => ({ kind: 'read', ...report }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf,
    },
    clock: () => new Date(TS),
  })
  return { outcomes: watch.watch(), survivedOn }
}

function nightWith(survived: number, unowned: number[]): NightOutcome {
  return { kind: 'night', run: NIGHT, killed: 0, survived, gone: 0, unchecked: 0, unowned }
}

it('M51bd553e689bafd6492a25113ee11ed24cde90df33cf40a0a581f4961035eeb9', () => {
  const { stdout } = spawnSync(process.execPath, [...NODE_WITH_TSX, MERGE_ROOT], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, [STAMP_ENV]: '1' } })
  expect(stdout).toMatch(STAMPED_SWITCHED_OFF_LINE)
}, SETUP_LIMIT_MS)

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(readNight([MUTANT, MUTANT])).toEqual({ outcomes: [nightWith(1, [])], survivedOn: [PR] })
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(readNight([MUTANT, MUTANT]).survivedOn).toEqual([PR])
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(readNight([MUTANT_WITH_NO_CARD, MUTANT])).toEqual({ outcomes: [nightWith(1, [PR_WITH_NO_CARD])], survivedOn: [PR] })
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(readNight([MUTANT, MUTANT]).survivedOn).toEqual([PR])
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(readNight([MUTANT, MUTANT]).survivedOn).toEqual([PR])
})

it('Mf96a540a72afec0950d2abfa71ac29424fcfc337b3ed3a39f80a706176c794c5', () => {
  expect(readNight([MUTANT_WITH_NO_CARD])).toEqual({ outcomes: [nightWith(0, [PR_WITH_NO_CARD])], survivedOn: [] })
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.outcomesRead!.said).toEqual([survivorsLine(RECORDED)])
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.outcomesRead!.said).toContain(survivorsLine(RECORDED))
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.outcomesRead!.said).toContain(survivorsLine(RECORDED))
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.outcomesNotRead!.said).toEqual([`mutations: no survivor read: ${WATCH_FAILURE}`])
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergedATest!.rebuiltAt).toEqual([COMMIT])
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergedNoTestOnAnEmptyCatalog!.rebuiltAt).toEqual([COMMIT])
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergedNoTest).toEqual({ said: [], rebuiltAt: [], events: [] })
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.mergedWithAFailedRebuild!.events).toMatchObject([{ type: 'board.alarm', payload: { reason: 'catalog_rebuild_failed', ref: COMMIT, detail: REBUILD_FAILURE } }])
})
