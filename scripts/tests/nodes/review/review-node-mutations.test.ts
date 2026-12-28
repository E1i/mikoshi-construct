/* eslint-disable test/prefer-lowercase-title */
import type { ReviewScope } from '../../../nodes/review/review-worker.js'
import type { Review } from '../../../nodes/review/reviewer.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent, openWordedWait } from '../../../core/db.js'
import { ARTIFACT_REMOVED, BOARD_ALARM, CARD_ADMITTED, NODE_DETECTED, REVIEW_RECORDED, ROUND_EXTENDED, SHARD_ISSUED } from '../../../core/events/events.js'
import { BUS_DB_VARIABLE } from '../../../core/layout/bus-path.js'
import { FACTORY_WORKERS } from '../../../core/layout/factory-paths.js'
import { queueTask } from '../../../core/queue.js'
import { nodeRepositoryOf } from '../../../core/repositories/node-repository.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { FOREIGN_DIVERGENCE } from '../../../nodes/review/divergence-alarm.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { ReviewNode, ReviewWorker } from '../../../nodes/review/review-root.js'
import { REVIEW_ROUNDS_SPENT } from '../../../nodes/review/review-worker.js'
import { DECISIONS_SCOPE } from '../../../policy/shards.js'
import { busProjections, openComposedBus, reviewCandidatesOfTheBus } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { BusTick } from '../../../supervisor/run.js'
import { STAMP_ENV } from '../../../supervisor/stamp.js'
import { cardBody, Clock, FakeGitHub, sha } from '../../bus/github-fake.js'
import { eventsOf } from '../../bus/merge-bench.js'
import { benchNetWatch } from '../../bus/net-watch-bench.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const PR = 975
const CARD = PR + 100
const OTHER_PR = 976
const CARD_TEXT = 'the admitted text of the card'
const FILE = 'src/detect/a.ts'
const ROUNDS = [['b', `${FILE}: something else came up`], ['c', `${FILE}: an earlier finding`], ['d', `${FILE}:run drops the second row`]] as const
const HOUR_MS = 3_600_000
const PROGRAM_LIMIT_MS = 60_000
const ENDS_IN_CHILD_MS = 90_000

type Parts = ConstructorParameters<typeof ReviewNode>[0]

const endings: (() => void)[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const end of endings.splice(0).reverse())
    end()
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'review-node-mutations-'))
  endings.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function busOfItsOwn() {
  const db = openComposedBus(path.join(scratch(), 'bus.db'))
  endings.push(() => db.close())
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  const busTick = new BusTick(db, busProjections(), benchNetWatch(db, gitHub.client, clock.now), clock.now)
  const ts = (): string => clock.now().toISOString()
  const tick = (): void => {
    busTick.run()
    clock.advance(TICK_MS)
  }
  tick()
  return { db, gitHub, clock, ts, tick }
}

type Bus = ReturnType<typeof busOfItsOwn>

function partsOf(bus: Bus, review: Pick<Review, 'verdict' | 'findings'>, seen: (string | null)[] = []): Parts {
  return {
    db: bus.db,
    gitHub: bus.gitHub.client,
    publish: bus.gitHub.publish,
    reviewer: async (_lease, _plan, card) => {
      seen.push(card ?? null)
      return { ...review, session: 'reviewer-1' }
    },
    plan: () => fullReview('a fixed plan'),
    clock: bus.clock.now,
    silentMs: SILENT_MS,
    session: 'own-1',
    mode: 'live',
    env: {},
    isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
    reach: () => ({ added: [], files: () => [], read: () => null }),
  }
}

const PASS: Pick<Review, 'verdict' | 'findings'> = { verdict: 'pass', findings: [] }

function nodeOf(bus: Bus, over: Partial<Parts> = {}): ReviewNode {
  return new ReviewNode({ ...partsOf(bus, PASS), ...over }, nodeRepositoryOf(bus.db))
}

async function once(node: ReviewNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function observed(bus: Bus, pr: number, head: string): void {
  bus.gitHub.open({ number: pr, head, body: cardBody(pr) })
  bus.tick()
}

async function reviewedByTheWorker(bus: Bus, parts: Parts): Promise<unknown> {
  for (const task of reviewCandidatesOfTheBus(bus.db, bus.ts()))
    queueTask(bus.db, bus.ts(), task)
  return new ReviewWorker(parts).step()
}

function shardIssued(bus: Bus): void {
  const until = new Date(bus.clock.now().getTime() + HOUR_MS).toISOString()
  appendEvent(bus.db, { ts: bus.ts(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:ws-1`, payload: { id: 'ws-1', by: 'owner', scope: DECISIONS_SCOPE, until, window: 1 }, legacy: false })
}

class ScopedReviewNode extends ReviewNode {
  detectIn(scope: ReviewScope): void {
    this.detectOn({ id: 1 } as Parameters<ReviewNode['detectOn']>[0], scope)
  }
}

describe('the root of the review node, mutation by mutation', () => {
  it('M1: at the round limit a live decisions shard extends the card by a round and none spends its rounds', async () => {
    const endedWith = async (shard: boolean): Promise<Record<string, number>> => {
      const bus = busOfItsOwn()
      if (shard)
        shardIssued(bus)
      for (const [letter, finding] of ROUNDS) {
        observed(bus, PR, sha(letter))
        expect(await reviewedByTheWorker(bus, { ...partsOf(bus, { verdict: 'changes', findings: [finding] }), dripSources: { changed: () => [FILE], files: () => [FILE] } })).toMatchObject({ kind: 'recorded', verdict: 'changes' })
      }
      return { extended: eventsOf(bus.db, ROUND_EXTENDED).length, spent: eventsOf(bus.db, REVIEW_ROUNDS_SPENT).length }
    }
    expect(await endedWith(true)).toEqual({ extended: 1, spent: 0 })
    expect(await endedWith(false)).toEqual({ extended: 0, spent: 1 })
  })

  it('M2: the reviewer is given the text of the card when the key of its task names no card body', async () => {
    const bus = busOfItsOwn()
    appendEvent(bus.db, { ts: bus.ts(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, text: CARD_TEXT, textSha: textSha(CARD_TEXT) }, legacy: false })
    observed(bus, PR, sha('b'))
    const seen: (string | null)[] = []
    expect(await reviewedByTheWorker(bus, partsOf(bus, PASS, seen))).toMatchObject({ kind: 'recorded', taskKey: expect.stringMatching(/:card-body--$/) })
    expect(seen).toEqual([CARD_TEXT])
  })

  it('M3: a node handed a way to clear leftovers records the tree it removed at its start', async () => {
    const bus = busOfItsOwn()
    await once(nodeOf(bus, { clearLeftovers: () => [{ path: '/reviews/killed', left: null }] }))
    expect(eventsOf(bus.db, ARTIFACT_REMOVED)).toEqual([{ path: '/reviews/killed', by: 'worker:review:own-1' }])
  })

  it('M4: a node that starts over a divergence of a table it does not read raises its alarm and goes on', async () => {
    const bus = busOfItsOwn()
    openWordedWait(bus.db, [], bus.ts(), 'policy', { need: 'command', text: 'run the check', command: 'pnpm release:verify', card: CARD })
    bus.tick()
    bus.db.prepare(`UPDATE owner_waits SET text = 'another text'`).run()
    await once(nodeOf(bus))
    expect(eventsOf(bus.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: FOREIGN_DIVERGENCE, detail: expect.stringContaining('owner_waits') })])
  })

  it('M5: a leftover tree the node could not remove at its start is an alarm on the board', async () => {
    const bus = busOfItsOwn()
    await once(nodeOf(bus, { clearLeftovers: () => [{ path: '/reviews/open', left: 'Resource busy' }] }))
    expect(eventsOf(bus.db, BOARD_ALARM)).toEqual([expect.objectContaining({ path: '/reviews/open', detail: 'Resource busy' })])
  })

  it('M6: every leftover the node cleared at its start is recorded, each under its own path', async () => {
    const bus = busOfItsOwn()
    await once(nodeOf(bus, { clearLeftovers: () => ['/reviews/one', '/reviews/two'].map(tree => ({ path: tree, left: null })) }))
    expect(eventsOf(bus.db, ARTIFACT_REMOVED).map(removed => removed.path)).toEqual(['/reviews/one', '/reviews/two'])
  })

  it('M7: a node given a scope takes no task outside it', () => {
    const bus = busOfItsOwn()
    observed(bus, PR, sha('b'))
    observed(bus, OTHER_PR, sha('c'))
    expect(reviewCandidatesOfTheBus(bus.db, bus.ts()).map(task => task.pr)).toEqual([PR, OTHER_PR])
    new ScopedReviewNode(partsOf(bus, PASS), nodeRepositoryOf(bus.db)).detectIn({ pr: PR })
    expect(bus.db.prepare('SELECT pr FROM events WHERE type = ?').all(NODE_DETECTED).map(row => row.pr)).toEqual([PR])
    expect(bus.db.prepare(`SELECT pr FROM tasks WHERE queue = 'review'`).all().map(row => row.pr)).toEqual([PR])
  })

  it('M8: a review worker reviews the task it leased and records the verdict', async () => {
    const bus = busOfItsOwn()
    observed(bus, PR, sha('b'))
    expect(await reviewedByTheWorker(bus, partsOf(bus, PASS))).toMatchObject({ kind: 'recorded', verdict: 'pass' })
    expect(eventsOf(bus.db, REVIEW_RECORDED)).toEqual([expect.objectContaining({ verdict: 'pass', reviewer_session: 'reviewer-1' })])
  })

  it('M9: the review program stamps every line it logs with its time when its start asks for it', { timeout: ENDS_IN_CHILD_MS }, () => {
    const root = scratch()
    const run = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', path.join(REPO_ROOT, FACTORY_WORKERS.review)], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, HOME: root, [BUS_DB_VARIABLE]: path.join(root, 'bus.db'), [STAMP_ENV]: '1' } })
    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z .*switched off/)
  })
})
