/* eslint-disable test/prefer-lowercase-title -- card #3325 asks each title to be the id of its mutation */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { MutationSurvivorsWatch, survivorsLine, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const TEN_MINUTES_MS = 600_000
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const PR = 70
const TS = '1970-01-01T00:00:00.000Z'
const MERGE_COMMIT = 'b'.repeat(40)
const NEW_TEST = 'scripts/tests/core/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const REBUILD_FAILURE = 'depcruise printed no result'
const WATCH_FAILURE = 'the artifact is locked'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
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

function nightListsAfter(ms: number): number {
  let nowMs = 0
  let lists = 0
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
        lists += 1
        return { kind: 'read', value: [] }
      },
      reportOf: () => ({ kind: 'later', why: 'no night here' }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: () => null,
    },
    clock: () => new Date(nowMs),
  })
  watch.watch()
  nowMs = ms
  watch.watch()
  return lists
}

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.failedRebuild!.alarms.map(({ legacy }) => legacy)).toEqual([false])
})

it('M38c101f48d764fe7a50a39278db1664912b23ac629bcd9cf480ad6656460c344', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})

it('Mbca9974ad7280602ecbdb0181b22e526757e37e3b240e3a17a280bc97b58a80f', () => {
  expect(nightListsAfter(TEN_MINUTES_MS)).toBe(2)
})

it('Me239abe791b4797edba530b5b6e2656a9ffc471136e92f12b2dcb940faab8af0', () => {
  expect([nightListsAfter(TEN_MINUTES_MS - 1), nightListsAfter(TEN_MINUTES_MS)]).toEqual([1, 2])
})

it('M08835b797743f60867725c3bdd37a4cb3ed4fbdc6c164245b1aee28a9c3e9825', () => {
  expect(unreadAlarm({ ref: 'night:50', name: 'night run 50' }, 'it was refused', TS).legacy).toBe(false)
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
  expect(told.failedRebuild!.alarms).toMatchObject([{ ts: TS, type: BOARD_ALARM, cardId: null, pr: null, head: null, payload: { reason: 'catalog_rebuild_failed', ref: MERGE_COMMIT, detail: REBUILD_FAILURE } }])
})
