/* eslint-disable test/prefer-lowercase-title -- card #3555 asks each title to be the id of its mutation */
import type { MutationRecord, MutationState } from '../../core/quality/mutation-record.js'
import type { ExecutorParts, Lease } from '../../nodes/merge/merge-executor.js'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { FACTORY_CONCEPT_FOLDER } from '../../core/layout/generated-files.js'
import { RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW } from '../../core/ports/bus-contract.js'
import { KILLED_MUTATION, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { HEAD_OUTSIDE_TOUCHES, MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { PackVerdicts } from '../../nodes/merge/pack-verdicts.js'
import { VersionSmoke, versionSmokeAlarms } from '../../nodes/merge/version-smoke.js'
import { REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = pathToFileURL(path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const CARD = 3555
const PR = 71
const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const RUN = 50
const DECISION = 9
const OPEN_ID = 'e'.repeat(64)
const CLOSED_ID = 'f'.repeat(64)
const REQUIRED_CHECK = 'quality'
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

interface PullState {
  review?: 'success' | 'failure'
  mergeable?: string
  decided?: number
}

function notReached(): never {
  throw new Error('a part the test does not expect was reached')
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

it('M93267193c1bd08de6a48aed13e263b1009395d2da99b5a618bcdc358bb131d03', () => {
  const states: Readonly<Record<string, MutationState>> = { [OPEN_ID]: OPEN_MUTATION, [CLOSED_ID]: KILLED_MUTATION }
  const gone: string[] = []
  const verdicts = new PackVerdicts({
    packs: () => [],
    reads: { events: () => [] },
    append: notReached,
    mutations: {
      gone: (_ts: string, _actor: string, _head: string, id: string) => {
        gone.push(id)
        return true
      },
      killed: notReached,
      lastRun: () => RUN,
      record: (id: string) => ({ state: states[id] }) as MutationRecord,
    },
    together: work => work(),
    clock: () => new Date(0),
  })

  verdicts.judged(MERGED, RUN, { killed: [], survived: [], gone: [OPEN_ID, CLOSED_ID], unchecked: [] })

  expect(gone).toEqual([OPEN_ID])
})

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
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', WINDOW_DECISION_OF_THE_ROOT], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })

  expect(status, stderr).toBe(0)
  expect(JSON.parse(stdout)).toMatchObject([{ need: 'merge', card: CARD, pr: PR, decision: RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW, lift: { on: ['new-head', 'pr-merged'] } }])
}, TEST_LIMIT_MS)

it('M86aeccd536ef5be3bd8fd82f9c461f294764e8a73b9afc02f6cafd02340a84a9', () => {
  const duty = new VersionSmoke({ setting: notReached, post: notReached, start: notReached, rerun: notReached, now: () => 0 })

  const alarms = versionSmokeAlarms(duty, [MERGED], { statusesOf: () => null, runsOf: notReached })

  expect(alarms.map(({ kind, detail }) => ({ kind, detail }))).toEqual([{
    kind: 'unread',
    detail: `the consumer smoke was not started on ${HEAD}, the head of version pull request #${PR}: the statuses of ${HEAD} came back as no list`,
  }])
})
