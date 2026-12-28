/* eslint-disable test/prefer-lowercase-title -- card #3458 asks each title to be the id of its mutation */
import type { ExecutorParts, Lease, MergeOwnerAsk } from '../../nodes/merge/merge-executor.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../../core/events/events.js'
import { ownerMergeQuestion } from '../../core/ports/bus-questions.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { MUTATION_SURVIVORS_ACTOR, MUTATIONS_UNREAD, MutationSurvivorsWatch, NIGHT_READ_COMMAND, nightReadDraft, survivorsLine, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TEN_MINUTES_MS = 600_000
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3458
const PR = 70
const NIGHT = 50
const HEAD = 'a'.repeat(40)
const MAIN_TIP = 'origin/main'
const REBUILD_ERROR = 'depcruise printed no result'
const RECORDED = { kind: 'recorded', pr: PR, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 } as const
const GOING = { kind: 'going', pr: PR } as const
const NO_PATCH_FOR_THE_WEIGHTS = `GitHub gives no patch for ${WEIGHTS_PATH}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`

interface Told {
  said: string[]
  rebuiltAt: string[]
  events: Record<string, unknown>[]
  thrown: string | null
}

const QUIET: Told = { said: [], rebuiltAt: [], events: [], thrown: null }

const SCENARIOS_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }

  function tell({ emptyCatalog = false, liveVerdict = true, rebuildError = null, pulls = [], outcomes = [] }, act) {
    const told = { said: [], rebuiltAt: [], events: [], thrown: null }
    const gitHub = () => { throw new Error('GitHub was asked') }
    const rebuildCatalog = (ref) => {
      if (rebuildError !== null)
        throw new Error(rebuildError)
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
    startWithAFailedRebuild: tell({ emptyCatalog: true, rebuildError: ${JSON.stringify(REBUILD_ERROR)} }, start),
    turnWithSurvivors: tell({ outcomes: [${JSON.stringify(RECORDED)}] }, turn),
    turnWithASilentOutcomeFirst: tell({ outcomes: [${JSON.stringify(GOING)}, ${JSON.stringify(RECORDED)}] }, turn),
    turnWithAReadyPullRequest: tell({ pulls: [ready] }, turn),
  }))
`

let told: Record<string, Told> = {}

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', SCENARIOS_WITHOUT_A_BUS], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge node did not run its scenarios: ${stderr}`)
  told = JSON.parse(stdout) as Record<string, Told>
}, SETUP_LIMIT_MS)

function watchWithAClock(): { watch: MutationSurvivorsWatch, listedAfter: (ms: number) => number } {
  let nowMs = 0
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
    clock: () => new Date(nowMs),
  })
  return {
    watch,
    listedAfter: (ms) => {
      nowMs += ms
      watch.watch()
      return listed
    },
  }
}

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(told.startWithAFailedRebuild!.events).toEqual([{
    ts: TS,
    type: BOARD_ALARM,
    actor: 'worker:merge:mutations',
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${BOARD_ALARM}:catalog_rebuild_failed:${MAIN_TIP}:${TS}`,
    payload: { reason: 'catalog_rebuild_failed', ref: MAIN_TIP, detail: REBUILD_ERROR },
    legacy: false,
  }])
})

it('Mbca9974ad7280602ecbdb0181b22e526757e37e3b240e3a17a280bc97b58a80f', () => {
  const { listedAfter } = watchWithAClock()
  expect([listedAfter(0), listedAfter(TEN_MINUTES_MS)]).toEqual([1, 2])
})

it('Me239abe791b4797edba530b5b6e2656a9ffc471136e92f12b2dcb940faab8af0', () => {
  const { listedAfter } = watchWithAClock()
  expect([listedAfter(0), listedAfter(TEN_MINUTES_MS - 1), listedAfter(1)]).toEqual([1, 1, 2])
})

it('Mffb78f705fd46efc27a52d990c5d164233cd39d01560139344dd79f8d54fde79', () => {
  const { watch } = watchWithAClock()
  watch.watch()
  // eslint-disable-next-line dot-notation
  expect(watch['turn']).toBe(1)
})

it('M08835b797743f60867725c3bdd37a4cb3ed4fbdc6c164245b1aee28a9c3e9825', () => {
  expect(unreadAlarm({ ref: `${PR}:${HEAD}`, name: `pull request #${PR}` }, 'it was refused', TS)).toEqual({
    ts: TS,
    type: BOARD_ALARM,
    actor: MUTATION_SURVIVORS_ACTOR,
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${BOARD_ALARM}:${MUTATIONS_UNREAD}:${PR}:${HEAD}`,
    payload: { reason: MUTATIONS_UNREAD, ref: `${PR}:${HEAD}`, detail: `pull request #${PR}: it was refused` },
    legacy: false,
  })
})

it('M4fc0fb4bbe851065babadc3210141a4d1dd75bf1ee6021630a55db92177a772f', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS)).toMatchObject({ type: COMMAND_EXECUTED, head: HEAD, legacy: false })
})

it('M605ad6fcf1664f8ac4cccacf8dda70e355d47241fdf2eb8dfe1b83785285ac1e', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).payload).toEqual({ command: NIGHT_READ_COMMAND, run: NIGHT, ok: true })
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
