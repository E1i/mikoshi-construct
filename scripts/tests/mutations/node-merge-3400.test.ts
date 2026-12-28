/* eslint-disable test/prefer-lowercase-title -- card #3400 asks each title to be the id of its mutation */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { MutationSurvivorsWatch, survivorsLine, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const TEN_MINUTES_MS = 600_000
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const TS = '1970-01-01T00:00:00.000Z'
const PR = 70
const COMMIT = 'b'.repeat(40)
const MAIN_TIP = 'origin/main'
const A_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const

interface Alarm {
  type: string
  pr: number | null
  payload: Record<string, unknown>
  legacy: boolean
}

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Alarm[]
}

const QUIET: Told = { said: [], rebuiltAt: [], alarms: [] }

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, failedRebuild = false, changed = [], watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [] }
    const repository = { append: ({ type, pr, payload, legacy }) => told.alarms.push({ type, pr, payload, legacy }) }
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (failedRebuild)
        throw new Error('the catalog is locked')
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, repository)
    node.log = line => told.said.push(String(line))
    node.hasALiveVerdict = () => true
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', commit: ${JSON.stringify(COMMIT)} }) }
    act(node)
    return told
  }

  const start = node => node.before()
  const recordSurvivors = node => node.recordSurvivors()
  const merge = node => node.handle({ pr: ${PR} })

  process.stdout.write(JSON.stringify({
    survivorsRecorded: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, recordSurvivors),
    survivorsWithASilentOutcome: tell({ watch: () => [${JSON.stringify(GOING)}] }, recordSurvivors),
    survivorsNotRead: tell({ watch: () => { throw new Error('the bus is locked') } }, recordSurvivors),
    mergedATestOnAFilledCatalog: tell({ changed: [${JSON.stringify(A_TEST)}] }, merge),
    mergedNoTestOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(NO_TEST)}] }, merge),
    mergedNoTestOnAFilledCatalog: tell({ changed: [${JSON.stringify(NO_TEST)}] }, merge),
    startWithAFailedRebuild: tell({ emptyCatalog: true, failedRebuild: true }, start),
  }))
`

function outputOf(args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...args], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, ...env } })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  return stdout
}

let told: Record<string, Told> = {}
let saidByTheProgram = ''

beforeAll(() => {
  told = JSON.parse(outputOf(['--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS])) as Record<string, Told>
  saidByTheProgram = outputOf([MERGE_ROOT], { [STAMP_ENV]: '1' })
}, SETUP_LIMIT_MS)

interface CountedWatch {
  watch: MutationSurvivorsWatch
  timesListed: () => number
}

function watchAt(clock: () => Date): CountedWatch {
  let listed = 0
  const watch = new MutationSurvivorsWatch({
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
      finished: () => {
        listed += 1
        return { kind: 'read', value: [] }
      },
      reportOf: () => ({ kind: 'later', why: 'no night here' }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: () => null,
    },
    clock,
  })
  return { watch, timesListed: () => listed }
}

function listsAfter(ms: number): number {
  let nowMs = 0
  const { watch, timesListed } = watchAt(() => new Date(nowMs))
  watch.watch()
  nowMs = ms
  watch.watch()
  return timesListed()
}

function turnCountedAfter(watches: number): number {
  const { watch } = watchAt(() => new Date(0))
  for (let asked = 0; asked < watches; asked += 1)
    watch.watch()
  // eslint-disable-next-line dot-notation
  return watch['turn']
}

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.startWithAFailedRebuild!.alarms.map(({ legacy }) => legacy)).toEqual([false])
})

it('M38c101f48d764fe7a50a39278db1664912b23ac629bcd9cf480ad6656460c344', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})

it('M4f39023553e62872f553c1da6debd31eaaa36be755a8466b0e666b223bee8258', () => {
  expect(turnCountedAfter(0)).toBe(0)
})

it('Mbca9974ad7280602ecbdb0181b22e526757e37e3b240e3a17a280bc97b58a80f', () => {
  expect(listsAfter(TEN_MINUTES_MS)).toBe(2)
})

it('Me239abe791b4797edba530b5b6e2656a9ffc471136e92f12b2dcb940faab8af0', () => {
  expect([listsAfter(TEN_MINUTES_MS - 1), listsAfter(TEN_MINUTES_MS)]).toEqual([1, 2])
})

it('Mffb78f705fd46efc27a52d990c5d164233cd39d01560139344dd79f8d54fde79', () => {
  expect(turnCountedAfter(2) - turnCountedAfter(1)).toBe(1)
})

it('M08835b797743f60867725c3bdd37a4cb3ed4fbdc6c164245b1aee28a9c3e9825', () => {
  expect(unreadAlarm({ ref: 'night:50', name: 'night run 50' }, 'it was refused', TS).legacy).toBe(false)
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.survivorsWithASilentOutcome).toEqual(QUIET)
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.survivorsRecorded!.said).toContain(survivorsLine(RECORDED))
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.survivorsRecorded).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.survivorsNotRead).toEqual({ ...QUIET, said: ['mutations: no survivor read: the bus is locked'] })
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergedATestOnAFilledCatalog).toEqual({ ...QUIET, rebuiltAt: [COMMIT] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergedNoTestOnAnEmptyCatalog).toEqual({ ...QUIET, rebuiltAt: [COMMIT] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergedNoTestOnAFilledCatalog).toEqual(QUIET)
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.startWithAFailedRebuild!.alarms).toMatchObject([{ type: 'board.alarm', pr: null, payload: { reason: 'catalog_rebuild_failed', ref: MAIN_TIP, detail: 'the catalog is locked' } }])
})
