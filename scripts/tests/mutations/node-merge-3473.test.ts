/* eslint-disable test/prefer-lowercase-title -- card #3473 asks each title to be the id of its mutation */
import type { NightMutant, NightReport } from '../../ci/mutants/survivors.js'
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
import { MutationSurvivorsWatch, survivorsLine } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3473
const PR = 70
const PR_WITH_NO_CARD = 90
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const MAIN_TIP = 'origin/main'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NO_PATCH_FOR_THE_WEIGHTS = `GitHub gives no patch for ${WEIGHTS_PATH}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`

interface Told {
  said: string[]
  rebuiltAt: string[]
  events: { pr: number | null, payload: Record<string, unknown> }[]
  thrown: string | null
}

const QUIET: Told = { said: [], rebuiltAt: [], events: [], thrown: null }

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, liveVerdict = true, pulls = [], outcomes = [] }, act) {
    const told = { said: [], rebuiltAt: [], events: [], thrown: null }
    const gitHub = () => { throw new Error('GitHub was asked') }
    const rebuildCatalog = (ref) => {
      told.rebuiltAt.push(ref)
      return { kind: 'rebuilt' }
    }
    const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, survivors: { watch: () => outcomes }, rebuildCatalog }, { append: event => told.events.push(event) })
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

const inPull = (pr: number): NightMutant => ({ file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)', pr })

interface NightRead {
  outcomes: SurvivorsOutcome[]
  writes: string[]
}

function readNight(found: Partial<NightReport>): NightRead {
  const writes: string[] = []
  const write = (kind: string) => (): boolean => {
    writes.push(kind)
    return true
  }
  const watch = new MutationSurvivorsWatch({
    on: () => true,
    merged: () => [],
    runOn: () => ({ kind: 'no-job' }),
    artifactOf: () => ({ kind: 'later', why: 'no head here' }),
    mutations: { survived: write('survived'), unchecked: write('unchecked'), killed: write('killed'), gone: write('gone'), record: () => null },
    together: work => work(),
    releaseOf: () => null,
    modules: () => ({}),
    alarms: { told: () => new Set(), tell: () => {} },
    nights: {
      finished: () => ({ kind: 'read', value: [NIGHT] }),
      reportOf: () => ({ kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: pr => pr === PR ? { card: CARD, release: null } : null,
    },
    clock: () => new Date(0),
  })
  return { outcomes: watch.watch(), writes }
}

const nightWith = (written: object): SurvivorsOutcome => ({ kind: 'night', run: NIGHT, killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [], ...written })

it('M51bd553e689bafd6492a25113ee11ed24cde90df33cf40a0a581f4961035eeb9', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(readNight({ survivors: [inPull(PR)], killed: [inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1 })], writes: ['survived'] })
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(readNight({ survivors: [inPull(PR)], gone: [inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1 })], writes: ['survived'] })
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(readNight({ survivors: [inPull(PR_WITH_NO_CARD), inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1, unowned: [PR_WITH_NO_CARD] })], writes: ['survived'] })
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(readNight({ survivors: [inPull(PR), inPull(PR)] })).toEqual({ outcomes: [nightWith({ survived: 1 })], writes: ['survived'] })
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(readNight({ killed: [inPull(PR)], gone: [inPull(PR)] })).toEqual({ outcomes: [nightWith({ killed: 1 })], writes: ['unchecked', 'killed'] })
})

it('Mf96a540a72afec0950d2abfa71ac29424fcfc337b3ed3a39f80a706176c794c5', () => {
  expect(readNight({ survivors: [inPull(PR_WITH_NO_CARD)] })).toEqual({ outcomes: [nightWith({ unowned: [PR_WITH_NO_CARD] })], writes: [] })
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
  expect(told.turnWithAReadyPullRequest).toMatchObject({ rebuiltAt: [], thrown: null, events: [{ pr: PR, payload: { reason: 'ready_unmerged' } }] })
})

it('M16126f22c1122d47f0702a4412da48e9f3e468a9b1f73f3f2b1c7aaa501cbbba', () => {
  expect(told.turnWithASilentOutcomeFirst).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})
