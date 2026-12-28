/* eslint-disable test/prefer-lowercase-title -- card #3349 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { ExecutorParts, Lease, MergeOwnerAsk } from '../../nodes/merge/merge-executor.js'
import type { SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { ownerMergeQuestion } from '../../core/ports/bus-questions.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { MutationSurvivorsWatch, NIGHTS_LISTED_EVERY_MS, survivorsLine } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TS = '1970-01-01T00:00:00.000Z'
const NIGHT = 50
const NEXT_NIGHT = 51
const CARD = 3349
const PR = 70
const PR_OF_NO_CARD = 90
const HEAD = 'a'.repeat(40)
const MAIN_TIP = 'origin/main'
const NO_TIME = 'the time of the run ended before it was judged'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NO_PATCH_FOR_THE_WEIGHTS = `GitHub gives no patch for ${WEIGHTS_PATH}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`
const MUTANT: NightMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr: PR }
const OTHER_MUTANT: NightMutant = { ...MUTANT, file: 'scripts/ci/b.ts' }
const LEFT_UNCHECKED = { ...MUTANT, reason: NO_TIME, nights: 1 }
const OPEN_RECORD = { state: 'open', reason: null, card: CARD, pr: PR, release: null } as MutationRecord
const NONE_WRITTEN = { kind: 'night', run: NIGHT, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: { pr: number | null, reason: string }[]
  thrown: string | null
}

const QUIET: Told = { said: [], rebuiltAt: [], alarms: [], thrown: null }

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, liveVerdict = true, pulls = [], outcomes = [] }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [], thrown: null }
    const repository = { append: ({ pr, payload }) => told.alarms.push({ pr, reason: payload.reason }) }
    const gitHub = () => { throw new Error('GitHub was asked') }
    const rebuildCatalog = (ref) => {
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch: () => outcomes }, rebuildCatalog }, repository)
    node.log = line => told.said.push(String(line))
    node.hasALiveVerdict = () => liveVerdict
    node.catalog = { isEmpty: () => emptyCatalog }
    node.merges = {
      recordedOrder: () => ({ groups: [], needUpdate: new Set() }),
      reviewedUnderTheCardDecision: () => () => true,
      decidedPastRoundLimit: () => () => false,
      mergedCards: () => [],
      pullRequests: () => pulls,
      rowsWithAPass: () => [],
      rowsWithoutAPass: () => [],
      openMerges: () => [],
      tasksOfQueue: () => [],
      events: () => [],
    }
    try {
      act(node)
    }
    catch (error) {
      told.thrown = error.message
    }
    return told
  }

  const start = node => node.before()
  const turn = node => node.derivedCandidates(${JSON.stringify(TS)})
  const ready = { pr: ${PR}, card_id: ${CARD}, base: 'main', head: ${JSON.stringify(HEAD)}, state: 'open', mergeable: 'clean', ci: 'green', verdict_on_head: 'pass', draft: 0, body_sha: null }

  process.stdout.write(JSON.stringify({
    startWithNoVerdict: tell({ liveVerdict: false }, start),
    startOnAnEmptyCatalog: tell({ emptyCatalog: true }, start),
    startOnAFilledCatalog: tell({}, start),
    turnWithSurvivors: tell({ outcomes: [${JSON.stringify(RECORDED)}] }, turn),
    turnWithASilentOutcomeFirst: tell({ outcomes: [${JSON.stringify(GOING)}, ${JSON.stringify(RECORDED)}] }, turn),
    turnWithAReadyPullRequest: tell({ pulls: [ready] }, turn),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

interface World {
  nights: Record<number, Partial<NightReport>>
  written: string[]
  ownersAsked: number[]
  timesReadNightsAsked: () => number
  turn: () => SurvivorsOutcome[]
  untilTheNextList: () => void
}

function worldOf(nights: World['nights'], record: MutationRecord | null = null): World {
  let nowMs = 0
  let readNightsAsked = 0
  const read = new Set<number>()
  const written: string[] = []
  const ownersAsked: number[] = []
  const writes = (event: string) => (): boolean => {
    written.push(event)
    return true
  }
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: { survived: writes('survived'), unchecked: writes('unchecked'), killed: writes('killed'), gone: writes('gone'), record: () => record },
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: Object.keys(nights).map(Number) }),
      reportOf: run => ({ kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...nights[run] }),
      read: () => {
        readNightsAsked += 1
        return read
      },
      markRead: run => void read.add(run),
      ownerOf: (pr) => {
        ownersAsked.push(pr)
        return pr === PR ? { card: CARD, release: null } : null
      },
    },
    clock: () => new Date(nowMs),
  })
  return {
    nights,
    written,
    ownersAsked,
    timesReadNightsAsked: () => readNightsAsked,
    turn: () => watch.watch(),
    untilTheNextList: () => {
      nowMs += NIGHTS_LISTED_EVERY_MS
    },
  }
}

it('Mf96a540a72afec0950d2abfa71ac29424fcfc337b3ed3a39f80a706176c794c5', () => {
  const world = worldOf({ [NIGHT]: { survivors: [{ ...MUTANT, pr: PR_OF_NO_CARD }] } })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, unowned: [PR_OF_NO_CARD] }])
  expect(world.written).toEqual([])
})

it('Mfa03aa8f7fbe9dbef1405dc6d494d2c084f12781c7c3af3a72046f1fc97d98d1', () => {
  const world = worldOf({ [NIGHT]: { killed: [MUTANT] } }, OPEN_RECORD)
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, killed: 1 }])
  expect(world.written).toEqual(['killed'])
})

it('M22010b17aceab61167c1acc26e5c8d45cda65e7be60adcfe9fc2b58f54ea7890', () => {
  const world = worldOf({ [NIGHT]: { killed: [MUTANT] }, [NEXT_NIGHT]: { unchecked: [LEFT_UNCHECKED] } }, OPEN_RECORD)
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, killed: 1 }, { ...NONE_WRITTEN, run: NEXT_NIGHT, unchecked: 1 }])
})

it('Me5307ba1d1c20d28bd000e10903dedd4274a9cec79bce5fc7552e20c89efa2e5', () => {
  const world = worldOf({ [NIGHT]: { survivors: [MUTANT, OTHER_MUTANT] } })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, survived: 2 }])
  expect(world.ownersAsked).toEqual([PR])
})

it('Ma05605f7921c058e8ac3b1eba4d3c3af8c0fbe02a306bfa4afe783b874b4c1a9', () => {
  const world = worldOf({ [NIGHT]: { survivors: [{ ...MUTANT, pr: PR_OF_NO_CARD }, { ...OTHER_MUTANT, pr: PR_OF_NO_CARD }] } })
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, unowned: [PR_OF_NO_CARD] }])
  expect(world.ownersAsked).toEqual([PR_OF_NO_CARD])
})

it('M8a2b4fa627caef82efc89583efa7eb9fabb5b21b1f4bb6fcf6fb805cd83e8ea2', () => {
  const world = worldOf({ [NIGHT]: { killed: [MUTANT] } }, OPEN_RECORD)
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, killed: 1 }])
  world.nights[NEXT_NIGHT] = { unchecked: [LEFT_UNCHECKED] }
  world.untilTheNextList()
  expect(world.turn()).toEqual([{ ...NONE_WRITTEN, run: NEXT_NIGHT }])
})

it('M5059d1db6ff60b5ba6f2e4ffde37c2e7968b8d9d9d4bfc8b9e848c78cf39ba3a', () => {
  const world = worldOf({})
  expect(world.turn()).toEqual([])
  expect(world.timesReadNightsAsked()).toBe(0)
})

it('M5b94852edadf8b4a97b6b501fe1ec746831508a2591cc9ff220769454c561b37', () => {
  const asked: MergeOwnerAsk[] = []
  const executor = new MergeExecutor({
    bus: { queueActor: 'queue' },
    clock: () => new Date(0),
    closedWaits: () => [],
    windowDecision: () => null,
    tasks: { openOwnerWait: (_closed: readonly string[], _ts: string, _actor: string, ask: MergeOwnerAsk) => void asked.push(ask) },
  } as unknown as ExecutorParts)
  const lease = { cardId: CARD, pr: PR, head: HEAD } as Lease
  // eslint-disable-next-line dot-notation
  executor['askTheOwnerToMerge'](lease, { kind: 'authority', rule: 'unsandboxed_command', detail: NO_PATCH_FOR_THE_WEIGHTS })
  expect(asked).toEqual([{ need: 'merge', question: ownerMergeQuestion(CARD, PR, NO_PATCH_FOR_THE_WEIGHTS), card: CARD, pr: PR, lift: { on: ['pr-merged'] } }])
})

it('Mb9c18cf4c77daa141329aa7d7c4cfaca793fdbf9ca00e7946d3835bf49c4f3eb', () => {
  expect(told.turnWithSurvivors!.said).toEqual([survivorsLine(RECORDED)])
})

it('M7232c0b2adf205882ad619c8bdbbfa58ae24af2eb71063c7cf157fcdeff63cc0', () => {
  expect(told.startOnAFilledCatalog).toMatchObject({ rebuiltAt: [], thrown: null })
})

it('M9532dfe7bc67b111c896b5d43f426ec324755c48631065534dd37464c77426e1', () => {
  expect(told.startOnAnEmptyCatalog).toMatchObject({ rebuiltAt: [MAIN_TIP], thrown: null })
})

it('M323763790a4043da14509156cd2b8cc80651bce25b46c25bfa88d98e04403eda', () => {
  expect(told.startWithNoVerdict).toEqual({ ...QUIET, thrown: expect.stringContaining('the merge worker switches on after the review worker\'s first live verdict') as string })
})

it('M7f802947b916a224f480079e8b341fc2d40e491766cc16cc3f1fffa642dea5be', () => {
  expect(told.turnWithSurvivors).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})

it('Mc9609c566b8f91e720ecbe8d990f9f9b0d293bd5fde6eb66c1a0d7853d1180f5', () => {
  expect(told.turnWithAReadyPullRequest).toEqual({ ...QUIET, alarms: [{ pr: PR, reason: 'ready_unmerged' }] })
})

it('M16126f22c1122d47f0702a4412da48e9f3e468a9b1f73f3f2b1c7aaa501cbbba', () => {
  expect(told.turnWithASilentOutcomeFirst).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})
