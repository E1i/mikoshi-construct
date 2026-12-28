/* eslint-disable test/prefer-lowercase-title */
import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../../../core/ports/bus-contract.js'
import type { Lease, MergeRepositories } from '../../../nodes/merge/merge-executor.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_HELD, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_ALLOWED, POLICY_DENIED, REVIEW_RECORDED, SCOPE_WIDENED, SESSION_HEARTBEAT, SHARD_EXPIRED, SHARD_ISSUED, SHARD_USED } from '../../../core/events/events.js'
import { allowLiveQuestion } from '../../../core/ports/bus-questions.js'
import { nodeRepositoryOf } from '../../../core/repositories/node-repository.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { MergeNode, mergeRepositoriesOf } from '../../../nodes/merge/merge-root.js'
import { DECISIONS_SCOPE } from '../../../policy/shards.js'
import { prBodySha } from '../../../ports/identifier-shapes.js'
import { busContract, busProjections, cardTransitions, DECISION_EVENT_READS, openComposedBus, RESTART_BUS, SUPERVISOR_BUS, windowRequestBus } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { recordDecision } from '../../bus/decisions-on.js'
import { cardBody, Clock, FakeGitHub, MAIN_1, sha } from '../../bus/github-fake.js'
import { benchOrderTick, benchOverlaps } from '../../bus/merge-bench.js'
import { benchNetWatch } from '../../bus/net-watch-bench.js'

const PR = 970
const CARD = 1070
const OTHER_CARD = 1071
const HEAD = sha('a')
const RUN = '/shift/run-1'
const OWNER = 'owner'
const WORKER = 'worker:merge:worker-1'
const POLICY = 'policy'
const HOUR_MS = 3_600_000
const FAILURES_BEFORE_THE_STOP = 2
const REASON = 'github_error'
const NODE_PASSES = 2

const bus = busContract()
const { queueTask } = windowRequestBus()
const { leaseNext } = RESTART_BUS

interface Bench {
  db: DatabaseSync
  gitHub: FakeGitHub
  clock: Clock
  merge: MergeRepositories
  ts: () => string
  write: (type: string, payload: Record<string, unknown>, over?: Partial<BusEventDraft>) => number
  reduce: () => void
  observe: () => void
  events: (type: string) => Record<string, unknown>[]
  lease: () => Lease
}

const closers: (() => void)[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0))
    close()
})

function bench(run: string | null = RUN): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'merge-mutations-'))
  const db = openComposedBus(path.join(root, 'bus.db'))
  closers.push(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const [gitHub, clock] = [new FakeGitHub(), new Clock()]
  const netWatch = benchNetWatch(db, gitHub.client, clock.now)
  const order = benchOrderTick(db, clock)
  const ts = (): string => clock.now().toISOString()
  const reduce = (): void => {
    expect(SUPERVISOR_BUS.reduce(db, 'pending', busProjections()).rejected).toBe(0)
  }
  const write: Bench['write'] = (type, payload, over = {}) => {
    const dedupeKey = `${type}:${SUPERVISOR_BUS.reducedThrough(db)}:${JSON.stringify(payload)}`
    expect(bus.appendEvent(db, { ts: ts(), type, actor: OWNER, cardId: null, pr: null, head: null, dedupeKey, payload, legacy: false, ...over })).toBe(true)
    reduce()
    return Number(db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(type)!.id)
  }
  const observe = (): void => {
    netWatch.poll()
    reduce()
    order.step()
    clock.advance(TICK_MS)
  }
  return {
    db,
    gitHub,
    clock,
    merge: mergeRepositoriesOf(db, { cards: cardTransitions(), run, silentMs: SILENT_MS }),
    ts,
    write,
    reduce,
    observe,
    events: type => db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => JSON.parse(String(row.payload)) as Record<string, unknown>),
    lease: () => leaseNext(db, [{ pr: PR, head: HEAD, state: 'open' }], ts(), 'merge', WORKER) as Lease,
  }
}

function leased(made: Bench): Lease {
  queueTask(made.db, made.ts(), { queue: 'merge', cardId: CARD, pr: PR, head: HEAD, prBody: prBodySha(cardBody(PR)) })
  return made.lease()
}

function taskOf(made: Bench, lease: Lease): Record<string, unknown> {
  return { ...made.db.prepare('SELECT state, failures FROM tasks WHERE task_key = ?').get(lease.taskKey) }
}

function deniedBy(made: Bench, lease: Lease): BusEventDraft {
  return { ts: made.ts(), type: POLICY_DENIED, actor: POLICY, cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'merge', kind: 'technical', reason: REASON, detail: 'no answer', task_key: lease.taskKey }, legacy: false }
}

function admitted(made: Bench): { admission: number, bodySha: string } {
  const text = `card: #${CARD} a-card [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/a-card\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nMerge it.\n\nWitnesses:\n- \`test -f done.txt\` exits 0; red on main\n`
  const bodySha = textSha(text).slice(0, 12)
  return { admission: made.write(CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text), bodySha }, { actor: 'worker:intake:by-hand', cardId: CARD }), bodySha }
}

function windowShard(made: Bench, id: string, untilMs: number): { id: string, by: string, scope: string, until: string } {
  const shard = { id, by: 'Eli', scope: DECISIONS_SCOPE, until: new Date(made.clock.ms + untilMs).toISOString() }
  made.write(SHARD_ISSUED, { ...shard, run: null, window: true })
  return shard
}

function askedDecision(made: Bench, id: string, card: number): { id: string, text: string } {
  const text = `may card #${card} go on?`
  made.write(OWNER_WAIT_OPENED, { id, need: 'decision', text, command: `construct answer #${card}`, card }, { cardId: card, dedupeKey: `${OWNER_WAIT_OPENED}:${id}` })
  return { id, text }
}

describe('what the merge binding reads of a card', () => {
  it('M1: a card the owner holds is read as held, with the reason of the hold', () => {
    const made = bench()
    made.write(CARD_HELD, { request: 1, reason: 'the owner looks first' }, { cardId: CARD })

    expect(made.merge.cards.holdOn(CARD)).toBe(`card #${CARD} is held for the owner: the owner looks first`)
    expect(made.merge.cards.holdOn(OTHER_CARD)).toBeNull()
  })

  it('M2: a question the owner has not answered is read as open on its card only', () => {
    const made = bench()
    const asked = askedDecision(made, 'Q1', CARD)

    expect(made.merge.cards.openQuestionsOf(CARD)).toEqual([asked])
    expect(made.merge.cards.openQuestionsOf(OTHER_CARD)).toEqual([])
  })

  it('M3: the paths the bus widened an admission with are read back for that admission', () => {
    const made = bench()
    const { admission } = admitted(made)
    made.write(SCOPE_WIDENED, { paths: ['package.json'], admission, detail: 'in the concept of the card' }, { actor: WORKER, cardId: CARD, pr: PR })

    expect(made.merge.cards.widenedOnTheAdmission(CARD, admission)).toEqual(['package.json'])
    expect(made.merge.cards.widenedOnTheAdmission(CARD, admission + 1)).toEqual([])
  })

  it('M4: a card that declares a witness is read as a subject to witness', () => {
    const made = bench()
    const { bodySha } = admitted(made)

    expect(made.merge.cards.witnessSubjectOf(CARD)).toMatchObject({ cardId: CARD, cardBody: bodySha, acceptance: [{ command: 'test -f done.txt' }] })
    expect(made.merge.cards.witnessSubjectOf(OTHER_CARD)).toBeNull()
  })

  it('M5: a head with no witness record of its card is denied on the base it was asked for', () => {
    const made = bench()
    admitted(made)

    expect(made.merge.cards.witnessDenial(CARD, HEAD, MAIN_1)).toEqual({ base: MAIN_1, detail: expect.stringContaining(`for card #${CARD} at head ${HEAD} on the base ${MAIN_1}`) as unknown })
  })
})

describe('what the merge binding reads of the shards', () => {
  it('M6: a window shard past its term is handed over to be recorded as expired, a live one is not', () => {
    const made = bench()
    windowShard(made, 'ws-past', -HOUR_MS)
    windowShard(made, 'ws-live', HOUR_MS)

    expect(made.merge.shards.expired(made.clock.now(), WORKER)).toMatchObject([{ type: SHARD_EXPIRED, actor: WORKER, payload: { id: 'ws-past' } }])
  })

  it('M7: a window shard inside its term is active, one past it is not', () => {
    const made = bench()
    windowShard(made, 'ws-past', -HOUR_MS)
    const live = windowShard(made, 'ws-live', HOUR_MS)

    expect(made.merge.shards.active(made.clock.now())).toEqual([live])
  })

  it('M8: a shard used by the run of the binding is active for it, and for no other run', () => {
    const made = bench()
    expect(made.merge.shards.activeForTheRun()).toBe(false)
    made.write(SHARD_USED, { id: 'shard-1', run: RUN })

    expect(made.merge.shards.activeForTheRun()).toBe(true)
    expect(mergeRepositoriesOf(made.db, { cards: cardTransitions(), run: '/shift/run-2', silentMs: SILENT_MS }).shards.activeForTheRun()).toBe(false)
  })

  it('M9: a shard issued for a card is unspent until a merge uses it', () => {
    const made = bench()
    made.write(SHARD_ISSUED, { id: 'shard-9', by: 'Eli', run: null, under: null }, { cardId: CARD })

    expect(made.merge.shards.unspent(CARD, PR, [])).toEqual({ id: 'shard-9', under: null })
    made.write(SHARD_USED, { id: 'shard-9', commit: MAIN_1 }, { actor: WORKER, cardId: CARD, pr: PR })
    expect(made.merge.shards.unspent(CARD, PR, [])).toBeNull()
  })
})

describe('what the merge binding does with a leased task', () => {
  it('M10: a lease another worker has taken over is refused as stale', () => {
    const made = bench()
    const first = leased(made)
    expect(() => made.merge.tasks.assertHeld(first)).not.toThrow()
    bus.releaseTask(made.db, cardTransitions(), made.ts(), first, REASON)
    expect(made.lease().leaseGen).toBe(first.leaseGen + 1)

    expect(() => made.merge.tasks.assertHeld(first)).toThrow(`task ${first.taskKey} is no longer leased under lease_gen ${first.leaseGen}`)
  })

  it('M11: a released task is queued again at once, with the denial beside it', () => {
    const made = bench()
    const lease = leased(made)
    made.merge.tasks.release(made.ts(), lease, REASON, [deniedBy(made, lease)])

    expect(taskOf(made, lease)).toEqual({ state: 'queued', failures: 0 })
    expect(made.events(POLICY_DENIED)).toMatchObject([{ reason: REASON }])
    expect(made.lease()).toMatchObject({ taskKey: lease.taskKey, leaseGen: lease.leaseGen + 1 })
  })

  it('M12: a waiting task is queued again and leased by nobody before its time', () => {
    const made = bench()
    const lease = leased(made)
    const until = new Date(made.clock.ms + HOUR_MS).toISOString()
    made.merge.tasks.wait(made.ts(), lease, { reason: REASON, until }, [deniedBy(made, lease)])

    expect(taskOf(made, lease)).toEqual({ state: 'queued', failures: 0 })
    expect(made.events(POLICY_DENIED)).toMatchObject([{ reason: REASON }])
    expect(made.lease()).toBeNull()
    made.clock.advance(HOUR_MS)
    expect(made.lease()).toMatchObject({ taskKey: lease.taskKey, leaseGen: lease.leaseGen + 1 })
  })

  it('M23: the failure that would stop a task waits while the session of the task still beats', () => {
    const made = bench()
    let lease = leased(made)
    for (let failure = 0; failure < FAILURES_BEFORE_THE_STOP; failure += 1) {
      expect(made.merge.tasks.fail(made.ts(), lease, { reason: REASON, withdraw: false }, [])).toBe('queued')
      lease = made.lease()
    }
    made.write(SESSION_HEARTBEAT, { step: 'merge', session: 'session-1', task_key: lease.taskKey, lease_gen: lease.leaseGen }, { actor: 'worker:session:session-1', cardId: CARD, pr: PR })

    expect(made.merge.tasks.fail(made.ts(), lease, { reason: REASON, withdraw: false }, [])).toBe('queued')
    expect(taskOf(made, lease)).toEqual({ state: 'queued', failures: FAILURES_BEFORE_THE_STOP })
    made.clock.advance(SILENT_MS - 1)
    expect(made.lease()).toBeNull()
    made.clock.advance(1)
    expect(made.lease()).toMatchObject({ taskKey: lease.taskKey })
  })

  it('M24: an event the executor appends is in the journal of the bus', () => {
    const made = bench()
    made.merge.tasks.append({ ts: made.ts(), type: POLICY_ALLOWED, actor: POLICY, cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${POLICY_ALLOWED}:1`, payload: { command: 'merge', rule: 'auto' }, legacy: false })

    expect(made.events(POLICY_ALLOWED)).toEqual([{ command: 'merge', rule: 'auto' }])
  })
})

describe('what the merge binding reads and asks of the bus', () => {
  it('M13: a wait the executor asks for reaches the owner with its command and what lifts it', () => {
    const made = bench()
    const command = 'construct-answer decide "allow-live merge"'
    made.merge.tasks.openOwnerWait([], made.ts(), POLICY, { need: 'command', question: allowLiveQuestion('the merge queue is not live'), command, lift: { on: ['owner-answer'] } })
    made.reduce()

    expect(made.events(OWNER_WAIT_OPENED)).toMatchObject([{ need: 'command', command, lift: { on: ['owner-answer'] } }])
    expect(made.db.prepare('SELECT state, command FROM owner_waits').all().map(row => ({ ...row }))).toEqual([{ state: 'open', command }])
  })

  it('M14: a decision the owner recorded is in force', () => {
    const made = bench()
    recordDecision(made.db, { ts: made.ts(), decisionId: 121, text: '[owner] allow-live merge', cards: [] }, DECISION_EVENT_READS)
    made.reduce()

    expect(made.merge.decisionsInForce(made.clock.now())).toMatchObject([{ decisionId: 121, text: '[owner] allow-live merge' }])
  })

  it('M15: a wait the owner answered is closed, one still asked is not', () => {
    const made = bench()
    askedDecision(made, 'Q1', CARD)
    askedDecision(made, 'Q2', OTHER_CARD)
    made.write(OWNER_WAIT_CLOSED, { id: 'Q1', answer: 'yes', request: 1 })

    expect(made.merge.closedWaits()).toEqual(['Q1'])
  })

  it('M16: a pull request the netwatch saw is read with its head and its merge state', () => {
    const made = bench()
    made.gitHub.open({ number: PR, mergeable_state: 'behind' })
    made.observe()

    expect(made.merge.recordedPullRequest(PR)).toMatchObject({ head: HEAD, mergeable: 'behind' })
    expect(made.merge.recordedPullRequest(PR + 1)).toBeNull()
  })

  it('M17: a review queued on a head is in flight on that head only', () => {
    const made = bench()
    queueTask(made.db, made.ts(), { queue: 'review', cardId: CARD, pr: PR, head: HEAD })

    expect(made.merge.reviewsInFlightOn(PR, HEAD)).toEqual([expect.stringContaining(`review:${CARD}:${PR}:${HEAD}`)])
    expect(made.merge.reviewsInFlightOn(PR, sha('b'))).toEqual([])
  })
})

describe('the run the merge node hands to its binding', () => {
  async function mergedInTheRun(run: string | null): Promise<Bench> {
    const made = bench()
    made.write(REVIEW_RECORDED, { head: HEAD, verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] }, { actor: 'worker:review:reviewer-1', cardId: CARD, pr: PR, head: HEAD })
    made.write(SHARD_USED, { id: 'shard-1', run: RUN })
    made.gitHub.open({ number: PR, review: 'success', body: cardBody(PR, 'owner') })
    made.observe()
    const node = new MergeNode({ silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, put: made.gitHub.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'node-1', run, mode: 'live', env: {}, overlaps: benchOverlaps }, nodeRepositoryOf(made.db))
    for (let pass = 0; pass < NODE_PASSES; pass += 1) {
      const controller = new AbortController()
      await node.run({ pause: async () => controller.abort(), signal: controller.signal })
      made.clock.advance(TICK_MS)
    }
    return made
  }

  it('M25: an owner pull request merges under the shard of the run the node was started for', async () => {
    const inTheRun = await mergedInTheRun(RUN)
    expect(inTheRun.events(MERGE_DONE)).toMatchObject([{ rule: 'owner_under_shard' }])
    expect(inTheRun.gitHub.pulls.get(PR)).toMatchObject({ state: 'closed', merged: true })

    const outside = await mergedInTheRun(null)
    expect(outside.events(MERGE_DONE)).toEqual([])
    expect(outside.events(POLICY_DENIED)).toMatchObject([{ rule: 'owner_without_shard' }])
  })
})
