/* eslint-disable test/prefer-lowercase-title -- card #3530 asks each title to be the id of its mutation */
import type { PackOutcomes } from '../../ci/mutants/survivors.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { ExecutorParts, Lease, MergeOwnerAsk } from '../../nodes/merge/merge-executor.js'
import type { PackVerdictReads } from '../../nodes/merge/pack-verdicts.js'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeAll, expect, it } from 'vitest'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../../core/events/events.js'
import { FACTORY_CONCEPT_FOLDER } from '../../core/layout/generated-files.js'
import { RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW } from '../../core/ports/bus-contract.js'
import { HEAD_OUTSIDE_TOUCHES, MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { unreadAlarm, unreadRefOf } from '../../nodes/merge/mutation-survivors.js'
import { PACK_JUDGED_COMMAND, PACK_LEFT_OPEN, packIsJudged, PackVerdicts } from '../../nodes/merge/pack-verdicts.js'
import { REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 90_000
const TS = '1970-01-01T00:00:00.000Z'
const CARD = 3530
const OTHER_CARD = 3531
const PR = 71
const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const RUN = 50
const DECISION = 9
const MUTATION = 'f'.repeat(64)
const REQUIRED_CHECK = 'quality'
const WHY = 'the run was cancelled'
const TOUCHED = 'docs/cli.md'
const TWIN_OF_ANOTHER_SOURCE = `${FACTORY_CONCEPT_FOLDER}/modules.json`
const STRAY_SOURCE = 'src/stray.ts'
const LEASE = { cardId: CARD, pr: PR, head: HEAD } as Lease
const MERGED = { pr: PR, card: CARD, head: HEAD }
const NO_PATCH_FOR_THE_WEIGHTS = `GitHub gives no patch for ${WEIGHTS_PATH}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`

const WINDOW_DECISION_OF_THE_ROOT = `
  const { MergeNode } = await import(${JSON.stringify(MERGE_ROOT)})
  const noBus = { prepare: () => { throw new Error('the bus was asked') } }
  const gitHub = () => { throw new Error('GitHub was asked') }
  const node = new MergeNode({ db: noBus, gitHub, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, run: null, overlaps: () => false }, { append: () => {} })
  const asked = []
  Object.assign(node.executor.parts, { closedWaits: () => [], tasks: { openOwnerWait: (_closed, _ts, _actor, ask) => asked.push(ask) } })
  node.executor.askTheOwnerToMerge(${JSON.stringify(LEASE)}, { kind: 'authority', rule: 'unsandboxed_command', detail: ${JSON.stringify(NO_PATCH_FOR_THE_WEIGHTS)} })
  process.stdout.write(JSON.stringify(asked))
`

let askedByTheRoot: MergeOwnerAsk[] = []

beforeAll(() => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', WINDOW_DECISION_OF_THE_ROOT], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  if (status !== 0)
    throw new Error(`the merge root did not ask its question: ${stderr}`)
  askedByTheRoot = JSON.parse(stdout) as MergeOwnerAsk[]
}, SETUP_LIMIT_MS)

interface PullState {
  review?: 'success' | 'failure'
  mergeable?: string
  decided?: number
}

function executorOver(answers: Readonly<Record<string, unknown>>, parts: object): MergeExecutor {
  const gitHub = (endpoint: string): { status: number, headers: Record<string, string>, body: unknown } => {
    const found = Object.entries(answers).find(([part]) => endpoint.includes(part))
    return found === undefined ? { status: 404, headers: {}, body: { message: endpoint } } : { status: 200, headers: {}, body: found[1] }
  }
  return new MergeExecutor({ bus: { messageOf: String }, clock: () => new Date(0), gitHub, requiredCheck: () => REQUIRED_CHECK, ...parts } as unknown as ExecutorParts)
}

function contentOf(text: string): { content: string } {
  return { content: Buffer.from(text).toString('base64') }
}

function checkedInTheFastLane({ review, mergeable = 'clean', decided }: PullState): unknown {
  const executor = executorOver({
    '/files?': [],
    '/check-runs': { check_runs: [{ name: REQUIRED_CHECK, status: 'completed', conclusion: 'success' }] },
    '/status': { statuses: review === undefined ? [] : [{ context: REVIEW_STATUS_CONTEXT, state: review }] },
    '/contents/': contentOf(''),
    [`/pulls/${PR}`]: { state: 'open', base: { ref: 'main', sha: BASE }, head: { sha: HEAD, ref: 'feat/x' }, mergeable_state: mergeable },
  }, {
    merges: { inTheFastLane: () => true, mergeDecided: () => decided ?? null },
    decisionsInForce: () => [],
    shards: { activeForTheRun: () => false, unspent: () => null, active: () => [] },
  })
  // eslint-disable-next-line dot-notation
  return executor['fresh'](LEASE)
}

function deniedOutsideTouches(files: readonly string[]): unknown {
  const executor = executorOver({ '/contents/': contentOf('{}\n') }, {
    cards: { contractOf: () => ({ touches: [TOUCHED], creates: [], admissionEventId: 1 }), widenedOnTheAdmission: () => [] },
  })
  // eslint-disable-next-line dot-notation
  return executor['outsideTouches'](LEASE, files.map(filename => ({ filename })))
}

type RecordedPull = ReturnType<PackVerdictReads['pullRequests']>[number]

function judgedByTheUnreadHeadOf(pull: Partial<RecordedPull>): boolean {
  const recorded = { pr: PR, card_id: CARD, head: HEAD, state: 'merged', ...pull }
  const alarm = unreadAlarm({ ref: unreadRefOf({ pr: recorded.pr, card: CARD, head: String(recorded.head) }), name: 'its run' }, WHY, TS)
  return packIsJudged({
    events: ({ types, keys }) => types.includes(alarm.type) && keys.includes(alarm.dedupeKey) ? [{ type: alarm.type, data: alarm.payload as Record<string, unknown> }] : [],
    pullRequests: () => [recorded],
  }, CARD)
}

class PackBench {
  lastRun = RUN - 1
  transactions = 0
  readonly killed: string[] = []
  readonly told: BusEventDraft[] = []
  private readonly verdicts: PackVerdicts

  constructor(packed: readonly string[] | null) {
    this.verdicts = new PackVerdicts({
      packs: () => packed === null ? [] : [{ card: CARD, mutations: packed }],
      reads: { events: ({ keys }) => this.told.filter(({ dedupeKey }) => keys.includes(dedupeKey)).map(({ type, payload }) => ({ type, data: payload as Record<string, unknown> })) },
      append: event => this.told.push(event),
      mutations: {
        gone: () => true,
        killed: (_ts: string, _actor: string, _head: string, id: string) => {
          this.killed.push(id)
          return true
        },
        lastRun: () => this.lastRun,
        record: () => ({ state: 'open' }) as MutationRecord,
      },
      together: (work) => {
        this.transactions += 1
        work()
      },
      clock: () => new Date(0),
    })
  }

  judge(outcomes: Partial<PackOutcomes>): this {
    this.verdicts.judged(MERGED, RUN, { killed: [], survived: [], gone: [], unchecked: [], ...outcomes })
    return this
  }

  leaveWithoutARun(): this {
    this.verdicts.withoutARun(MERGED, WHY)
    return this
  }

  reopen(): this {
    this.lastRun = RUN + 1
    return this
  }
}

const KILLED = { killed: [MUTATION] }

it('M23bfd665d97f24175a45916062cd4f470073b98bc86a89c29066a5ef16ea98c0', () => {
  expect(deniedOutsideTouches([TOUCHED, TWIN_OF_ANOTHER_SOURCE])).toBeNull()
  expect(deniedOutsideTouches([TWIN_OF_ANOTHER_SOURCE, STRAY_SOURCE])).toMatchObject({ reason: HEAD_OUTSIDE_TOUCHES, paths: [STRAY_SOURCE] })
})

it('Maf24175c7f61e807795a9f867cce3b2542643225b80e159cb4d5eeb0502314e0', () => {
  expect(checkedInTheFastLane({ review: 'failure' })).toMatchObject({ kind: 'denied', denial: { reason: 'no_pass_on_head', parkedUntil: 'new_head' } })
  expect(checkedInTheFastLane({ review: 'failure', decided: DECISION })).toMatchObject({ kind: 'ready', fastLane: false, decidedPastRoundLimit: DECISION })
})

it('M4a25cbd39e14b5806f5c791f013ddae79691772f9c9c0a33591ff47a9d7ec605', () => {
  expect(checkedInTheFastLane({ decided: DECISION })).toMatchObject({ kind: 'ready', fastLane: true, decidedPastRoundLimit: null })
})

it('Mbb5cc6393cd65367957e06d468f95763c407528e0b247e36c6b991397376f1c6', () => {
  expect(checkedInTheFastLane({ mergeable: 'blocked' })).toMatchObject({ kind: 'ready', fastLane: true })
})

it('Mca49836c10cd86e4414bcd6b511bca12d64e387dd7777420af4cbbe4a0b89f4e', () => {
  expect(askedByTheRoot).toMatchObject([{ need: 'merge', card: CARD, pr: PR, decision: RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW, lift: { on: ['new-head', 'pr-merged'] } }])
})

it('M4fdf05d73bc1637e4e1b43c340ff58467874b365c210fedcbf613da230199912', () => {
  expect(judgedByTheUnreadHeadOf({})).toBe(true)
  expect(judgedByTheUnreadHeadOf({ card_id: OTHER_CARD })).toBe(false)
})

it('M517c73b55f64ce3b6618f06f91a73421536798281d297eed6a526ee6d4614695', () => {
  expect(judgedByTheUnreadHeadOf({})).toBe(true)
  expect(judgedByTheUnreadHeadOf({ card_id: OTHER_CARD, state: 'open' })).toBe(false)
})

it('M6c0da5b9b9955c55dff4650026f28ef76635f3a92e2017424e38eda7ab3de7b1', () => {
  expect(judgedByTheUnreadHeadOf({})).toBe(true)
  expect(judgedByTheUnreadHeadOf({ state: 'open' })).toBe(false)
})

it('M0ab80cd796f3d5733478ed9923b2ac99117e3fc9110402e9b5a9411ea17cfa61', () => {
  expect(new PackBench(null).judge({ survived: [MUTATION] }).transactions).toBe(0)
})

it('M3a05beaa9e2cfc1799c19bf55721b64dae2066e51974a0e5af414e1a9bb1a9b6', () => {
  const bench = new PackBench(null)
  expect(() => bench.judge(KILLED)).not.toThrow()
  expect(bench).toMatchObject({ killed: [MUTATION], told: [] })
})

it('M88182a0a4f3cad629236f1c18629172e73a61644f69299b961155d8e867b25b4', () => {
  expect(new PackBench(null).judge(KILLED).judge(KILLED).killed).toEqual([MUTATION])
})

it('Mdeb02e8b7824d71caf8aa23e66956ca4d72dc7654b2b927b4a0882d695a2314a', () => {
  expect(new PackBench([MUTATION]).leaveWithoutARun().told).toMatchObject([
    { type: BOARD_ALARM, payload: { reason: PACK_LEFT_OPEN } },
    { type: COMMAND_EXECUTED, cardId: CARD, head: HEAD, payload: { command: PACK_JUDGED_COMMAND, ok: true } },
  ])
})

it('M0bda308b1f51229b69eb4e8a29600c431c8372d5c6265bf03e7086a6c71c30aa', () => {
  expect(new PackBench(null).judge(KILLED).judge(KILLED).killed).toEqual([MUTATION])
  expect(new PackBench(null).judge(KILLED).reopen().judge(KILLED).killed).toEqual([MUTATION, MUTATION])
})

it('Mb0299dd2dfb10241501e332872414eab8c8036eb0a2b4c3b9573b9fe922141b6', () => {
  expect(new PackBench(null).judge(KILLED).judge(KILLED).killed).toEqual([MUTATION])
})

it('Mea8bf0aead932eca8cefe2874f656fdc733841d8917698a525dd0e8f233fab86', () => {
  expect(new PackBench(null).judge(KILLED).reopen().judge(KILLED).killed).toEqual([MUTATION, MUTATION])
})
