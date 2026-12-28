/* eslint-disable test/prefer-lowercase-title -- card #3477 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { CATALOG_REBUILD_FAILED } from '../../nodes/merge/merge-worker.js'
import { MutationSurvivorsWatch, survivorsLine } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3477
const PR = 70
const PR_WITH_NO_CARD = 90
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const COMMIT = 'c'.repeat(40)
const TEST_FILE = 'scripts/tests/ci/a.test.ts'
const PLAIN_FILE = 'README.md'
const REBUILD_FAULT = 'the worktree was refused'
const WATCH_FAULT = 'the runs were refused'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const RECORDED_NEXT = { ...RECORDED, pr: PR + 1 } as const
const GOING = { kind: 'going', pr: PR } as const

interface Told {
  said: string[]
  rebuiltAt: string[]
  events: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, changed = [], rebuildFault = null, watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], events: [] }
    const repository = { append: event => told.events.push(event) }
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (rebuildFault !== null)
        throw new Error(rebuildFault)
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

  const readSurvivors = node => node.recordSurvivors()
  const merge = node => node.handle({ cardId: ${CARD}, pr: ${PR}, head: ${JSON.stringify(HEAD)} })
  const outcomes = (...found) => ({ watch: () => found })

  process.stdout.write(JSON.stringify({
    silentOutcome: tell(outcomes(${JSON.stringify(GOING)}), readSurvivors),
    oneOutcome: tell(outcomes(${JSON.stringify(RECORDED)}), readSurvivors),
    twoOutcomes: tell(outcomes(${JSON.stringify(RECORDED)}, ${JSON.stringify(RECORDED_NEXT)}), readSurvivors),
    refusedWatch: tell({ watch: () => { throw new Error(${JSON.stringify(WATCH_FAULT)}) } }, readSurvivors),
    mergedATest: tell({ changed: [${JSON.stringify(TEST_FILE)}] }, merge),
    mergedNoTest: tell({ changed: [${JSON.stringify(PLAIN_FILE)}] }, merge),
    mergedNoTestOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(PLAIN_FILE)}] }, merge),
    refusedRebuild: tell({ emptyCatalog: true, rebuildFault: ${JSON.stringify(REBUILD_FAULT)} }, merge),
  }))
`

let told: Record<string, Told> = {}
let saidByTheProgram = ''

function outputOf(args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...args], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, ...env } })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  return stdout
}

beforeAll(() => {
  told = JSON.parse(outputOf(['--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS])) as Record<string, Told>
  saidByTheProgram = outputOf([MERGE_ROOT], { [STAMP_ENV]: '1' })
}, SETUP_LIMIT_MS)

const inPull = (pr: number): NightMutant => ({ file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr })

interface NightRead {
  outcomes: SurvivorsOutcome[]
  writes: string[]
}

function readNight(found: Partial<NightReport>): NightRead {
  const writes: string[] = []
  const write = (kind: string) => (): boolean => {
    writes.push(kind)
    return true
  }
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: { survived: write('survived'), unchecked: write('unchecked'), killed: write('killed'), gone: write('gone'), record: () => null },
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
  })
  return { outcomes: watch.watch(), writes }
}

const nightWith = (written: object): SurvivorsOutcome => ({ kind: 'night', run: NIGHT, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [], ...written })

it('M51bd553e689bafd6492a25113ee11ed24cde90df33cf40a0a581f4961035eeb9', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(readNight({ survivors: [inPull(PR)], killed: [inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1 })], writes: ['survived'] })
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(readNight({ survivors: [inPull(PR)], gone: [inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1 })], writes: ['survived'] })
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(readNight({ survivors: [inPull(PR_WITH_NO_CARD), inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1, unowned: [PR_WITH_NO_CARD] })], writes: ['survived'] })
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(readNight({ survivors: [inPull(PR), inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1 })], writes: ['survived'] })
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(readNight({ killed: [inPull(PR)], gone: [inPull(PR)] })).toEqual({ outcomes: [nightWith({ killed: 1 })], writes: ['unchecked', 'killed'] })
})

it('Mf96a540a72afec0950d2abfa71ac29424fcfc337b3ed3a39f80a706176c794c5', () => {
  expect(readNight({ survivors: [inPull(PR_WITH_NO_CARD)] })).toEqual({ outcomes: [nightWith({ unowned: [PR_WITH_NO_CARD] })], writes: [] })
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.silentOutcome!.said).toEqual([])
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.oneOutcome!.said).toEqual([survivorsLine(RECORDED)])
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.twoOutcomes!.said).toEqual([survivorsLine(RECORDED), survivorsLine(RECORDED_NEXT)])
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.refusedWatch!.said).toEqual([`mutations: no survivor read: ${WATCH_FAULT}`])
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergedATest).toEqual({ said: [], rebuiltAt: [COMMIT], events: [] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergedNoTestOnAnEmptyCatalog).toEqual({ said: [], rebuiltAt: [COMMIT], events: [] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergedNoTest).toEqual({ said: [], rebuiltAt: [], events: [] })
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.refusedRebuild!.events).toMatchObject([{ ts: TS, type: BOARD_ALARM, payload: { reason: CATALOG_REBUILD_FAILED, ref: COMMIT, detail: REBUILD_FAULT }, legacy: false }])
})
