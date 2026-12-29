/* eslint-disable test/prefer-lowercase-title -- card #3512 asks each title to be the id of its mutation */
import type { NightMutant, NightOfRun, NightReport, NightUnchecked } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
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
const CARD = 3512
const PR = 71
const UNKNOWN_PR = 90
const NIGHT = 50
const NEXT_NIGHT = 51
const HEAD = 'a'.repeat(40)
const COMMIT = 'c'.repeat(40)
const TEST_FILE = 'scripts/tests/bus/db.test.ts'
const PROSE_FILE = 'README.md'
const REBUILD_ERROR = 'the graph is not read'
const WATCH_ERROR = 'the artifact list is not read'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const LATER = { kind: 'later', pr: PR, why: 'rate limit' } as const
const GOING = { kind: 'going', pr: PR } as const
const NIGHT_READ = { kind: 'night', run: NIGHT, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

const mutantOf = (file: string, pr: number): NightMutant => ({ file: `scripts/ci/${file}.ts`, line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr })
const A = mutantOf('a', PR)
const B = mutantOf('b', PR)
const A_LEFT: NightUnchecked = { ...A, reason: 'no test loads its file', nights: 1 }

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

function nightOf(found: Partial<NightReport>): NightOfRun {
  return { kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }
}

class NightsWorld {
  readonly ownersAsked: number[] = []
  readonly uncheckedWritten: string[] = []
  readNightsAsked = 0
  readonly watch: MutationSurvivorsWatch
  private readonly readNights = new Set<number>()

  constructor(readonly nights: Record<number, NightOfRun>, recorded: MutationRecord['state'] | null = null) {
    this.watch = new MutationSurvivorsWatch({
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
}

it('M4f39023553e62872f553c1da6debd31eaaa36be755a8466b0e666b223bee8258', () => {
  const { watch } = new NightsWorld({})
  // eslint-disable-next-line dot-notation
  expect(watch['turn']).toBe(0)
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ killed: [A] }) }, OPEN_MUTATION)
  expect(world.watch.watch()).toEqual([{ ...NIGHT_READ, killed: 1 }])
  expect(world.uncheckedWritten).toEqual([])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ killed: [A] }), [NEXT_NIGHT]: nightOf({ unchecked: [A_LEFT] }) }, OPEN_MUTATION)
  expect(world.watch.watch()).toEqual([{ ...NIGHT_READ, killed: 1 }, { ...NIGHT_READ, run: NEXT_NIGHT, unchecked: 1 }])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [A, B] }) })
  expect(world.watch.watch()).toEqual([{ ...NIGHT_READ, survived: 2 }])
  expect(world.ownersAsked).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [mutantOf('a', UNKNOWN_PR), mutantOf('b', UNKNOWN_PR)] }) })
  expect(world.watch.watch()).toEqual([{ ...NIGHT_READ, unowned: [UNKNOWN_PR] }])
  expect(world.ownersAsked).toEqual([UNKNOWN_PR])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const world = new NightsWorld({ [NIGHT]: nightOf({ survivors: [A] }), [NEXT_NIGHT]: LATER }, KILLED_MUTATION)
  expect(world.watch.watch()).toEqual([{ ...NIGHT_READ, survived: 1 }, { kind: 'night-later', run: NEXT_NIGHT, why: LATER.why }])
  world.nights[NEXT_NIGHT] = nightOf({ unchecked: [A_LEFT] })
  expect(world.watch.watch()).toEqual([{ ...NIGHT_READ, run: NEXT_NIGHT, unchecked: 1 }])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const world = new NightsWorld({})
  expect(world.watch.watch()).toEqual([])
  expect(world.readNightsAsked).toBe(0)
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
