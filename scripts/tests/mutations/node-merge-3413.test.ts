/* eslint-disable test/prefer-lowercase-title -- card #3413 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { MutationRecord, MutationState } from '../../core/quality/mutation-record.js'
import type { OwnerOfPull, SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { KILLED_MUTATION, MUTATION_CONTRACT, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { CATALOG_REBUILD_FAILED } from '../../nodes/merge/merge-worker.js'
import { MutationSurvivorsWatch, NIGHTS_LISTED_EVERY_MS, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3413
const PR = 70
const PR_WITH_NO_CARD = 90
const HEAD = 'a'.repeat(40)
const COMMIT = 'c'.repeat(40)
const NIGHT = 50
const NEXT_NIGHT = 51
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
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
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

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

const MUTANT: NightMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr: PR }
const ANOTHER_MUTANT: NightMutant = { ...MUTANT, line: 4, source: 'if (c === d)', replacement: 'if (c !== d)' }
const LEFT_UNCHECKED = { ...MUTANT, reason: 'the night ran out of time', nights: 1 }

function recordIn(state: MutationState): MutationRecord {
  const { file, line, operator, source, replacement, pr } = MUTANT
  return { contract: MUTATION_CONTRACT, file, line, operator, source, replacement, pr, card: CARD, release: null, module: null, state, reason: null }
}

interface NightBus {
  nights: Record<number, Partial<NightReport>>
  state: MutationState | null
}

class WatchedNights {
  readonly bus: NightBus
  readonly written: string[] = []
  readonly ownersAsked: number[] = []
  readAsked = 0
  now = 0
  private readonly read = new Set<number>()
  private readonly watched: MutationSurvivorsWatch

  constructor(bus: NightBus) {
    this.bus = bus
    const write = (kind: string) => (): boolean => this.written.push(kind) > 0
    this.watched = new MutationSurvivorsWatch({
      on: () => true,
      merged: () => [],
      runOn: () => ({ kind: 'no-job' }),
      artifactOf: () => ({ kind: 'later', why: 'no head here' }),
      mutations: { survived: write('survived'), unchecked: write('unchecked'), killed: write('killed'), gone: write('gone'), record: () => this.bus.state === null ? null : recordIn(this.bus.state) },
      together: work => work(),
      releaseOf: () => null,
      modules: () => ({}),
      alarms: { told: () => new Set(), tell: () => {} },
      nights: {
        finished: () => ({ kind: 'read', value: Object.keys(this.bus.nights).map(Number) }),
        reportOf: run => ({ kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...this.bus.nights[run] }),
        read: () => {
          this.readAsked += 1
          return this.read
        },
        markRead: run => void this.read.add(run),
        ownerOf: pr => this.ownerOf(pr),
      },
      clock: () => new Date(this.now),
    })
  }

  watch(): SurvivorsOutcome[] {
    return this.watched.watch()
  }

  private ownerOf(pr: number): OwnerOfPull | null {
    this.ownersAsked.push(pr)
    return pr === PR ? { card: CARD, release: null } : null
  }
}

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const nights = new WatchedNights({ nights: { [NIGHT]: { killed: [MUTANT] } }, state: OPEN_MUTATION })
  nights.watch()
  expect(nights.written).toEqual(['killed'])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const nights = new WatchedNights({ nights: { [NIGHT]: { killed: [MUTANT] }, [NEXT_NIGHT]: { unchecked: [LEFT_UNCHECKED] } }, state: OPEN_MUTATION })
  nights.watch()
  expect(nights.written).toEqual(['killed', 'unchecked'])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const nights = new WatchedNights({ nights: { [NIGHT]: { survivors: [MUTANT, ANOTHER_MUTANT] } }, state: null })
  nights.watch()
  expect(nights.ownersAsked).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const unowned = [MUTANT, ANOTHER_MUTANT].map(mutant => ({ ...mutant, pr: PR_WITH_NO_CARD }))
  const nights = new WatchedNights({ nights: { [NIGHT]: { survivors: unowned } }, state: null })
  nights.watch()
  expect(nights.ownersAsked).toEqual([PR_WITH_NO_CARD])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const nights = new WatchedNights({ nights: { [NIGHT]: { survivors: [MUTANT] } }, state: null })
  nights.watch()
  nights.bus.state = KILLED_MUTATION
  nights.bus.nights[NEXT_NIGHT] = { unchecked: [LEFT_UNCHECKED] }
  nights.now += NIGHTS_LISTED_EVERY_MS
  nights.watch()
  expect(nights.written).toEqual(['survived', 'unchecked'])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const nights = new WatchedNights({ nights: {}, state: null })
  expect(nights.watch()).toEqual([])
  expect(nights.readAsked).toBe(0)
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
  expect(told.refusedRebuild!.events.map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: BOARD_ALARM, payload: { reason: CATALOG_REBUILD_FAILED, ref: COMMIT, detail: REBUILD_FAULT } }])
})

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.refusedRebuild!.events).toMatchObject([{ ts: TS, dedupeKey: `${BOARD_ALARM}:${CATALOG_REBUILD_FAILED}:${COMMIT}:${TS}`, legacy: false }])
})
