/* eslint-disable test/prefer-lowercase-title -- card #3471 asks each title to be the id of its mutation */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { MutationSurvivorsWatch, nightReadDraft, survivorsLine, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TEN_MINUTES_MS = 600_000
const TS = '1970-01-01T00:00:00.000Z'
const PR = 71
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const COMMIT = 'c'.repeat(40)
const TEST_FILE = 'scripts/tests/bus/db.test.ts'
const PROSE_FILE = 'README.md'
const REBUILD_ERROR = 'the graph is not read'
const WATCH_ERROR = 'the artifact list is not read'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const LATER = { kind: 'later', pr: PR, why: 'rate limit' } as const
const GOING = { kind: 'going', pr: PR } as const

interface Told {
  said: string[]
  rebuiltAt: string[]
  events: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, changed = [], rebuildError = null, watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], events: [] }
    const gitHub = () => ({ status: 200, headers: {}, body: changed.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      told.rebuiltAt.push(ref)
      if (rebuildError !== null)
        throw new Error(rebuildError)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, { append: event => told.events.push(event) })
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    act(node)
    return told
  }

  const survivors = node => node.recordSurvivors()
  const merged = node => node.refreshCatalog(${JSON.stringify(COMMIT)}, { pr: ${PR} })

  process.stdout.write(JSON.stringify({
    survivorsRecorded: tell({ watch: () => [${JSON.stringify(RECORDED)}, ${JSON.stringify(LATER)}] }, survivors),
    survivorsStillGoing: tell({ watch: () => [${JSON.stringify(GOING)}] }, survivors),
    survivorsUnread: tell({ watch: () => { throw new Error(${JSON.stringify(WATCH_ERROR)}) } }, survivors),
    mergedATest: tell({ changed: [${JSON.stringify(TEST_FILE)}] }, merged),
    mergedProse: tell({ changed: [${JSON.stringify(PROSE_FILE)}] }, merged),
    mergedProseOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(PROSE_FILE)}] }, merged),
    rebuildFailed: tell({ emptyCatalog: true, rebuildError: ${JSON.stringify(REBUILD_ERROR)} }, merged),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

class ListingBench {
  now = 0
  listed = 0

  readonly watch = new MutationSurvivorsWatch({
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
        this.listed += 1
        return { kind: 'read', value: [] }
      },
      reportOf: () => ({ kind: 'later', why: 'no night here' }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: () => null,
    },
    clock: () => new Date(this.now),
  })

  listedAfter(ms: number): number {
    this.watch.watch()
    this.now += ms
    this.watch.watch()
    return this.listed
  }
}

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.rebuildFailed!.events).toMatchObject([{ legacy: false }])
})

it('Mbca9974ad7280602ecbdb0181b22e526757e37e3b240e3a17a280bc97b58a80f', () => {
  expect(new ListingBench().listedAfter(TEN_MINUTES_MS - 1)).toBe(1)
  expect(new ListingBench().listedAfter(TEN_MINUTES_MS)).toBe(2)
})

it('Me239abe791b4797edba530b5b6e2656a9ffc471136e92f12b2dcb940faab8af0', () => {
  expect(new ListingBench().listedAfter(TEN_MINUTES_MS)).toBe(2)
})

it('Mffb78f705fd46efc27a52d990c5d164233cd39d01560139344dd79f8d54fde79', () => {
  const { watch } = new ListingBench()
  watch.watch()
  // eslint-disable-next-line dot-notation
  expect(watch['turn']).toBe(1)
})

it('M08835b797743f60867725c3bdd37a4cb3ed4fbdc6c164245b1aee28a9c3e9825', () => {
  expect(unreadAlarm({ ref: `night:${NIGHT}`, name: `night run ${NIGHT}` }, 'no artifact', TS)).toMatchObject({ payload: { ref: `night:${NIGHT}`, detail: `night run ${NIGHT}: no artifact` }, legacy: false })
})

it('M4fc0fb4bbe851065babadc3210141a4d1dd75bf1ee6021630a55db92177a772f', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS)).toMatchObject({ head: HEAD, legacy: false })
})

it('M605ad6fcf1664f8ac4cccacf8dda70e355d47241fdf2eb8dfe1b83785285ac1e', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS)).toMatchObject({ payload: { run: NIGHT, ok: true } })
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.survivorsStillGoing!.said).toEqual([])
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.survivorsRecorded!.said).toEqual([survivorsLine(RECORDED), survivorsLine(LATER)])
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.survivorsRecorded!.said).toContain(survivorsLine(RECORDED))
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.survivorsUnread!.said).toEqual([`mutations: no survivor read: ${WATCH_ERROR}`])
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergedATest).toEqual({ said: [], rebuiltAt: [COMMIT], events: [] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergedProseOnAnEmptyCatalog).toEqual({ said: [], rebuiltAt: [COMMIT], events: [] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergedProse).toEqual({ said: [], rebuiltAt: [], events: [] })
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.rebuildFailed!.events).toMatchObject([{ payload: { reason: 'catalog_rebuild_failed', ref: COMMIT, detail: REBUILD_ERROR } }])
})
