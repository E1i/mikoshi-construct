/* eslint-disable test/prefer-lowercase-title -- card #3287 asks each title to be the id of its mutation */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { MUTATION_SURVIVORS_ACTOR, MUTATIONS_UNREAD, MutationSurvivorsWatch, survivorsLine, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const TEN_MINUTES_MS = 600_000
const TS = '1970-01-01T00:00:00.000Z'
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const CARD = 3287
const PR = 70
const MERGED_COMMIT = 'b'.repeat(40)
const CHANGED_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const CHANGED_SOURCE = 'scripts/core/node.ts'
const WATCH_FAILURE = 'the artifact is locked'
const REBUILD_FAILURE = 'the catalog is locked'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const

interface Told {
  said: string[]
  rebuiltAt: string[]
  events: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, failedRebuild = false, watch, changed = [] }, act) {
    const told = { said: [], rebuiltAt: [], events: [] }
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (failedRebuild)
        throw new Error(${JSON.stringify(REBUILD_FAILURE)})
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: watch && { watch }, rebuildCatalog }, { append: event => told.events.push(event) })
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', taskKey: 'merge', commit: ${JSON.stringify(MERGED_COMMIT)}, rule: 'auto' }) }
    act(node)
    return told
  }

  const record = node => node.recordSurvivors()
  const merge = node => node.handle({ pr: ${PR}, cardId: ${CARD} })
  const failedWatch = () => { throw new Error(${JSON.stringify(WATCH_FAILURE)}) }

  process.stdout.write(JSON.stringify({
    survivorsRecorded: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, record),
    runStillGoing: tell({ watch: () => [${JSON.stringify(GOING)}] }, record),
    watchFailed: tell({ watch: failedWatch }, record),
    mergeOfATest: tell({ changed: [${JSON.stringify(CHANGED_TEST)}] }, merge),
    mergeOfASource: tell({ changed: [${JSON.stringify(CHANGED_SOURCE)}] }, merge),
    mergeOfASourceOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(CHANGED_SOURCE)}] }, merge),
    rebuildFailed: tell({ failedRebuild: true, changed: [${JSON.stringify(CHANGED_TEST)}] }, merge),
  }))
`

const QUIET: Told = { said: [], rebuiltAt: [], events: [] }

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

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.runStillGoing).toEqual(QUIET)
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.survivorsRecorded!.said).toContain(survivorsLine(RECORDED))
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.survivorsRecorded).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.watchFailed).toEqual({ ...QUIET, said: [`mutations: no survivor read: ${WATCH_FAILURE}`] })
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergeOfATest).toEqual({ ...QUIET, rebuiltAt: [MERGED_COMMIT] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergeOfASourceOnAnEmptyCatalog).toEqual({ ...QUIET, rebuiltAt: [MERGED_COMMIT] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergeOfASource).toEqual(QUIET)
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.rebuildFailed!.events).toMatchObject([{ ts: TS, type: BOARD_ALARM, cardId: null, pr: null, head: null, payload: { reason: 'catalog_rebuild_failed', ref: MERGED_COMMIT, detail: REBUILD_FAILURE } }])
})

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.rebuildFailed!.events.map(({ legacy }) => legacy)).toEqual([false])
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
  expect(unreadAlarm({ ref: 'night:50', name: 'night run 50' }, 'it was refused', TS)).toEqual({ ts: TS, type: BOARD_ALARM, actor: MUTATION_SURVIVORS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${MUTATIONS_UNREAD}:night:50`, payload: { reason: MUTATIONS_UNREAD, ref: 'night:50', detail: 'night run 50: it was refused' }, legacy: false })
})
