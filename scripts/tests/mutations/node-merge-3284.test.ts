/* eslint-disable test/prefer-lowercase-title -- card #3284 asks each title to be the id of its mutation */
import type { NightMutant, NightReport, SurvivingMutant } from '../../ci/mutants/survivors.js'
import type { MutationSurvivorsParts, SurvivorsOutcome } from '../../nodes/merge/mutation-survivors.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../../core/events/events.js'
import { MUTATION_SURVIVORS_ACTOR, MUTATIONS_UNREAD, MutationSurvivorsWatch, NIGHT_READ_COMMAND, nightReadDraft, unreadAlarm } from '../../nodes/merge/mutation-survivors.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const TS = '1970-01-01T00:00:00.000Z'
const MAIN_TIP = 'origin/main'
const REBUILD_FAILURE = 'the catalog is locked'
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/
const TEN_MINUTES_MS = 600_000
const HEAD = 'a'.repeat(40)
const NIGHT = 50
const PR = 70
const UNKNOWN_PR = 90
const MUTANT: SurvivingMutant = { file: 'scripts/ci/a.ts', line: 3, operator: 'code:===', source: 'if (a === b)', replacement: 'if (a !== b)' }
const OF_A_KNOWN_CARD: NightMutant = { ...MUTANT, pr: PR }
const OF_NO_CARD: NightMutant = { ...MUTANT, pr: UNKNOWN_PR }
const NONE_WRITTEN = { killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }

const FAILED_REBUILD_WITHOUT_A_BUS = `
  const { MergeNode } = await import(${JSON.stringify(pathToFileURL(MERGE_ROOT).href)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }
  const events = []
  const rebuildCatalog = () => { throw new Error(${JSON.stringify(REBUILD_FAILURE)}) }
  const node = new MergeNode({ db: noBus, gitHub: () => { throw new Error('GitHub was asked') }, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false, rebuildCatalog }, { append: event => events.push(event) })
  node.log = () => {}
  node.hasALiveVerdict = () => true
  node.catalog = { isEmpty: () => true }
  node.before()
  process.stdout.write(JSON.stringify(events))
`

function outputOf(args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...args], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, ...env } })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  return stdout
}

let eventsOfAFailedRebuild: Record<string, unknown>[] = []
let saidByTheProgram = ''

beforeAll(() => {
  eventsOfAFailedRebuild = JSON.parse(outputOf(['--input-type=module', '--eval', FAILED_REBUILD_WITHOUT_A_BUS])) as Record<string, unknown>[]
  saidByTheProgram = outputOf([MERGE_ROOT], { [STAMP_ENV]: '1' })
}, SETUP_LIMIT_MS)

function watchOver(change: Partial<MutationSurvivorsParts['nights']>, clock: () => Date = () => new Date(0)): MutationSurvivorsWatch {
  return new MutationSurvivorsWatch({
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
      finished: () => ({ kind: 'read', value: [NIGHT] }),
      reportOf: () => ({ kind: 'later', why: 'no night here' }),
      read: () => new Set(),
      markRead: () => {},
      ownerOf: pr => pr === PR ? { card: 7, release: null } : null,
      ...change,
    },
    clock,
  })
}

function outcomesOfTheNight(found: Partial<NightReport>): SurvivorsOutcome[] {
  return watchOver({ reportOf: () => ({ kind: 'read', head: HEAD, taken: [PR], survivors: [], killed: [], gone: [], unchecked: [], ...found }) }).watch()
}

function listsAfter(ms: number): number {
  let nowMs = 0
  let lists = 0
  const watch = watchOver({ finished: () => {
    lists += 1
    return { kind: 'read', value: [] }
  } }, () => new Date(nowMs))
  watch.watch()
  nowMs = ms
  watch.watch()
  return lists
}

it('M5c870c29c0db62aba989632f288ea3ed300915cfbf919d3fdb74dca95c16d343', () => {
  expect(eventsOfAFailedRebuild).toMatchObject([{ ts: TS, type: BOARD_ALARM, cardId: null, pr: null, head: null, payload: { reason: 'catalog_rebuild_failed', ref: MAIN_TIP, detail: REBUILD_FAILURE } }])
})

it('M96c25f2a91ca7db251611183491027ed00b7d90bb7554fdf36802761e6195ae6', () => {
  expect(eventsOfAFailedRebuild.map(({ legacy }) => legacy)).toEqual([false])
})

it('M38c101f48d764fe7a50a39278db1664912b23ac629bcd9cf480ad6656460c344', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})

it('Mbca9974ad7280602ecbdb0181b22e526757e37e3b240e3a17a280bc97b58a80f', () => {
  expect(listsAfter(TEN_MINUTES_MS)).toBe(2)
})

it('Me239abe791b4797edba530b5b6e2656a9ffc471136e92f12b2dcb940faab8af0', () => {
  expect([listsAfter(TEN_MINUTES_MS - 1), listsAfter(TEN_MINUTES_MS)]).toEqual([1, 2])
})

it('M08835b797743f60867725c3bdd37a4cb3ed4fbdc6c164245b1aee28a9c3e9825', () => {
  expect(unreadAlarm({ ref: 'night:50', name: 'night run 50' }, 'it was refused', TS)).toEqual({ ts: TS, type: BOARD_ALARM, actor: MUTATION_SURVIVORS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${MUTATIONS_UNREAD}:night:50`, payload: { reason: MUTATIONS_UNREAD, ref: 'night:50', detail: 'night run 50: it was refused' }, legacy: false })
})

it('M4fc0fb4bbe851065babadc3210141a4d1dd75bf1ee6021630a55db92177a772f', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS)).toMatchObject({ type: COMMAND_EXECUTED, head: HEAD, legacy: false })
})

it('M605ad6fcf1664f8ac4cccacf8dda70e355d47241fdf2eb8dfe1b83785285ac1e', () => {
  expect(nightReadDraft(NIGHT, HEAD, TS).payload).toEqual({ command: NIGHT_READ_COMMAND, run: NIGHT, ok: true })
})

it('M8582cc3744211951e679c304e3eb8cb5232b1166ad75a4f4e45b8e5aac1c9a30', () => {
  expect(outcomesOfTheNight({ killed: [OF_A_KNOWN_CARD, OF_A_KNOWN_CARD] })).toEqual([{ ...NONE_WRITTEN, kind: 'night', run: NIGHT, killed: 1 }])
})

it('M005959cdf1d96c319d33dd0e0a5bed14203b58c48ee12fec6154d33b3e7a0d59', () => {
  expect(outcomesOfTheNight({ gone: [OF_NO_CARD, OF_A_KNOWN_CARD, OF_A_KNOWN_CARD] })).toEqual([{ ...NONE_WRITTEN, kind: 'night', run: NIGHT, gone: 1, unowned: [UNKNOWN_PR] }])
})

it('M046c9788b7e2f0a33f3688f5d6e5a9643d49da0961be027a1dd80967e325f29b', () => {
  expect(outcomesOfTheNight({ killed: [OF_NO_CARD, OF_A_KNOWN_CARD] })).toEqual([{ ...NONE_WRITTEN, kind: 'night', run: NIGHT, killed: 1, unowned: [UNKNOWN_PR] }])
})

it('M07a4d8adb0a775b930cc7027504bb71e04a3fbd4b6fe76899239a6726f028fae', () => {
  expect(outcomesOfTheNight({ gone: [OF_A_KNOWN_CARD, OF_A_KNOWN_CARD] })).toEqual([{ ...NONE_WRITTEN, kind: 'night', run: NIGHT, gone: 1 }])
})

it('Mf37859a326911c5b3b9025383bd5bc48a183bca756454ed0cb6b86d4c0ca62f7', () => {
  expect(outcomesOfTheNight({ survivors: [OF_A_KNOWN_CARD], killed: [OF_A_KNOWN_CARD] })).toEqual([{ ...NONE_WRITTEN, kind: 'night', run: NIGHT, survived: 1 }])
})
