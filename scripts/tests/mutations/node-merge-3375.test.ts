/* eslint-disable test/prefer-lowercase-title -- card #3375 asks each title to be the id of its mutation */
import type { NightMutant, NightOfRun, NightReport, NightUnchecked } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { KILLED_MUTATION, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { MutationSurvivorsWatch, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const CARD = 3375
const PR = 70
const PR_WITH_NO_CARD = 90
const HEAD = 'a'.repeat(40)
const COMMIT = 'b'.repeat(40)
const MAIN_TIP = 'origin/main'
const NIGHT = 50
const NEXT_NIGHT = 51
const A_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NONE_WRITTEN = { kind: 'night', killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: { type: string, pr: number | null, payload: Record<string, unknown> }[]
}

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
    survivorsWithASilentOutcome: tell({ watch: () => [${JSON.stringify(GOING)}] }, recordSurvivors),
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

function mutantOf(file: string, pr: number = PR): NightMutant {
  return { file: `scripts/ci/${file}.ts`, line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr }
}

function leftUnchecked(mutant: NightMutant): NightUnchecked {
  return { ...mutant, reason: 'no test loads its file', nights: 1 }
}

function nightOf(found: Partial<NightReport>): NightOfRun {
  return { kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }
}

class NightsWorld {
  readonly ownersAsked: number[] = []
  readonly uncheckedWritten: string[] = []
  readNightsAsked = 0
  private readonly readNights = new Set<number>()
  private readonly survivorsWatch: MutationSurvivorsWatch

  constructor(readonly nights: Record<number, NightOfRun>, recorded: MutationRecord['state'] | null = null) {
    this.survivorsWatch = new MutationSurvivorsWatch({
      on: () => true,
      merged: () => [],
      runOn: () => ({ kind: 'no-job' }),
      artifactOf: () => ({ kind: 'later', why: 'no head here' }),
      mutations: {
        survived: () => true,
        unchecked: (_ts, _actor, _head, { file }) => this.uncheckedWritten.push(file) > 0,
        killed: () => true,
        gone: () => true,
        record: () => recorded === null ? null : { state: recorded, reason: null, card: CARD, pr: PR, release: null } as MutationRecord,
      },
      together: work => work(),
      releaseOf: () => null,
      modules: () => ({}),
      alarms: { told: () => new Set(), tell: () => {} },
      nights: {
        finished: () => ({ kind: 'read', value: Object.keys(this.nights).map(Number) }),
        reportOf: run => this.nights[run]!,
        read: () => {
          this.readNightsAsked += 1
          return this.readNights
        },
        markRead: run => void this.readNights.add(run),
        ownerOf: (pr) => {
          this.ownersAsked.push(pr)
          return pr === PR ? { card: CARD, release: null } : null
        },
      },
      clock: () => new Date(0),
    })
  }

  turn(): SurvivorsOutcome[] {
    return this.survivorsWatch.watch()
  }
}

it('Mf96a540a72afec0950d2abfa71ac29424fcfc337b3ed3a39f80a706176c794c5', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [mutantOf('a', PR_WITH_NO_CARD)] }) })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, unowned: [PR_WITH_NO_CARD] }])
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ killed: [mutantOf('a')] }) }, OPEN_MUTATION)
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, killed: 1 }])
  expect(world.uncheckedWritten).toEqual([])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ killed: [mutantOf('a')] }), [NEXT_NIGHT]: nightOf({ unchecked: [leftUnchecked(mutantOf('a'))] }) }, OPEN_MUTATION)
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, killed: 1 }, { ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 }])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [mutantOf('a'), mutantOf('b')] }) })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, survived: 2 }])
  expect(world.ownersAsked).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [mutantOf('a', PR_WITH_NO_CARD), mutantOf('b', PR_WITH_NO_CARD)] }) })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, unowned: [PR_WITH_NO_CARD] }])
  expect(world.ownersAsked).toEqual([PR_WITH_NO_CARD])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [mutantOf('a')] }), [NEXT_NIGHT]: { kind: 'later', why: 'rate limit' } }, KILLED_MUTATION)
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NIGHT, survived: 1 }, { kind: 'night-later', run: NEXT_NIGHT, why: 'rate limit' }])
  world.nights[NEXT_NIGHT] = nightOf({ unchecked: [leftUnchecked(mutantOf('a'))] })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 }])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const world = new NightsWorld({})
  expect(world.turn()).toEqual([])
  expect(world.readNightsAsked).toBe(0)
})

it('M3fd4130443960e61ac2a06ba98ca39ed121497925261c790f473b787ce6d321c', () => {
  expect(told.survivorsWithASilentOutcome!.said).toEqual([])
})

it('M4c93d05cec86db40adf0627a39e6eb2a36be350d927b24736d055726fbcdba19', () => {
  expect(told.survivorsRecorded!.said).toEqual([survivorsLine(RECORDED)])
})

it('Mde60559d9a8e595f32af8153ac4264a5319653ce8784bebd04b10af542c8a112', () => {
  expect(told.survivorsRecorded!.said).toEqual([survivorsLine(RECORDED)])
})

it('Me5c7d50c86716c3d70e8b7ef8b962ce85b511dc40b6a60ef698e89c8100fa484', () => {
  expect(told.survivorsNotRead!.said).toEqual(['mutations: no survivor read: the bus is locked'])
})

it('M3e2c6727274b94d0683cf073f057b08a011bbdef7b69d0161b09b4d8abf74e3a', () => {
  expect(told.mergedATestOnAFilledCatalog!.rebuiltAt).toEqual([COMMIT])
})

it('Md602733d6d02e47feda4ae195280a898ba03f24244f0d41f30dd2f408fbc7a62', () => {
  expect(told.mergedNoTestOnAnEmptyCatalog!.rebuiltAt).toEqual([COMMIT])
})

it('Mde60e2ac2e776a64d6b83c608664eacf55f68185f6d186d2e0539220d5e20223', () => {
  expect(told.mergedNoTestOnAFilledCatalog).toEqual({ said: [], rebuiltAt: [], alarms: [] })
})

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(told.startWithAFailedRebuild!.alarms).toEqual([{ type: 'board.alarm', pr: null, payload: { reason: 'catalog_rebuild_failed', ref: MAIN_TIP, detail: 'the catalog is locked' } }])
})
