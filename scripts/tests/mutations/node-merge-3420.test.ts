/* eslint-disable test/prefer-lowercase-title -- card #3420 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { MutationSurvivorsParts, OwnerOfPull, SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { OPEN_MUTATION, UNCHECKED_MUTATION } from '../../core/quality/mutation-record.js'
import { MutationSurvivorsWatch, NIGHTS_LISTED_EVERY_MS, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const CARD = 3420
const PR = 70
const NIGHT = 50
const NEXT_NIGHT = 51
const HEAD = 'a'.repeat(40)
const COMMIT = 'b'.repeat(40)
const MAIN_TIP = 'origin/main'
const A_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NO_TIME = 'the night had no time for it'
const MUTANT: NightMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr: PR }
const ANOTHER_MUTANT: NightMutant = { ...MUTANT, line: 9, source: 'if (c === d)', replacement: 'if (c !== d)' }
const NONE_WRITTEN = { kind: 'night', killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: Record<string, unknown>[]
}

const QUIET: Told = { said: [], rebuiltAt: [], alarms: [] }

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, failedRebuild = false, changed = [], watch = () => [] }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [] }
    const repository = { append: ({ type, pr, payload }) => told.alarms.push({ type, pr, payload }) }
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
    survivorsWithASilentOutcome: tell({ watch: () => [${JSON.stringify(GOING)}, ${JSON.stringify(RECORDED)}] }, recordSurvivors),
    survivorsNotRead: tell({ watch: () => { throw new Error('the bus is locked') } }, recordSurvivors),
    mergedATestOnAFilledCatalog: tell({ changed: [${JSON.stringify(A_TEST)}] }, merge),
    mergedNoTestOnAnEmptyCatalog: tell({ emptyCatalog: true, changed: [${JSON.stringify(NO_TEST)}] }, merge),
    mergedNoTestOnAFilledCatalog: tell({ changed: [${JSON.stringify(NO_TEST)}] }, merge),
    startWithAFailedRebuild: tell({ emptyCatalog: true, failedRebuild: true }, start),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

type RecordOfMutation = ReturnType<MutationSurvivorsParts['mutations']['record']>

class NightsBench {
  recorded: RecordOfMutation = null
  timesReadNightsAsked = 0
  readonly reports = new Map<number, Partial<NightReport>>()
  readonly ownersAskedOf: number[] = []
  readonly uncheckedReasons: string[] = []
  readonly survivorsWatch: MutationSurvivorsWatch
  private nowMs = 0
  private readonly nightsRead = new Set<number>()

  constructor(owner: OwnerOfPull | null = { card: CARD, release: null }) {
    this.survivorsWatch = new MutationSurvivorsWatch({
      on: () => true,
      merged: () => [],
      runOn: () => ({ kind: 'no-job' }),
      artifactOf: () => ({ kind: 'later', why: 'no head here' }),
      mutations: {
        survived: () => true,
        unchecked: (_ts, _actor, _head, { reason }) => {
          this.uncheckedReasons.push(reason)
          return true
        },
        killed: () => true,
        gone: () => true,
        record: () => this.recorded,
      },
      together: work => work(),
      releaseOf: () => null,
      modules: () => ({}),
      alarms: { told: () => new Set(), tell: () => {} },
      nights: {
        finished: () => ({ kind: 'read', value: [...this.reports.keys()] }),
        reportOf: run => ({ kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...this.reports.get(run) }),
        read: () => {
          this.timesReadNightsAsked += 1
          return this.nightsRead
        },
        markRead: run => void this.nightsRead.add(run),
        ownerOf: (pr) => {
          this.ownersAskedOf.push(pr)
          return owner
        },
      },
      clock: () => new Date(this.nowMs),
    })
  }

  watchAfter(run: number, report: Partial<NightReport>): SurvivorsOutcome[] {
    this.reports.set(run, report)
    this.nowMs += NIGHTS_LISTED_EVERY_MS
    return this.survivorsWatch.watch()
  }
}

function recordIn(state: typeof OPEN_MUTATION | typeof UNCHECKED_MUTATION, reason: string | null): RecordOfMutation {
  return { state, reason, card: CARD, pr: PR, release: null } as RecordOfMutation
}

it('M4f39023553e62872f553c1da6debd31eaaa36be755a8466b0e666b223bee8258', () => {
  const { survivorsWatch } = new NightsBench()
  // eslint-disable-next-line dot-notation
  expect(survivorsWatch['turn']).toBe(0)
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const bench = new NightsBench()
  bench.recorded = recordIn(OPEN_MUTATION, null)
  expect(bench.watchAfter(NIGHT, { killed: [MUTANT] })).toEqual([{ ...NONE_WRITTEN, run: NIGHT, killed: 1 }])
  expect(bench.uncheckedReasons).toEqual([])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const bench = new NightsBench()
  bench.recorded = recordIn(UNCHECKED_MUTATION, NO_TIME)
  bench.reports.set(NIGHT, { killed: [MUTANT] })
  expect(bench.watchAfter(NEXT_NIGHT, { unchecked: [{ ...MUTANT, reason: NO_TIME, nights: 1 }] })).toEqual([
    { ...NONE_WRITTEN, run: NIGHT, killed: 1 },
    { ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 },
  ])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const bench = new NightsBench()
  bench.watchAfter(NIGHT, { survivors: [MUTANT, ANOTHER_MUTANT] })
  expect(bench.ownersAskedOf).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const bench = new NightsBench(null)
  bench.watchAfter(NIGHT, { survivors: [MUTANT, ANOTHER_MUTANT] })
  expect(bench.ownersAskedOf).toEqual([PR])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const bench = new NightsBench()
  bench.watchAfter(NIGHT, { survivors: [MUTANT] })
  bench.recorded = recordIn(UNCHECKED_MUTATION, 'an older reason')
  expect(bench.watchAfter(NEXT_NIGHT, { unchecked: [{ ...MUTANT, reason: NO_TIME, nights: 1 }] })).toEqual([{ ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 }])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const bench = new NightsBench()
  expect(bench.survivorsWatch.watch()).toEqual([])
  expect(bench.timesReadNightsAsked).toBe(0)
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.survivorsWithASilentOutcome).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.survivorsRecorded!.said).toHaveLength(1)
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
  expect(told.startWithAFailedRebuild!.alarms).toEqual([{ type: 'board.alarm', pr: null, payload: { reason: 'catalog_rebuild_failed', ref: MAIN_TIP, detail: 'the catalog is locked' } }])
})
