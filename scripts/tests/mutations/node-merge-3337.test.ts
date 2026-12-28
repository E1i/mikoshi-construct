/* eslint-disable test/prefer-lowercase-title -- card #3337 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { MutationSurvivorsParts, NightOutcome, OwnerOfPull } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it, vi } from 'vitest'
import { KILLED_MUTATION, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { MutationSurvivorsWatch, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const CARD = 3337
const PR = 70
const UNKNOWN_PR = 90
const HEAD = 'a'.repeat(40)
const COMMIT = 'b'.repeat(40)
const [NIGHT, NEXT_NIGHT, LAST_NIGHT] = [50, 51, 52] as const
const REASON = 'the time of the night ran out'
const WATCH_FAILURE = 'the artifact is locked'
const REBUILD_FAILURE = 'the graph was not read'
const A_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const NOT_A_TEST = 'scripts/nodes/merge/merge-worker.ts'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const MUTANT: NightMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr: PR }
const SECOND_MUTANT: NightMutant = { ...MUTANT, line: 9, source: 'if (c === d)', replacement: 'if (c !== d)' }

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, files = [], watch = () => [], rebuild = () => ({ kind: 'rebuilt' }) }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [] }
    const repository = { append: ({ payload }) => told.alarms.push(payload) }
    const gitHub = () => ({ status: 200, headers: {}, body: files.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      told.rebuiltAt.push(ref)
      return rebuild()
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, repository)
    node.log = line => told.said.push(String(line))
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', commit: ${JSON.stringify(COMMIT)} }) }
    act(node)
    return told
  }

  const refuse = (why) => { throw new Error(why) }
  const record = node => node.recordSurvivors()
  const merge = node => node.handle({ cardId: ${CARD}, pr: ${PR}, head: ${JSON.stringify(HEAD)} })

  process.stdout.write(JSON.stringify({
    silentOutcome: tell({ watch: () => [${JSON.stringify(GOING)}] }, record),
    recordedOutcome: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, record),
    silentThenRecorded: tell({ watch: () => [${JSON.stringify(GOING)}, ${JSON.stringify(RECORDED)}] }, record),
    failedWatch: tell({ watch: () => refuse(${JSON.stringify(WATCH_FAILURE)}) }, record),
    mergeOfATest: tell({ files: [${JSON.stringify(A_TEST)}] }, merge),
    mergeOnAnEmptyCatalog: tell({ emptyCatalog: true, files: [${JSON.stringify(NOT_A_TEST)}] }, merge),
    mergeOfNoTest: tell({ files: [${JSON.stringify(NOT_A_TEST)}] }, merge),
    failedRebuild: tell({ files: [${JSON.stringify(A_TEST)}], rebuild: () => refuse(${JSON.stringify(REBUILD_FAILURE)}) }, merge),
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

type Nights = Readonly<Record<number, Partial<NightReport>>>

function watchOver(nights: Nights) {
  const readNights = new Set<number>()
  const later = new Set<number>()
  const mutations = {
    survived: vi.fn(() => true),
    unchecked: vi.fn(() => true),
    killed: vi.fn(() => true),
    gone: vi.fn(() => true),
    record: vi.fn((): MutationRecord | null => null),
  } satisfies MutationSurvivorsParts['mutations']
  const ownerOf = vi.fn((pr: number): OwnerOfPull | null => pr === PR ? { card: CARD, release: null } : null)
  const read = vi.fn(() => readNights)
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations,
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: Object.keys(nights).map(Number) }),
      reportOf: run => later.has(run) ? { kind: 'later', why: 'not uploaded yet' } : { kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...nights[run] },
      read,
      markRead: run => void readNights.add(run),
      ownerOf,
    },
    clock: () => new Date(0),
  })
  return { watch, mutations, ownerOf, read, later }
}

function nightRead(run: number, written: Partial<NightOutcome> = {}): object {
  return { kind: 'night', run, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [], ...written }
}

function recordIn(state: MutationRecord['state']): MutationRecord {
  return { state, reason: null, card: CARD, pr: PR, release: null } as MutationRecord
}

it('Mf96a540a72afec0950d2abfa71ac29424fcfc337b3ed3a39f80a706176c794c5', () => {
  const { watch, mutations } = watchOver({ [NIGHT]: { survivors: [{ ...MUTANT, pr: UNKNOWN_PR }] } })

  expect(watch.watch()).toEqual([nightRead(NIGHT, { unowned: [UNKNOWN_PR] })])
  expect(mutations.survived).not.toHaveBeenCalled()
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const { watch, mutations } = watchOver({ [NIGHT]: { killed: [MUTANT] } })
  mutations.record.mockReturnValue(recordIn(OPEN_MUTATION))

  expect(watch.watch()).toEqual([nightRead(NIGHT, { killed: 1 })])
  expect(mutations.unchecked).not.toHaveBeenCalled()
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const { watch } = watchOver({
    [NIGHT]: { survivors: [MUTANT] },
    [NEXT_NIGHT]: { killed: [MUTANT] },
    [LAST_NIGHT]: { unchecked: [{ ...MUTANT, reason: REASON, nights: 1 }] },
  })

  expect(watch.watch()).toEqual([nightRead(NIGHT, { survived: 1 }), nightRead(NEXT_NIGHT, { killed: 1 }), nightRead(LAST_NIGHT, { unchecked: 1 })])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const { watch, ownerOf } = watchOver({ [NIGHT]: { survivors: [MUTANT, SECOND_MUTANT] } })

  expect(watch.watch()).toEqual([nightRead(NIGHT, { survived: 2 })])
  expect(ownerOf.mock.calls).toEqual([[PR]])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const { watch, ownerOf } = watchOver({ [NIGHT]: { survivors: [{ ...MUTANT, pr: UNKNOWN_PR }, { ...SECOND_MUTANT, pr: UNKNOWN_PR }] } })

  expect(watch.watch()).toEqual([nightRead(NIGHT, { unowned: [UNKNOWN_PR] })])
  expect(ownerOf.mock.calls).toEqual([[UNKNOWN_PR]])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const { watch, mutations, later } = watchOver({
    [NIGHT]: { survivors: [MUTANT] },
    [NEXT_NIGHT]: { unchecked: [{ ...MUTANT, reason: REASON, nights: 1 }] },
  })
  later.add(NEXT_NIGHT)
  watch.watch()
  later.clear()
  mutations.record.mockReturnValue(recordIn(KILLED_MUTATION))

  expect(watch.watch()).toEqual([nightRead(NEXT_NIGHT, { unchecked: 1 })])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const { watch, read } = watchOver({})

  expect(watch.watch()).toEqual([])
  expect(read).not.toHaveBeenCalled()
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.silentOutcome).toEqual(QUIET)
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.recordedOutcome).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.silentThenRecorded).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.failedWatch).toEqual({ ...QUIET, said: [`mutations: no survivor read: ${WATCH_FAILURE}`] })
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergeOfATest).toEqual({ ...QUIET, rebuiltAt: [COMMIT] })
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergeOnAnEmptyCatalog).toEqual({ ...QUIET, rebuiltAt: [COMMIT] })
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergeOfNoTest).toEqual(QUIET)
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.failedRebuild!.alarms).toEqual([{ reason: 'catalog_rebuild_failed', ref: COMMIT, detail: REBUILD_FAILURE }])
})
