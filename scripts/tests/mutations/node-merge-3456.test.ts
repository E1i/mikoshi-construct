/* eslint-disable test/prefer-lowercase-title -- card #3456 asks each title to be the id of its mutation */
import type { NightMutant, NightOfRun, NightReport, NightUnchecked } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { MutationSurvivorsWatch, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3456
const PR = 70
const NIGHT = 50
const NEXT_NIGHT = 51
const HEAD = 'a'.repeat(40)
const MERGE_COMMIT = 'b'.repeat(40)
const A_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const REBUILD_ERROR = 'depcruise printed no result'
const WATCH_ERROR = 'the artifact is locked'
const NO_TIME = 'the time of the run ended before it was judged'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const MUTANT: NightMutant = { file: 'scripts/nodes/merge/some.ts', line: 7, operator: 'condition-to-true', source: 'if (a)', replacement: 'if (true)', pr: PR }
const OTHER_MUTANT: NightMutant = { ...MUTANT, source: 'if (b)' }
const LEFT_UNCHECKED: NightUnchecked = { ...MUTANT, reason: NO_TIME, nights: 1 }
const UNCHECKED_ON_THE_BUS = { state: 'unchecked', reason: NO_TIME, card: CARD, pr: PR, release: null } as MutationRecord

interface Told {
  said: (string | null)[]
  rebuiltAt: string[]
  events: Record<string, unknown>[]
}

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, files = [], rebuildError = null, watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], events: [] }
    const gitHub = () => ({ status: 200, headers: {}, body: files.map(filename => ({ filename })) })
    const rebuildCatalog = (ref) => {
      if (rebuildError !== null)
        throw new Error(rebuildError)
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch }, rebuildCatalog }, { append: event => told.events.push(event) })
    node.log = line => told.said.push(line)
    node.catalog = { isEmpty: () => emptyCatalog }
    node.executor = { merge: () => ({ kind: 'merged', taskKey: 'merge', commit: ${JSON.stringify(MERGE_COMMIT)}, rule: 'pass' }) }
    act(node)
    return told
  }

  const merge = node => node.handle({ pr: ${PR} })
  const record = node => node.recordSurvivors()

  process.stdout.write(JSON.stringify({
    mergeOfATest: tell({ files: [${JSON.stringify(A_TEST)}] }, merge),
    mergeOfNoTest: tell({ files: [${JSON.stringify(NO_TEST)}] }, merge),
    mergeOfNoTestOnAnEmptyCatalog: tell({ emptyCatalog: true, files: [${JSON.stringify(NO_TEST)}] }, merge),
    mergeWithAFailedRebuild: tell({ files: [${JSON.stringify(A_TEST)}], rebuildError: ${JSON.stringify(REBUILD_ERROR)} }, merge),
    survivorsRecorded: tell({ watch: () => [${JSON.stringify(RECORDED)}] }, record),
    survivorsStillGoing: tell({ watch: () => [${JSON.stringify(GOING)}] }, record),
    survivorsUnread: tell({ watch: () => { throw new Error(${JSON.stringify(WATCH_ERROR)}) } }, record),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

interface NightBench {
  watch: MutationSurvivorsWatch
  reports: Map<number, NightOfRun>
  written: string[]
  ownersAsked: number[]
  readsOfTheNightsRead: () => number
}

function nightOf(found: Partial<NightReport>): NightOfRun {
  return { kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }
}

function nightBench(nights: [number, NightOfRun][], onTheBus: MutationRecord | null = null): NightBench {
  const reports = new Map(nights)
  const written: string[] = []
  const ownersAsked: number[] = []
  const nightsRead = new Set<number>()
  let reads = 0
  const writes = (outcome: string) => (): boolean => {
    written.push(outcome)
    return true
  }
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: { survived: writes('survived'), unchecked: writes('unchecked'), killed: writes('killed'), gone: writes('gone'), record: () => onTheBus },
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: [...reports.keys()] }),
      reportOf: run => reports.get(run)!,
      read: () => {
        reads += 1
        return new Set(nightsRead)
      },
      markRead: run => void nightsRead.add(run),
      ownerOf: (pr) => {
        ownersAsked.push(pr)
        return { card: CARD, release: null }
      },
    },
    clock: () => new Date(TS),
  })
  return { watch, reports, written, ownersAsked, readsOfTheNightsRead: () => reads }
}

function ownersAskedForTwoMutantsOfOnePull(): number[] {
  const { watch, ownersAsked } = nightBench([[NIGHT, nightOf({ survivors: [MUTANT, OTHER_MUTANT] })]])
  watch.watch()
  return ownersAsked
}

it('M4f39023553e62872f553c1da6debd31eaaa36be755a8466b0e666b223bee8258', () => {
  // eslint-disable-next-line dot-notation
  expect(nightBench([]).watch['turn']).toBe(0)
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const { watch, written } = nightBench([[NIGHT, nightOf({ killed: [MUTANT] })]], UNCHECKED_ON_THE_BUS)
  watch.watch()
  expect(written).toEqual(['killed'])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const { watch, written } = nightBench([[NIGHT, nightOf({ killed: [MUTANT] })], [NEXT_NIGHT, nightOf({ unchecked: [LEFT_UNCHECKED] })]], UNCHECKED_ON_THE_BUS)
  watch.watch()
  expect(written).toEqual(['killed', 'unchecked'])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  expect(ownersAskedForTwoMutantsOfOnePull()).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  expect(ownersAskedForTwoMutantsOfOnePull()).toHaveLength(1)
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const { watch, reports, written } = nightBench([[NIGHT, nightOf({ killed: [MUTANT] })], [NEXT_NIGHT, { kind: 'later', why: 'rate limit' }]], UNCHECKED_ON_THE_BUS)
  watch.watch()
  reports.set(NEXT_NIGHT, nightOf({ unchecked: [LEFT_UNCHECKED] }))
  expect(watch.watch()).toMatchObject([{ kind: 'night', run: NEXT_NIGHT, unchecked: 0 }])
  expect(written).toEqual(['killed'])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const { watch, readsOfTheNightsRead } = nightBench([])
  expect(watch.watch()).toEqual([])
  expect(readsOfTheNightsRead()).toBe(0)
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.survivorsStillGoing!.said).toEqual([])
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.survivorsRecorded!.said).toEqual([survivorsLine(RECORDED)])
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.survivorsRecorded!.said).toHaveLength(1)
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.survivorsUnread!.said).toEqual([`mutations: no survivor read: ${WATCH_ERROR}`])
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergeOfATest!.rebuiltAt).toEqual([MERGE_COMMIT])
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergeOfNoTestOnAnEmptyCatalog!.rebuiltAt).toEqual([MERGE_COMMIT])
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergeOfNoTest!.rebuiltAt).toEqual([])
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.mergeWithAFailedRebuild!.events).toMatchObject([{ type: BOARD_ALARM, payload: { reason: 'catalog_rebuild_failed', ref: MERGE_COMMIT, detail: REBUILD_ERROR } }])
})
