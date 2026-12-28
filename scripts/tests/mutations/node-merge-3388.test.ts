/* eslint-disable test/prefer-lowercase-title -- card #3388 asks each title to be the id of its mutation */
import type { ExecutorParts, Lease, MergeOwnerAsk } from '../../nodes/merge/merge-executor.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { ownerMergeQuestion } from '../../core/ports/bus-questions.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { MutationSurvivorsWatch, survivorsLine, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const TEN_MINUTES_MS = 600_000
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3388
const PR = 70
const HEAD = 'a'.repeat(40)
const MAIN_TIP = 'origin/main'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NO_PATCH_FOR_THE_WEIGHTS = `GitHub gives no patch for ${WEIGHTS_PATH}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`

interface Told {
  said: string[]
  rebuiltAt: string[]
  alarms: { pr: number | null, reason: string, legacy: boolean }[]
  thrown: string | null
}

const QUIET: Told = { said: [], rebuiltAt: [], alarms: [], thrown: null }

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, failedRebuild = false, liveVerdict = true, pulls = [], outcomes = [] }, act) {
    const told = { said: [], rebuiltAt: [], alarms: [], thrown: null }
    const repository = { append: ({ pr, payload, legacy }) => told.alarms.push({ pr, reason: payload.reason, legacy }) }
    const gitHub = () => { throw new Error('GitHub was asked') }
    const rebuildCatalog = (ref) => {
      if (failedRebuild)
        throw new Error('the catalog is locked')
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
    startWithAFailedRebuild: tell({ emptyCatalog: true, failedRebuild: true }, start),
    turnWithSurvivors: tell({ outcomes: [${JSON.stringify(RECORDED)}] }, turn),
    turnWithASilentOutcomeFirst: tell({ outcomes: [${JSON.stringify(GOING)}, ${JSON.stringify(RECORDED)}] }, turn),
    turnWithAReadyPullRequest: tell({ pulls: [ready] }, turn),
  }))
`

function outputOf(args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...args], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, ...env } })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  return stdout
}

let told: Record<string, Told> = {}
let saidByTheProgram = ''

beforeAll(() => {
  told = JSON.parse(outputOf(['--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS])) as Record<string, Told>
  saidByTheProgram = outputOf([MERGE_ROOT], { [STAMP_ENV]: '1' })
}, SETUP_LIMIT_MS)

interface CountedWatch {
  watch: MutationSurvivorsWatch
  timesListed: () => number
}

function watchAt(clock: () => Date): CountedWatch {
  let listed = 0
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
        listed += 1
        return { kind: 'read', value: [] }
      },
      reportOf: () => ({ kind: 'later', why: 'no night here' }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: () => null,
    },
    clock,
  })
  return { watch, timesListed: () => listed }
}

function listsAfter(ms: number): number {
  let nowMs = 0
  const { watch, timesListed } = watchAt(() => new Date(nowMs))
  watch.watch()
  nowMs = ms
  watch.watch()
  return timesListed()
}

function turnCountedAfter(watches: number): number {
  const { watch } = watchAt(() => new Date(0))
  for (let asked = 0; asked < watches; asked += 1)
    watch.watch()
  // eslint-disable-next-line dot-notation
  return watch['turn']
}

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.startWithAFailedRebuild!.alarms).toEqual([{ pr: null, reason: 'catalog_rebuild_failed', legacy: false }])
})

it('M38c101f48d764fe7a50a39278db1664912b23ac629bcd9cf480ad6656460c344', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})

it('M4f39023553e62872f553c1da6debd31eaaa36be755a8466b0e666b223bee8258', () => {
  expect(turnCountedAfter(0)).toBe(0)
})

it('Mbca9974ad7280602ecbdb0181b22e526757e37e3b240e3a17a280bc97b58a80f', () => {
  expect(listsAfter(TEN_MINUTES_MS)).toBe(2)
})

it('Me239abe791b4797edba530b5b6e2656a9ffc471136e92f12b2dcb940faab8af0', () => {
  expect([listsAfter(TEN_MINUTES_MS - 1), listsAfter(TEN_MINUTES_MS)]).toEqual([1, 2])
})

it('Mffb78f705fd46efc27a52d990c5d164233cd39d01560139344dd79f8d54fde79', () => {
  expect(turnCountedAfter(2) - turnCountedAfter(1)).toBe(1)
})

it('M08835b797743f60867725c3bdd37a4cb3ed4fbdc6c164245b1aee28a9c3e9825', () => {
  expect(unreadAlarm({ ref: 'night:50', name: 'night run 50' }, 'it was refused', TS).legacy).toBe(false)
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
  expect(told.turnWithAReadyPullRequest).toEqual({ ...QUIET, alarms: [{ pr: PR, reason: 'ready_unmerged', legacy: false }] })
})

it('M16126f22c1122d47f0702a4412da48e9f3e468a9b1f73f3f2b1c7aaa501cbbba', () => {
  expect(told.turnWithASilentOutcomeFirst).toEqual({ ...QUIET, said: [survivorsLine(RECORDED)] })
})
