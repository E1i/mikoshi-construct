import type { MergeNodeParts } from '../../../nodes/merge/merge-worker.js'
import type { SurvivorsOutcome } from '../../../nodes/merge/mutation-survivors.js'
import type { FakePull } from '../../bus/github-fake.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WEIGHTS_PATH } from '../../../ci/weights-law.js'
import { MAIN_TIP } from '../../../cli/check-catalog.js'
import { BOARD_ALARM, MERGE_DONE, OWNER_WAIT_OPENED, REVIEW_RECORDED, WORKER_STARTED } from '../../../core/events/events.js'
import { DERIVE_EVERY_TICKS } from '../../../core/node.js'
import { nodeRepositoryOf } from '../../../core/repositories/node-repository.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { READY_UNMERGED, READY_UNMERGED_AFTER_MS } from '../../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../../nodes/merge/merge-executor.js'
import { MergeNode, mergeRepositoriesOf } from '../../../nodes/merge/merge-root.js'
import { CATALOG_REBUILD_FAILED } from '../../../nodes/merge/merge-worker.js'
import { MUTATION_SURVIVORS_ACTOR, MUTATIONS_UNREAD, survivorsLine, unreadAlarm } from '../../../nodes/merge/mutation-survivors.js'
import { busContract, cardBusOfTheBus, cardTransitions, openComposedBus } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { STAMP_ENV } from '../../../supervisor/stamp.js'
import { cardBody, MAIN_2, sha } from '../../bus/github-fake.js'
import { benchOverlaps, liveBench, mergeBench } from '../../bus/merge-bench.js'
import { catalogIn } from '../../ci/catalog-in.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MERGE_ROOT = 'scripts/nodes/merge/merge-root.ts'
const NEW_TEST = 'scripts/tests/bus/a-new-one.test.ts'
const NO_TEST = 'scripts/nodes/merge/merge-worker.ts'
const PR = 970
const CARD = 1070
const HEAD = sha('a')
const PROGRAM_TIMEOUT = 60_000
const PREFIX = '[bus:merge] '
const ACTOR = 'worker:merge:node-1'
const RECORDED: SurvivorsOutcome = { kind: 'recorded', pr: 70, survivors: 2, added: 1, unchecked: 0, uncheckedAdded: 0, unnamed: 0 }
const UNREAD: SurvivorsOutcome = { kind: 'unread', pr: 71, why: 'it was refused' }
const GOING: SurvivorsOutcome = { kind: 'going', pr: 72 }

interface RealBus {
  made: MergeBench
  db: ReturnType<typeof openComposedBus>
}

const buses: RealBus[] = []
const said: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
})

afterEach(() => {
  vi.restoreAllMocks()
  said.splice(0)
  for (const { made, db } of buses.splice(0)) {
    db.close()
    made.close()
  }
})

function busWithNoVerdict(made: MergeBench = mergeBench()): RealBus {
  const bus = { made, db: openComposedBus(made.busPath) }
  buses.push(bus)
  return bus
}

function busWithALiveVerdict(made?: MergeBench): RealBus {
  const bus = busWithNoVerdict(made)
  busContract().appendEvent(bus.db, { ts: bus.made.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${REVIEW_RECORDED}:live`, payload: { head: HEAD, verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, legacy: false })
  return bus
}

function withAFullCatalog(bus: RealBus): RealBus {
  catalogIn(bus.db).write({ tests: [{ test: 'tests/cli.test.ts', layer: 'src', kind: 'unit', what: '', witness: '' }], mutations: [] })
  return bus
}

function withAReviewedPullRequest(bus: RealBus, pull: Partial<FakePull>): RealBus {
  bus.made.gitHub.open({ number: PR, review: 'success', body: cardBody(PR), ...pull })
  bus.made.tick()
  return bus
}

async function runTheNode({ made, db }: RealBus, parts: Partial<MergeNodeParts> = {}, ticks = 1): Promise<void> {
  const node = new MergeNode({ silentMs: SILENT_MS, db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, overlaps: benchOverlaps, ...parts }, nodeRepositoryOf(db))
  const controller = new AbortController()
  let left = ticks
  const pause = async (): Promise<void> => {
    left -= 1
    made.clock.advance(TICK_MS)
    if (left === 0)
      controller.abort()
  }
  await node.run({ pause, signal: controller.signal })
}

async function refsRebuiltBy(bus: RealBus): Promise<string[]> {
  const refs: string[] = []
  await runTheNode(bus, { rebuildCatalog: ref => void refs.push(ref) })
  return refs
}

async function mutationLinesSaidOn(outcomes: SurvivorsOutcome[], ticks?: number): Promise<string[]> {
  await runTheNode(withAFullCatalog(busWithALiveVerdict()), { survivors: { watch: () => outcomes } }, ticks)
  return said.filter(line => line.includes('mutations: '))
}

function saidOf(outcome: SurvivorsOutcome): string {
  return `${PREFIX}${survivorsLine(outcome)}`
}

interface HeldEvent {
  actor: string
  pr: number | null
  head: string | null
  legacy: number
  payload: Record<string, unknown>
}

function heldBy({ db }: RealBus, type: string): HeldEvent[] {
  return db.prepare('SELECT actor, pr, head, legacy, payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }) as HeldEvent)
}

async function rebuildFailureHeldBy(bus: RealBus): Promise<HeldEvent[]> {
  await runTheNode(bus, { rebuildCatalog: () => {
    throw new Error('depcruise printed no result')
  } })
  return heldBy(bus, BOARD_ALARM).filter(({ payload }) => payload.reason === CATALOG_REBUILD_FAILED)
}

describe('the merge node at its start', () => {
  it('m2 an empty catalog is rebuilt at the tip of main', async () => {
    expect(await refsRebuiltBy(busWithALiveVerdict())).toEqual([MAIN_TIP])
  })

  it('m3 a filled catalog is not rebuilt', async () => {
    expect(await refsRebuiltBy(withAFullCatalog(busWithALiveVerdict()))).toEqual([])
  })

  it('m4 without a live verdict it refuses to start and records no worker', async () => {
    const bus = busWithNoVerdict()

    await expect(runTheNode(bus)).rejects.toThrow(`no ${REVIEW_RECORDED} written by`)
    expect(heldBy(bus, WORKER_STARTED)).toEqual([])
  })

  it('m17 run as a program it stamps its log lines with the time', () => {
    const printed = execFileSync(process.execPath, ['--import', 'tsx', MERGE_ROOT], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, [STAMP_ENV]: '1' }, timeout: PROGRAM_TIMEOUT })

    expect(printed).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[bus:merge\] switched off/)
  }, PROGRAM_TIMEOUT)
})

describe('what the merge node says of the survivors of merged pull requests', () => {
  it('m1 it says what the watch it was handed recorded', async () => {
    expect(await mutationLinesSaidOn([RECORDED])).toEqual([saidOf(RECORDED)])
  })

  it('m5 it asks the watch again on every turn it derives', async () => {
    expect(await mutationLinesSaidOn([UNREAD], DERIVE_EVERY_TICKS + 1)).toEqual([saidOf(UNREAD), saidOf(UNREAD)])
  })

  it('m7 it says the outcome that has a line beside one that has none', async () => {
    expect(await mutationLinesSaidOn([GOING, UNREAD])).toEqual([saidOf(UNREAD)])
  })

  it('m8 it says every outcome of one answer, in its order', async () => {
    expect(await mutationLinesSaidOn([UNREAD, RECORDED])).toEqual([saidOf(UNREAD), saidOf(RECORDED)])
  })

  it('m9 a run still going adds nothing to the log', async () => {
    await runTheNode(withAFullCatalog(busWithALiveVerdict()))
    const withNoWatch = said.splice(0)
    await mutationLinesSaidOn([GOING])

    expect(withNoWatch).not.toEqual([])
    expect(said).toEqual(withNoWatch)
  })

  it('m10 a head asked again later is said with its reason', async () => {
    expect(await mutationLinesSaidOn([{ kind: 'later', pr: 73, why: 'rate limit' }])).toEqual([`${PREFIX}mutations: pull request #73 is asked again on a later turn: rate limit`])
  })

  it('m11 a watch that throws is said with its error, and the node goes on to merge', async () => {
    const bus = withAReviewedPullRequest(withAFullCatalog(busWithALiveVerdict()), { files: [NO_TEST] })
    await runTheNode(bus, { survivors: { watch: () => {
      throw new Error('the artifact is locked')
    } } })

    expect(said).toContain(`${PREFIX}mutations: no survivor read: the artifact is locked`)
    expect(heldBy(bus, MERGE_DONE)).toHaveLength(1)
  })
})

describe('the merge node on its turn', () => {
  it('m6 a pull request passed long ago and still not merged raises an alarm on the board', async () => {
    const bus = withAReviewedPullRequest(busWithALiveVerdict(), { mergeable_state: 'dirty' })
    bus.made.clock.advance(READY_UNMERGED_AFTER_MS)
    await runTheNode(bus)

    expect(heldBy(bus, BOARD_ALARM)).toEqual([{ actor: ACTOR, pr: PR, head: HEAD, legacy: 0, payload: { reason: READY_UNMERGED, detail: expect.stringContaining('merge_state_dirty') as unknown } }])
  })

  it('m12 a merge that adds a test rebuilds a filled catalog at the merge commit', async () => {
    expect(await refsRebuiltBy(withAReviewedPullRequest(withAFullCatalog(busWithALiveVerdict()), { files: [NEW_TEST] }))).toEqual([MAIN_2])
  })

  it('m13 a merge that changes no test leaves a filled catalog alone', async () => {
    const bus = withAReviewedPullRequest(withAFullCatalog(busWithALiveVerdict()), { files: [NO_TEST] })

    expect(await refsRebuiltBy(bus)).toEqual([])
    expect(heldBy(bus, MERGE_DONE)).toHaveLength(1)
  })

  it('m14 a merge that changes no test still rebuilds a catalog left empty', async () => {
    expect(await refsRebuiltBy(withAReviewedPullRequest(busWithALiveVerdict(), { files: [NO_TEST] }))).toEqual([MAIN_TIP, MAIN_2])
  })

  it('m15 the alarm of a failed rebuild is an event of the live journal', async () => {
    expect((await rebuildFailureHeldBy(busWithALiveVerdict())).map(({ legacy }) => legacy)).toEqual([0])
  })

  it('m16 a failed rebuild leaves an alarm with its ref and its cause', async () => {
    const bus = withAReviewedPullRequest(withAFullCatalog(busWithALiveVerdict()), { files: [NEW_TEST] })

    expect((await rebuildFailureHeldBy(bus)).map(({ payload }) => payload)).toEqual([{ reason: CATALOG_REBUILD_FAILED, ref: MAIN_2, detail: 'depcruise printed no result' }])
  })
})

describe('the functions the merge node stands on', () => {
  it('m18 a recomputed table no window decision covers asks the owner with the ground of the refusal', () => {
    const { made, db } = withAReviewedPullRequest(busWithALiveVerdict(liveBench()), { files: [WEIGHTS_PATH], unpatched: [WEIGHTS_PATH], contents: { [WEIGHTS_PATH]: '[]' } })
    const repositories = mergeRepositoriesOf(db, { cards: { ...cardTransitions(), busOf: cardBusOfTheBus }, run: null, silentMs: SILENT_MS })
    const executor = new MergeExecutor({ ...repositories, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, overlaps: benchOverlaps, requiredCheck: () => made.gitHub.checkName, windowDecision: () => null })

    expect(executor.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { rule: 'unsandboxed_command' } })
    const asked = heldBy({ made, db }, OWNER_WAIT_OPENED).filter(({ payload }) => payload.need === 'merge')
    expect(asked).toHaveLength(1)
    expect(asked[0]!.payload.text).toContain(`GitHub gives no patch for ${WEIGHTS_PATH}`)
    expect(asked[0]!.payload.text).not.toContain('(null)')
  })

  it('m19 the alarm of unread survivors is an event of the live journal', () => {
    const bus = busWithNoVerdict()
    busContract().appendEvent(bus.db, unreadAlarm({ ref: `${PR}:${HEAD}`, name: `pull request #${PR} of card #${CARD}` }, 'it was refused', bus.made.clock.now().toISOString()))

    expect(heldBy(bus, BOARD_ALARM)).toEqual([{ actor: MUTATION_SURVIVORS_ACTOR, pr: null, head: null, legacy: 0, payload: { reason: MUTATIONS_UNREAD, ref: `${PR}:${HEAD}`, detail: `pull request #${PR} of card #${CARD}: it was refused` } }])
  })
})
